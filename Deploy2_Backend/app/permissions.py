"""Authorization helpers (project-scoped access)."""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import ProjectMember, ProjectRole, User


async def require_project_member(*, db: AsyncSession, project_id: str, user: User) -> ProjectMember | None:
    if user.is_global_admin:
        return None
    result = await db.execute(
        select(ProjectMember).where(ProjectMember.project_id == project_id, ProjectMember.user_id == user.id)
    )
    membership = result.scalar_one_or_none()
    if not membership:
        raise HTTPException(status_code=403, detail="Not a project member")
    return membership


async def require_project_admin(*, db: AsyncSession, project_id: str, user: User) -> ProjectMember | None:
    membership = await require_project_member(db=db, project_id=project_id, user=user)
    if user.is_global_admin:
        return None
    if not membership or membership.role != ProjectRole.admin:
        raise HTTPException(status_code=403, detail="Project admin required")
    return membership
