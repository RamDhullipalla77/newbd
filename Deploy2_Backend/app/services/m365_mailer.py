"""Microsoft Graph email sender.

Standard approach:
- Read credentials from Settings/.env (no hardcoded secrets in code)
- Acquire application token using MSAL confidential client
- Send mail via Graph /users/{sender}/sendMail
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Optional

import httpx
import msal

from app.config import settings


@dataclass(frozen=True)
class GraphMailConfig:
    tenant_id: str
    client_id: str
    client_secret: str
    sender_email: str


class M365MailError(RuntimeError):
    pass


def _load_config() -> Optional[GraphMailConfig]:
    if not (settings.M365_TENANT_ID and settings.M365_CLIENT_ID and settings.M365_CLIENT_SECRET and settings.M365_SENDER_EMAIL):
        return None
    return GraphMailConfig(
        tenant_id=settings.M365_TENANT_ID,
        client_id=settings.M365_CLIENT_ID,
        client_secret=settings.M365_CLIENT_SECRET,
        sender_email=settings.M365_SENDER_EMAIL,
    )


async def _get_app_token(cfg: GraphMailConfig) -> str:
    """MSAL token acquisition is sync; run in thread."""

    def _sync_token() -> str:
        app = msal.ConfidentialClientApplication(
            cfg.client_id,
            authority=f"https://login.microsoftonline.com/{cfg.tenant_id}",
            client_credential=cfg.client_secret,
        )
        token_result = app.acquire_token_for_client(scopes=["https://graph.microsoft.com/.default"])
        token = token_result.get("access_token")
        if not token:
            raise M365MailError(f"Failed to acquire token: {token_result}")
        return token

    return await asyncio.to_thread(_sync_token)


async def send_email(to_email: str, subject: str, html: str) -> None:
    """Send an email using Microsoft Graph.

    If M365 config is not set, this becomes a no-op (safe for local dev).
    """
    cfg = _load_config()
    if not cfg:
        # Safe no-op for local dev, but leave a breadcrumb for debugging.
        print("[M365] Email not sent: missing M365_* env vars")
        return

    token = await _get_app_token(cfg)
    url = f"https://graph.microsoft.com/v1.0/users/{cfg.sender_email}/sendMail"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    body = {
        "Message": {
            "Subject": subject,
            "Body": {"ContentType": "HTML", "Content": html},
            "ToRecipients": [{"EmailAddress": {"Address": to_email}}],
        },
        "SaveToSentItems": "true",
    }

    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.post(url, headers=headers, json=body)

    if resp.status_code != 202:
        # Do not crash API requests due to background email failures.
        # Log enough detail to diagnose tenant/mailbox/permissions issues.
        print(f"[M365] Graph sendMail failed: {resp.status_code} {resp.text}")
        return

