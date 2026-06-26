"""Project management API routes."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import get_current_user
from app.database import get_db
from app.models.user import User
from app.permissions import require_project_member, require_project_admin
from app.schemas.schemas import ProjectCreate, ProjectUpdate
from app.services import project_service
from app.services.sharepoint import sharepoint

router = APIRouter(prefix="/projects", tags=["Projects"])


@router.get("/")
async def list_projects(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return await project_service.list_projects_for_user(db, current_user)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/")
async def create_project(
    data: ProjectCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await project_service.create_project(db, data.name, data.description, current_user)


@router.get("/{project_id}")
async def get_project(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    detail = await project_service.get_project_detail(db, project_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Project not found")
    return detail


@router.get("/{project_id}/members")
async def list_project_members(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    return await project_service.list_project_members(db, project_id)


@router.patch("/{project_id}")
async def update_project(
    project_id: str,
    data: ProjectUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Rename or update project description. Requires project admin or global admin."""
    await require_project_admin(db=db, project_id=project_id, user=current_user)
    if data.name is not None and not data.name.strip():
        raise HTTPException(status_code=422, detail="Project name cannot be empty")
    result = await project_service.update_project(db, project_id, data.name, data.description)
    if not result:
        raise HTTPException(status_code=404, detail="Project not found")
    return result


@router.delete("/{project_id}/drawings")
async def delete_project_drawings_step(
    project_id: str,
    initial_total: int | None = Query(None, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Delete drawings in batches; pass ``initial_total`` from the first response on later calls."""
    await require_project_member(db=db, project_id=project_id, user=current_user)
    detail = await project_service.get_project_detail(db, project_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Project not found")
    try:
        return await project_service.delete_project_drawings_batch(
            db, project_id, sp=sharepoint, initial_total=initial_total
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to delete drawings: {e}")


@router.delete("/{project_id}/data")
async def delete_project_data_step(
    project_id: str,
    initial_total: int | None = Query(None, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Delete assets/data in batches; pass ``initial_total`` from the first response on later calls."""
    await require_project_member(db=db, project_id=project_id, user=current_user)
    detail = await project_service.get_project_detail(db, project_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Project not found")
    try:
        return await project_service.delete_project_data_batch(
            db, project_id, initial_total=initial_total
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to delete project data: {e}")


@router.delete("/{project_id}")
async def delete_project(
    project_id: str,
    staged: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    detail = await project_service.get_project_detail(db, project_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Project not found")
    try:
        if staged:
            await project_service.ensure_project_cleared(db, project_id, sp=sharepoint)
            await project_service.delete_project_finish(db, project_id)
            return {"message": "Project deleted", "project_id": project_id}
        await project_service.delete_project_cascade(db, project_id, sp=sharepoint)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to delete project: {e}")
    return {"message": "Project deleted", "project_id": project_id}
