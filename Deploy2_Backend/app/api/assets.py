"""Asset and coordinate API routes (thin HTTP layer).

All business logic lives in app/services/asset_service.py.
"""

from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import get_current_user
from app.database import get_db
from app.models.user import User
from app.permissions import require_project_member, require_project_admin
from app.schemas.schemas import (
    AssetStatusUpdate,
    AssetBulkStatusUpdate,
    HierarchyUpdate,
    StatusColorsUpdate,
    StageTaskCreate,
    StageTaskUpdate,
    StageTaskComplete,
    StageTaskCompleteByAsset,
    StageTaskBulkCompleteByAsset,
    StageTaskResponse,
    StageTaskCalendarEvent,
    StageOverviewCard,
    StageOverviewDetailResponse,
    StageColumnBreakdown,
    AssetMessageCreate,
    AssetMessageResponse,
)
from app.services import asset_service, m365_mailer

router = APIRouter(prefix="/assets", tags=["Assets"])


def _is_project_admin(current_user: User, membership) -> bool:
    return bool(
        getattr(current_user, "is_global_admin", False)
        or (membership and getattr(membership, "role", None) == "admin")
    )


# ── Column Mapping ──

@router.get("/{project_id}/mapping")
async def get_column_mapping(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.get_column_mapping(db, project_id)


@router.get("/{project_id}/bootstrap")
async def bootstrap_project(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    membership = await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.bootstrap_project(
        db, project_id, current_user.id, _is_project_admin(current_user, membership)
    )


@router.put("/{project_id}/hierarchy")
async def update_hierarchy(
    project_id: str,
    data: HierarchyUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    try:
        return await asset_service.update_hierarchy_columns(db, project_id, data.hierarchy_columns)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.put("/{project_id}/status-colors")
async def update_status_colors(
    project_id: str,
    data: StatusColorsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    try:
        return await asset_service.update_status_colors(db, project_id, data.status_colors)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))


# ── Asset tree ──

@router.get("/{project_id}/tree")
async def get_asset_tree(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    membership = await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.get_asset_tree(
        db, project_id, current_user.id, _is_project_admin(current_user, membership)
    )


# ── Asset CRUD ──

@router.get("/{project_id}/list")
async def list_assets(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    membership = await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.list_assets(
        db, project_id, current_user.id, _is_project_admin(current_user, membership)
    )


@router.get("/{project_id}/asset/{asset_id}")
async def get_asset(
    project_id: str,
    asset_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    membership = await require_project_member(db=db, project_id=project_id, user=current_user)
    result = await asset_service.get_asset(
        db, project_id, asset_id, current_user.id, _is_project_admin(current_user, membership)
    )
    if not result:
        raise HTTPException(status_code=404, detail="Asset not found")
    return result


class AssetDatesUpdate(BaseModel):
    assign_date: str | None = None
    due_date: str | None = None


@router.patch("/{project_id}/asset/{asset_id}/dates")
async def update_asset_dates(
    project_id: str,
    asset_id: str,
    payload: AssetDatesUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    result = await asset_service.update_asset_dates(db, project_id, asset_id, payload.assign_date, payload.due_date)
    if not result:
        raise HTTPException(status_code=404, detail="Asset not found")
    return result


class AssetNoteUpdate(BaseModel):
    note: str | None = None


@router.patch("/{project_id}/asset/{asset_id}/note")
async def update_asset_note(
    project_id: str,
    asset_id: str,
    payload: AssetNoteUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    result = await asset_service.update_asset_note(db, project_id, asset_id, payload.note)
    if not result:
        raise HTTPException(status_code=404, detail="Asset not found")
    return result


# ── Asset drawing lookup ──

class _AssetDrawingLookupIn(BaseModel):
    asset_ids: list[str] = []


@router.post("/{project_id}/asset-drawings")
async def asset_drawing_lookup(
    project_id: str,
    payload: _AssetDrawingLookupIn,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    membership = await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.asset_drawing_lookup(
        db,
        project_id,
        payload.asset_ids or [],
        current_user.id,
        _is_project_admin(current_user, membership),
    )


# ── Status updates ──

@router.put("/{project_id}/status/{asset_id}")
async def update_asset_status(
    project_id: str,
    asset_id: str,
    status_update: AssetStatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    result = await asset_service.update_asset_status(
        db, project_id, asset_id, status_update.updates, current_user.id, current_user.email
    )
    if not result:
        raise HTTPException(status_code=404, detail="Asset not found")
    return result


@router.put("/{project_id}/bulk-status")
async def bulk_update_status(
    project_id: str,
    bulk_update: AssetBulkStatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    count = await asset_service.bulk_update_status(
        db, project_id, bulk_update.asset_ids, bulk_update.updates, current_user.id, current_user.email
    )
    return {"updated": count}


# ── Drawing mapping ──

@router.post("/{project_id}/pixel-map/{drawing_id}")
async def pixel_map_drawing(
    project_id: str,
    drawing_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    try:
        return await asset_service.pixel_map_drawing(db, project_id, drawing_id)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.get("/{project_id}/mapped-points/{drawing_id}")
async def get_mapped_points(
    project_id: str,
    drawing_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    membership = await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.get_mapped_points(
        db, project_id, drawing_id, current_user.id, _is_project_admin(current_user, membership)
    )


# ── Stage tasks ──

@router.get("/{project_id}/stage-tasks/my", response_model=list[StageTaskResponse])
async def list_my_stage_tasks(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.list_my_stage_tasks(db, project_id, current_user.id)


@router.get("/{project_id}/stage-tasks", response_model=list[StageTaskResponse])
async def list_stage_tasks(
    project_id: str,
    status_column: str | None = None,
    assigned_to_email: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    membership = await require_project_member(db=db, project_id=project_id, user=current_user)
    is_admin = _is_project_admin(current_user, membership)
    return await asset_service.list_stage_tasks(
        db, project_id, current_user.id, is_admin, status_column, assigned_to_email
    )


@router.get("/{project_id}/stage-tasks/calendar", response_model=list[StageTaskCalendarEvent])
async def stage_tasks_calendar(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_admin(db=db, project_id=project_id, user=current_user)
    return await asset_service.get_stage_tasks_calendar(db, project_id)


@router.post("/{project_id}/stage-tasks", response_model=StageTaskResponse)
async def create_stage_task(
    project_id: str,
    payload: StageTaskCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    background: BackgroundTasks = None,
):
    await require_project_admin(db=db, project_id=project_id, user=current_user)
    try:
        response, assigned_email, subject, html = await asset_service.create_stage_task(
            db, project_id, payload, current_user.id, current_user.email
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if background is not None and assigned_email and subject and html:
        background.add_task(m365_mailer.send_email, assigned_email, subject, html)

    return response


@router.patch("/{project_id}/stage-tasks/{task_id}", response_model=StageTaskResponse)
async def update_stage_task(
    project_id: str,
    task_id: str,
    payload: StageTaskUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    background: BackgroundTasks = None,
):
    await require_project_admin(db=db, project_id=project_id, user=current_user)
    try:
        response, assigned_email, subject, html = await asset_service.update_stage_task(
            db, project_id, task_id, payload, current_user.id, current_user.email
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))

    if background is not None and assigned_email and subject and html:
        background.add_task(m365_mailer.send_email, assigned_email, subject, html)

    return response


@router.patch("/{project_id}/stage-tasks/{task_id}/complete", response_model=StageTaskResponse)
async def mark_stage_task_complete(
    project_id: str,
    task_id: str,
    payload: StageTaskComplete,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark a stage task complete. Available to all authenticated project members."""
    try:
        return await asset_service.mark_stage_task_complete(
            db, project_id, task_id,
            payload.completed_by_email,
            payload.completed_at,  # pass datetime object directly — _to_naive_utc handles it
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/{project_id}/stage-tasks/complete-by-asset", response_model=StageTaskResponse)
async def complete_stage_by_asset(
    project_id: str,
    payload: StageTaskCompleteByAsset,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Find or create a stage task for asset+column and mark it complete. No admin required."""
    await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.complete_stage_by_asset(
        db, project_id, payload.asset_id, payload.status_column,
        payload.completed_by_email, payload.completed_at, current_user.id,
    )


@router.post("/{project_id}/stage-tasks/bulk-complete-by-asset")
async def bulk_complete_stage_by_asset(
    project_id: str,
    payload: StageTaskBulkCompleteByAsset,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark completion metadata for many assets in one request."""
    await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.bulk_complete_stage_by_asset(
        db,
        project_id,
        payload.asset_ids,
        payload.status_column,
        payload.completed_by_email,
        payload.completed_at,
        current_user.id,
        force=payload.force,
    )


@router.delete("/{project_id}/stage-tasks/{task_id}")
async def delete_stage_task(
    project_id: str,
    task_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_admin(db=db, project_id=project_id, user=current_user)
    found = await asset_service.delete_stage_task(db, project_id, task_id)
    if not found:
        return {"message": "No-op (not found)"}
    return {"message": "Stage task deleted", "task_id": task_id}


# ── Asset messages ──

@router.get("/{project_id}/asset/{asset_id}/messages", response_model=list[AssetMessageResponse])
async def list_asset_messages(
    project_id: str,
    asset_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.list_asset_messages(db, project_id, asset_id, current_user.id)


@router.post("/{project_id}/asset/{asset_id}/messages", response_model=AssetMessageResponse)
async def post_asset_message(
    project_id: str,
    asset_id: str,
    payload: AssetMessageCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    content = payload.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="Message content cannot be empty")
    try:
        return await asset_service.post_asset_message(db, project_id, asset_id, content, current_user.id, current_user.email)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.delete("/{project_id}/asset/{asset_id}/messages/{message_id}")
async def delete_asset_message(
    project_id: str,
    asset_id: str,
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    try:
        is_admin = getattr(current_user, "is_global_admin", False)
        if not is_admin:
            try:
                await require_project_admin(db=db, project_id=project_id, user=current_user)
                is_admin = True
            except Exception:
                pass
        await asset_service.delete_asset_message(db, project_id, asset_id, message_id, current_user.id, is_admin)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    return {"message": "Deleted", "id": message_id}


# ── Stage overview & reporting ──

@router.get("/{project_id}/stage-overview", response_model=list[StageOverviewCard])
async def stage_overview_cards(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_admin(db=db, project_id=project_id, user=current_user)
    return await asset_service.stage_overview_cards(db, project_id)


@router.get("/{project_id}/stage-overview/{status_column}", response_model=StageOverviewDetailResponse)
async def stage_overview_detail(
    project_id: str,
    status_column: str,
    filter: str | None = None,
    search: str | None = None,
    offset: int = 0,
    limit: int = 500,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_admin(db=db, project_id=project_id, user=current_user)
    try:
        return await asset_service.stage_overview_detail(db, project_id, status_column, filter, search, offset, limit)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{project_id}/stage-page-breakdown", response_model=list[StageColumnBreakdown])
async def stage_page_breakdown(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_admin(db=db, project_id=project_id, user=current_user)
    return await asset_service.stage_page_breakdown(db, project_id)


# ── Stats ──

@router.get("/{project_id}/stats")
async def get_project_stats(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    return await asset_service.get_project_stats(db, project_id)
