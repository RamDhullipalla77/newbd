"""Admin API routes: user management, bulk import, project membership."""

import asyncio
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks, UploadFile, File, Form
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_global_admin, get_current_user
from app.config import settings
from app.database import get_db
from app.models.user import User
from app.schemas.schemas import (
    UserCreate,
    UserUpdate,
    UserResponse,
    ProjectMemberUpsert,
    UserImportPreviewResponse,
    UserImportConfirmResponse,
)
from app.services import admin_service, m365_mailer

router = APIRouter(prefix="/admin", tags=["Admin"])


@router.post("/users/import/preview", response_model=UserImportPreviewResponse)
async def import_users_preview(
    file: UploadFile = File(...),
    _: User = Depends(require_global_admin),
):
    allowed = {".xlsx", ".xls", ".csv"}
    ext = Path(file.filename).suffix.lower()
    if ext not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {ext}. Allowed: {', '.join(allowed)}")

    file_id = str(uuid.uuid4())
    save_path = Path(settings.UPLOAD_DIR) / "admin_users" / f"{file_id}{ext}"
    save_path.parent.mkdir(parents=True, exist_ok=True)
    content = await asyncio.to_thread(file.file.read)
    await asyncio.to_thread(save_path.write_bytes, content)

    try:
        preview = await asyncio.to_thread(admin_service.preview_user_file, str(save_path))
        return UserImportPreviewResponse(
            file_id=file_id,
            row_count=int(preview["row_count"]),
            sample_rows=list(preview["sample"]),
            invalid_count=int(preview["invalid"]),
        )
    except ValueError as e:
        save_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        save_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"Processing error: {str(e)}")


@router.post("/users/import/confirm", response_model=UserImportConfirmResponse)
async def import_users_confirm(
    file_id: str = Form(...),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_global_admin),
    background: BackgroundTasks = None,
):
    admin_dir = Path(settings.UPLOAD_DIR) / "admin_users"
    matches = list(admin_dir.glob(f"{file_id}.*"))
    if not matches:
        raise HTTPException(status_code=404, detail="Upload not found or expired. Please re-upload.")

    file_path = str(matches[0])
    created, updated, skipped, invalid, errors, new_emails = await admin_service.confirm_user_import(db, file_path)

    if background is not None:
        for email in new_emails:
            subject, html = admin_service.build_welcome_email_html(email)
            background.add_task(m365_mailer.send_email, email, subject, html)

    try:
        Path(file_path).unlink(missing_ok=True)
    except Exception:
        pass

    return UserImportConfirmResponse(created=created, updated=updated, skipped=skipped, invalid=invalid, errors=errors)


@router.post("/users", response_model=UserResponse)
async def create_user(
    payload: UserCreate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_global_admin),
    background: BackgroundTasks = None,
):
    from app.security import normalize_email
    email = normalize_email(payload.email)
    if not email:
        raise HTTPException(status_code=400, detail="Email is required")

    user = await admin_service.create_user(db, email, payload.full_name, payload.is_active, payload.is_global_admin)

    if background is not None:
        subject, html = admin_service.build_welcome_email_html(user.email)
        background.add_task(m365_mailer.send_email, user.email, subject, html)

    return user


@router.get("/users", response_model=list[UserResponse])
async def list_users(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_global_admin),
):
    return await admin_service.list_users(db)


@router.put("/projects/{project_id}/members")
async def upsert_project_member(
    project_id: str,
    payload: ProjectMemberUpsert,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_global_admin),
):
    try:
        return await admin_service.upsert_project_member(db, project_id, payload.email, payload.role)
    except LookupError as e:
        entity = str(e)
        raise HTTPException(status_code=404, detail=f"{'Project' if entity == 'project' else 'User'} not found" + ("" if entity == "project" else ". Invite them first via POST /admin/users."))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/projects/{project_id}/members/{email}")
async def remove_project_member(
    project_id: str,
    email: str,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_global_admin),
):
    return await admin_service.remove_project_member(db, project_id, email)


@router.patch("/users/{user_id}", response_model=UserResponse)
async def update_user(
    user_id: str,
    payload: UserUpdate,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(require_global_admin),
):
    try:
        user = await admin_service.update_user(
            db, user_id, payload.full_name, payload.is_active, payload.is_global_admin, current_admin.id
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


@router.delete("/users/{user_id}")
async def delete_user(
    user_id: str,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(require_global_admin),
):
    try:
        found = await admin_service.delete_user(db, user_id, current_admin.id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not found:
        raise HTTPException(status_code=404, detail="User not found")
    return {"message": "User deleted", "user_id": user_id}


@router.get("/projects")
async def list_projects_admin(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_global_admin),
):
    return await admin_service.list_all_projects(db)


@router.get("/projects/{project_id}/members")
async def list_project_members(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_global_admin),
):
    return await admin_service.list_project_members_admin(db, project_id)
