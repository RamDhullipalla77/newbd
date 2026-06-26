"""Project business logic: CRUD and cascade delete."""

import logging
from typing import Optional

from sqlalchemy import select, func, delete, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import settings
from app.models.asset import Asset
from app.models.asset_message import AssetMessage
from app.models.asset_status_event import AssetStatusEvent
from app.models.column_mapping import ColumnMapping
from app.models.project import Project, DrawingSheet, DrawingCalibration, new_uuid
from app.models.stage_task import StageTask
from app.models.user import User, ProjectMember, ProjectRole

log = logging.getLogger(__name__)


async def list_projects_for_user(db: AsyncSession, user: User) -> list[dict]:
    """Return all projects with asset/drawing counts, filtered by membership for non-admins."""
    asset_counts = (
        select(Asset.project_id.label("project_id"), func.count(Asset.id).label("asset_count"))
        .group_by(Asset.project_id)
        .subquery()
    )
    drawing_counts = (
        select(DrawingSheet.project_id.label("project_id"), func.count(DrawingSheet.id).label("drawing_count"))
        .group_by(DrawingSheet.project_id)
        .subquery()
    )

    stmt = select(
        Project,
        func.coalesce(asset_counts.c.asset_count, 0).label("asset_count"),
        func.coalesce(drawing_counts.c.drawing_count, 0).label("drawing_count"),
    ).outerjoin(asset_counts, asset_counts.c.project_id == Project.id).outerjoin(
        drawing_counts, drawing_counts.c.project_id == Project.id
    )

    if not user.is_global_admin:
        stmt = stmt.join(ProjectMember, ProjectMember.project_id == Project.id).where(
            ProjectMember.user_id == user.id
        )

    stmt = stmt.order_by(Project.created_at.desc())
    rows = (await db.execute(stmt)).all()

    return [
        {
            "id": p.id,
            "name": p.name,
            "description": p.description,
            "created_at": p.created_at.isoformat() if p.created_at else None,
            "updated_at": p.updated_at.isoformat() if p.updated_at else None,
            "drawing_count": int(drawing_count or 0),
            "asset_count": int(asset_count or 0),
        }
        for (p, asset_count, drawing_count) in rows
    ]


async def create_project(db: AsyncSession, name: str, description: str | None, creator: User) -> dict:
    """Create project and add creator as admin member."""
    project = Project(id=new_uuid(), name=name, description=description)
    db.add(project)
    await db.commit()
    await db.refresh(project)

    db.add(ProjectMember(project_id=project.id, user_id=creator.id, role=ProjectRole.admin))
    await db.commit()

    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "created_at": project.created_at.isoformat() if project.created_at else None,
        "updated_at": project.updated_at.isoformat() if project.updated_at else None,
        "drawing_count": 0,
        "asset_count": 0,
    }


async def get_project_detail(db: AsyncSession, project_id: str) -> dict | None:
    """Return project detail dict with counts, or None if not found."""
    result = await db.execute(
        select(Project).options(selectinload(Project.drawings)).where(Project.id == project_id)
    )
    project = result.scalar_one_or_none()
    if not project:
        return None

    asset_count = (
        await db.execute(select(func.count(Asset.id)).where(Asset.project_id == project_id))
    ).scalar() or 0

    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "created_at": project.created_at.isoformat() if project.created_at else None,
        "updated_at": project.updated_at.isoformat() if project.updated_at else None,
        "drawing_count": len(project.drawings) if project.drawings else 0,
        "asset_count": asset_count,
    }


async def update_project(db: AsyncSession, project_id: str, name: str | None, description: str | None) -> dict | None:
    """Update project name and/or description. Returns updated detail or None if not found."""
    result = await db.execute(select(Project).where(Project.id == project_id))
    project = result.scalar_one_or_none()
    if not project:
        return None
    if name is not None:
        project.name = name.strip()
    if description is not None:
        project.description = description.strip() or None
    await db.commit()
    await db.refresh(project)
    return await get_project_detail(db, project_id)


async def list_project_members(db: AsyncSession, project_id: str) -> list[dict]:
    """Return member list for the project (project member view)."""
    rows = (await db.execute(
        select(ProjectMember, User)
        .join(User, User.id == ProjectMember.user_id)
        .where(ProjectMember.project_id == project_id)
        .order_by(User.email.asc())
    )).all()

    return [
        {
            "id": pm.id,
            "user_id": pm.user_id,
            "email": u.email,
            "full_name": u.full_name,
            "role": pm.role.value if hasattr(pm.role, "value") else str(pm.role),
            "is_active": u.is_active,
            "created_at": pm.created_at.isoformat() if getattr(pm, "created_at", None) else None,
        }
        for (pm, u) in rows
    ]


DATA_DELETE_BATCH_SIZE = 250
DRAWINGS_DELETE_BATCH_SIZE = 5


def _delete_phase_progress(
    *,
    phase: str,
    initial_total: int,
    remaining: int,
) -> dict:
    if initial_total <= 0:
        return {"phase": phase, "percent": 100, "deleted": 0, "total": 0, "done": True}
    deleted = max(0, initial_total - remaining)
    percent = min(100, round((deleted / initial_total) * 100))
    done = remaining <= 0
    if done:
        percent = 100
    return {
        "phase": phase,
        "percent": percent,
        "deleted": deleted,
        "total": initial_total,
        "done": done,
    }


async def _count_drawing_sheets(db: AsyncSession, project_id: str) -> int:
    return int(
        (await db.execute(
            select(func.count(DrawingSheet.id)).where(DrawingSheet.project_id == project_id)
        )).scalar()
        or 0
    )


async def _count_assets(db: AsyncSession, project_id: str) -> int:
    return int(
        (await db.execute(
            select(func.count(Asset.id)).where(Asset.project_id == project_id)
        )).scalar()
        or 0
    )


async def _delete_sharepoint_drawings_folder(project_id: str, sp) -> None:
    if sp is None or not getattr(sp, "enabled", False):
        return
    sp_folder = f"{settings.SP_DRIVE_FOLDER}/drawings/{project_id}"
    try:
        await sp.delete_folder(sp_folder)
        log.info("[project/delete] SharePoint folder deleted: %s", sp_folder)
    except Exception as exc:
        log.warning(
            "[project/delete] SharePoint cleanup failed for %s — files may need manual removal. Error: %s",
            sp_folder,
            exc,
        )


async def delete_project_drawings_batch(
    db: AsyncSession,
    project_id: str,
    sp=None,
    initial_total: int | None = None,
) -> dict:
    """Delete up to DRAWINGS_DELETE_BATCH_SIZE drawing sheets; return real progress."""
    if initial_total is None:
        initial_total = await _count_drawing_sheets(db, project_id)

    drawing_ids = (
        await db.execute(
            select(DrawingSheet.id)
            .where(DrawingSheet.project_id == project_id)
            .limit(DRAWINGS_DELETE_BATCH_SIZE)
        )
    ).scalars().all()

    if drawing_ids:
        # Assets FK to drawing_sheets — unlink before deleting sheets.
        await db.execute(
            update(Asset)
            .where(Asset.drawing_id.in_(drawing_ids))
            .values(drawing_id=None)
        )
        await db.execute(
            delete(DrawingCalibration).where(DrawingCalibration.drawing_id.in_(drawing_ids))
        )
        await db.execute(delete(DrawingSheet).where(DrawingSheet.id.in_(drawing_ids)))
        await db.commit()

    remaining_after = await _count_drawing_sheets(db, project_id)
    progress = _delete_phase_progress(
        phase="drawings",
        initial_total=initial_total,
        remaining=remaining_after,
    )

    if progress["done"]:
        await _delete_sharepoint_drawings_folder(project_id, sp)

    return progress


async def ensure_project_cleared(
    db: AsyncSession,
    project_id: str,
    sp=None,
) -> None:
    """Run drawings + data batch deletes until nothing remains (safe before finish)."""
    while await _count_drawing_sheets(db, project_id) > 0:
        await delete_project_drawings_batch(db, project_id, sp=sp)
    while await _count_assets(db, project_id) > 0:
        await delete_project_data_batch(db, project_id)
    # Flush stage tasks / orphan messages even when asset count is already 0
    await db.execute(delete(StageTask).where(StageTask.project_id == project_id))
    await db.execute(delete(AssetStatusEvent).where(AssetStatusEvent.project_id == project_id))
    await db.execute(delete(AssetMessage).where(AssetMessage.project_id == project_id))
    await db.commit()


async def delete_project_data_batch(
    db: AsyncSession,
    project_id: str,
    initial_total: int | None = None,
) -> dict:
    """Delete up to DATA_DELETE_BATCH_SIZE assets (and related rows); return real progress."""
    if initial_total is None:
        initial_total = await _count_assets(db, project_id)

    asset_ids = (
        await db.execute(
            select(Asset.id)
            .where(Asset.project_id == project_id)
            .limit(DATA_DELETE_BATCH_SIZE)
        )
    ).scalars().all()

    if asset_ids:
        await db.execute(delete(AssetMessage).where(AssetMessage.asset_id.in_(asset_ids)))
        await db.execute(delete(AssetStatusEvent).where(AssetStatusEvent.asset_id.in_(asset_ids)))
        await db.execute(delete(Asset).where(Asset.id.in_(asset_ids)))
        await db.commit()

    remaining_after = await _count_assets(db, project_id)
    progress = _delete_phase_progress(
        phase="data",
        initial_total=initial_total,
        remaining=remaining_after,
    )

    if progress["done"]:
        await db.execute(delete(StageTask).where(StageTask.project_id == project_id))
        await db.execute(delete(AssetStatusEvent).where(AssetStatusEvent.project_id == project_id))
        await db.execute(delete(AssetMessage).where(AssetMessage.project_id == project_id))
        await db.commit()

    return progress


async def delete_project_finish(db: AsyncSession, project_id: str) -> None:
    """Remove column mapping and project row (call after drawings + data phases)."""
    await db.execute(delete(ColumnMapping).where(ColumnMapping.project_id == project_id))
    await db.execute(delete(Project).where(Project.id == project_id))
    await db.commit()
    log.info("[project/delete] Project row removed: %s", project_id)


async def delete_project_cascade(
    db: AsyncSession,
    project_id: str,
    sp=None,  # Optional[SharePointService] — import kept lazy to avoid circular deps
) -> None:
    """Delete project and all related data (DB rows + SharePoint files).

    SharePoint cleanup is best-effort: a failure there does not abort the DB
    deletion, which is the source of truth.  Pass ``sp=sharepoint`` from the
    API layer to enable SP cleanup; omitting it (or passing None) skips it.
    """
    while True:
        progress = await delete_project_drawings_batch(db, project_id, sp=sp)
        if progress["done"]:
            break

    while True:
        progress = await delete_project_data_batch(db, project_id)
        if progress["done"]:
            break

    await delete_project_finish(db, project_id)
