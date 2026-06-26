"""SharePoint file storage service using Microsoft Graph API.

Uses client-credentials (app-only) auth — no delegated user login required.
The service account must have Sites.ReadWrite.All (or Files.ReadWrite.All)
granted as an *application* permission in Azure AD.

Folder layout on SharePoint:
    {SP_DRIVE_FOLDER}/
        drawings/
            {project_id}/
                {drawing_id}.png          ← rendered page images
                originals/
                    {file_id}.pdf         ← original uploaded PDFs
"""

import asyncio
import logging
import time
from pathlib import Path
from typing import Optional

import httpx
import msal

from app.config import settings

log = logging.getLogger(__name__)

GRAPH_BASE = "https://graph.microsoft.com/v1.0"
_SIMPLE_MAX = 4 * 1024 * 1024   # 4 MB — use simple PUT below this
_CHUNK_SIZE = 5 * 1024 * 1024   # 5 MB per upload-session chunk


class SharePointService:
    """Thin async wrapper around the Graph API for file upload / download / delete."""

    def __init__(self) -> None:
        self._token: Optional[str] = None
        self._token_expiry: float = 0.0
        self._site_id: Optional[str] = None
        self._msal_app: Optional[msal.ConfidentialClientApplication] = None

    # ------------------------------------------------------------------ #
    #  Public helpers                                                       #
    # ------------------------------------------------------------------ #

    async def upload_file(self, local_path: str, remote_path: str) -> str:
        """Upload *local_path* to SharePoint at *remote_path*.

        *remote_path* is relative to the drive root, e.g.
        ``"WorkProgressApp/drawings/proj-id/image.png"``.

        Returns *remote_path* so callers can store it in the DB.
        """
        data = await asyncio.to_thread(Path(local_path).read_bytes)
        return await self.upload_bytes(data, remote_path)

    async def upload_bytes(self, data: bytes, remote_path: str) -> str:
        """Upload raw *data* bytes to SharePoint at *remote_path*.

        Returns *remote_path*.
        """
        site_id = await self._get_site_id()
        token = await self._get_token()

        if len(data) <= _SIMPLE_MAX:
            await self._simple_put(data, site_id, remote_path, token)
        else:
            await self._chunked_upload(data, site_id, remote_path, token)

        log.info("SharePoint upload OK: %s (%d bytes)", remote_path, len(data))
        return remote_path

    async def download_bytes(self, remote_path: str) -> bytes:
        """Download *remote_path* from SharePoint and return raw bytes."""
        site_id = await self._get_site_id()
        token = await self._get_token()

        async with httpx.AsyncClient(timeout=120, follow_redirects=True) as client:
            resp = await client.get(
                f"{GRAPH_BASE}/sites/{site_id}/drive/root:/{remote_path}:/content",
                headers={"Authorization": f"Bearer {token}"},
            )
            resp.raise_for_status()
            return resp.content

    async def delete_file(self, remote_path: str) -> None:
        """Delete *remote_path* on SharePoint (silently ignores 404)."""
        site_id = await self._get_site_id()
        token = await self._get_token()

        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.delete(
                f"{GRAPH_BASE}/sites/{site_id}/drive/root:/{remote_path}",
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code == 404:
                return  # already gone — treat as success
            resp.raise_for_status()

    async def delete_folder(self, remote_path: str) -> None:
        """Delete an entire folder (and all its contents) on SharePoint.

        The Graph API uses the same DELETE endpoint for both files and folders,
        so this is a thin wrapper around :meth:`delete_file`.
        Silently ignores 404 (folder already absent).
        """
        await self.delete_file(remote_path)

    # ------------------------------------------------------------------ #
    #  Internal helpers                                                     #
    # ------------------------------------------------------------------ #

    def _build_msal_app(self) -> msal.ConfidentialClientApplication:
        if self._msal_app is None:
            self._msal_app = msal.ConfidentialClientApplication(
                client_id=settings.SP_CLIENT_ID,
                client_credential=settings.SP_CLIENT_SECRET,
                authority=(
                    f"https://login.microsoftonline.com/{settings.SP_TENANT_ID}"
                ),
            )
        return self._msal_app

    async def _get_token(self) -> str:
        """Return a valid Graph API access token, refreshing when near expiry."""
        now = time.monotonic()
        if self._token and now < self._token_expiry - 60:
            return self._token

        def _acquire():
            result = self._build_msal_app().acquire_token_for_client(
                scopes=["https://graph.microsoft.com/.default"]
            )
            if "access_token" not in result:
                raise RuntimeError(
                    f"SharePoint MSAL error: {result.get('error_description', result)}"
                )
            return result["access_token"], int(result.get("expires_in", 3600))

        token, expires_in = await asyncio.to_thread(_acquire)
        self._token = token
        self._token_expiry = now + expires_in
        return token

    async def _get_site_id(self) -> str:
        """Resolve and cache the SharePoint site ID via Graph API."""
        if self._site_id:
            return self._site_id

        token = await self._get_token()
        url = (
            f"{GRAPH_BASE}/sites"
            f"/{settings.SP_SITE_HOSTNAME}:{settings.SP_SITE_PATH}"
        )
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.get(
                url, headers={"Authorization": f"Bearer {token}"}
            )
            resp.raise_for_status()
            self._site_id = resp.json()["id"]

        log.info("SharePoint site ID resolved: %s", self._site_id)
        return self._site_id

    async def _simple_put(
        self, data: bytes, site_id: str, remote_path: str, token: str
    ) -> None:
        async with httpx.AsyncClient(timeout=120) as client:
            resp = await client.put(
                f"{GRAPH_BASE}/sites/{site_id}/drive/root:/{remote_path}:/content",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/octet-stream",
                },
                content=data,
            )
            resp.raise_for_status()

    async def _chunked_upload(
        self, data: bytes, site_id: str, remote_path: str, token: str
    ) -> None:
        """Upload large files using a Graph API upload session."""
        total = len(data)

        # Create upload session
        async with httpx.AsyncClient(timeout=60) as client:
            resp = await client.post(
                f"{GRAPH_BASE}/sites/{site_id}/drive/root:/{remote_path}:/createUploadSession",
                headers={"Authorization": f"Bearer {token}"},
                json={"item": {"@microsoft.graph.conflictBehavior": "replace"}},
            )
            resp.raise_for_status()
            upload_url = resp.json()["uploadUrl"]

        # Stream chunks — upload_url is pre-authorised; no Authorization header needed
        offset = 0
        async with httpx.AsyncClient(timeout=300) as client:
            while offset < total:
                chunk = data[offset: offset + _CHUNK_SIZE]
                end_byte = offset + len(chunk) - 1
                resp = await client.put(
                    upload_url,
                    headers={
                        "Content-Range": f"bytes {offset}-{end_byte}/{total}",
                        "Content-Length": str(len(chunk)),
                    },
                    content=chunk,
                )
                if resp.status_code not in (200, 201, 202):
                    resp.raise_for_status()
                offset += len(chunk)


# Module-level singleton — imported by upload.py
sharepoint = SharePointService()
