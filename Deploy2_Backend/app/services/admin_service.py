"""Admin business logic: user CRUD, bulk import, project membership."""

import asyncio
from pathlib import Path

from openpyxl import load_workbook
import pandas as pd
from sqlalchemy import select, delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.project import Project
from app.models.user import User, ProjectMember, ProjectRole
from app.schemas.schemas import UserImportRow
from app.security import normalize_email


# ── User file import helpers ──

def _detect_user_columns(columns: list[str]) -> tuple[str, str]:
    """Detect email and name columns from header list."""
    cols = [c.strip() for c in columns]
    lc = {c.lower(): c for c in cols}
    email_key = next((lc[k] for k in ("email", "mail", "e-mail") if k in lc), None)
    name_key = next((lc[k] for k in ("username", "user_name", "name", "full_name", "fullname") if k in lc), None)
    if not email_key:
        raise ValueError("Could not find email column (expected: email/mail)")
    if not name_key:
        raise ValueError("Could not find username column (expected: username/full_name/name)")
    return email_key, name_key


def preview_user_file(file_path: str) -> dict:
    """Parse a user import file and return preview data (sync, run in thread)."""
    path = Path(file_path)
    ext = path.suffix.lower()
    sample: list[UserImportRow] = []
    errors: list[str] = []
    invalid = 0

    def add_row(email_raw: object, name_raw: object, idx: int):
        nonlocal invalid
        email = normalize_email(str(email_raw or ""))
        full_name = str(name_raw).strip() if name_raw is not None and str(name_raw).strip() else None
        if not email:
            invalid += 1
            if len(sample) < 12:
                sample.append(UserImportRow(email=str(email_raw or ""), full_name=full_name, valid=False, error=f"Row {idx}: invalid email"))
            return
        if len(sample) < 12:
            sample.append(UserImportRow(email=email, full_name=full_name, valid=True))

    if ext in (".xlsx", ".xls"):
        wb = load_workbook(file_path, read_only=True, data_only=True)
        ws = wb.active
        header = [str(c).strip() if c is not None else "" for c in next(ws.iter_rows(min_row=1, max_row=1, values_only=True))]
        email_col, name_col = _detect_user_columns([c for c in header if c])
        e_idx = header.index(email_col)
        n_idx = header.index(name_col)
        row_count = max(0, int(ws.max_row or 0) - 1)
        for i, row in enumerate(ws.iter_rows(min_row=2, max_row=min(ws.max_row, 501), values_only=True), start=2):
            add_row(row[e_idx] if e_idx < len(row) else None, row[n_idx] if n_idx < len(row) else None, i)
        return {"row_count": row_count, "sample": sample, "invalid": invalid, "errors": errors}

    if ext == ".csv":
        df = pd.read_csv(file_path, nrows=500)
        df.columns = df.columns.str.strip()
        email_col, name_col = _detect_user_columns(list(df.columns))
        with open(file_path, "rb") as f:
            row_count = max(0, sum(1 for _ in f) - 1)
        for idx, row in df.iterrows():
            add_row(row.get(email_col), row.get(name_col), int(idx) + 2)
        return {"row_count": row_count, "sample": sample, "invalid": invalid, "errors": errors}

    raise ValueError(f"Unsupported file type: {ext}")


def iter_user_rows(file_path: str) -> tuple[int, list[tuple[str, str | None]]]:
    """Return (row_count, [(email, full_name)]) from an import file (sync, run in thread)."""
    path = Path(file_path)
    ext = path.suffix.lower()
    out: list[tuple[str, str | None]] = []

    if ext in (".xlsx", ".xls"):
        wb = load_workbook(file_path, read_only=True, data_only=True)
        ws = wb.active
        header = [str(c).strip() if c is not None else "" for c in next(ws.iter_rows(min_row=1, max_row=1, values_only=True))]
        email_col, name_col = _detect_user_columns([c for c in header if c])
        e_idx = header.index(email_col)
        n_idx = header.index(name_col)
        row_count = max(0, int(ws.max_row or 0) - 1)
        for row in ws.iter_rows(min_row=2, values_only=True):
            email = normalize_email(str(row[e_idx] if e_idx < len(row) else ""))
            if not email:
                continue
            name_raw = row[n_idx] if n_idx < len(row) else None
            full_name = str(name_raw).strip() if name_raw is not None and str(name_raw).strip() else None
            out.append((email, full_name))
        return row_count, out

    if ext == ".csv":
        df = pd.read_csv(file_path)
        df.columns = df.columns.str.strip()
        email_col, name_col = _detect_user_columns(list(df.columns))
        with open(file_path, "rb") as f:
            row_count = max(0, sum(1 for _ in f) - 1)
        for _, r in df.iterrows():
            email = normalize_email(str(r.get(email_col) or ""))
            if not email:
                continue
            name_raw = r.get(name_col)
            full_name = str(name_raw).strip() if name_raw is not None and str(name_raw).strip() else None
            out.append((email, full_name))
        return row_count, out

    raise ValueError(f"Unsupported file type: {ext}")


# ── Email HTML builders ──

def build_welcome_email_html(email: str) -> tuple[str, str]:
    """Return (subject, html) for the user-invitation welcome email."""
    subject = "You have been added to King & Moffatt"
    html = f"""
    <div style="font-family: Arial, sans-serif; line-height: 1.5;">
      <h3 style="margin:0 0 8px 0;">Welcome</h3>
      <p style="margin:0 0 12px 0;">
        An administrator has added <b>{email}</b> to the King &amp; Moffatt coordination portal.
      </p>
      <p style="margin:0;">
        You can now sign in using your email address.
      </p>
    </div>
    """
    return subject, html


# ── User CRUD ──

async def get_user_by_id(db: AsyncSession, user_id: str) -> User | None:
    return (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()


async def list_users(db: AsyncSession) -> list[User]:
    return list((await db.execute(select(User).order_by(User.created_at.desc()))).scalars().all())


async def create_user(db: AsyncSession, email: str, full_name: str | None, is_active: bool, is_global_admin: bool) -> User:
    """Create a new user; return existing if email already exists."""
    existing = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if existing:
        return existing
    user = User(email=email, full_name=full_name, is_active=is_active, is_global_admin=is_global_admin)
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


async def update_user(db: AsyncSession, user_id: str, full_name: str | None, is_active: bool | None, is_global_admin: bool | None, current_admin_id: str) -> User | None:
    """Apply partial updates to a user; guard admin self-demotion."""
    user = await get_user_by_id(db, user_id)
    if not user:
        return None
    if user.id == current_admin_id and is_global_admin is False:
        raise ValueError("You cannot remove your own admin role")
    if full_name is not None:
        user.full_name = full_name
    if is_active is not None:
        user.is_active = is_active
    if is_global_admin is not None:
        user.is_global_admin = is_global_admin
    await db.commit()
    await db.refresh(user)
    return user


async def delete_user(db: AsyncSession, user_id: str, current_admin_id: str) -> bool:
    """Delete user and memberships; return False if user not found."""
    if user_id == current_admin_id:
        raise ValueError("You cannot delete yourself")
    user = await get_user_by_id(db, user_id)
    if not user:
        return False
    await db.execute(delete(ProjectMember).where(ProjectMember.user_id == user_id))
    await db.execute(delete(User).where(User.id == user_id))
    await db.commit()
    return True


# ── Bulk user import ──

async def confirm_user_import(
    db: AsyncSession,
    file_path: str,
) -> tuple[int, int, int, int, list[str]]:
    """Import users from file; return (created, updated, skipped, invalid, errors)."""
    row_count, rows = await asyncio.to_thread(iter_user_rows, file_path)

    by_email: dict[str, str | None] = {}
    for email, full_name in rows:
        by_email[email] = full_name

    emails = list(by_email.keys())
    existing = (await db.execute(select(User).where(User.email.in_(emails)))).scalars().all()
    existing_by_email = {u.email: u for u in existing}

    created = 0
    updated = 0
    skipped = 0
    invalid = max(0, row_count - len(rows))
    errors: list[str] = []
    new_emails: list[str] = []

    for email, full_name in by_email.items():
        u = existing_by_email.get(email)
        if not u:
            db.add(User(email=email, full_name=full_name, is_active=True, is_global_admin=False))
            created += 1
            new_emails.append(email)
        else:
            if full_name and (u.full_name or "").strip() != full_name:
                u.full_name = full_name
                updated += 1
            else:
                skipped += 1

    await db.commit()
    return created, updated, skipped, invalid, errors, new_emails


# ── Project membership ──

async def upsert_project_member(
    db: AsyncSession,
    project_id: str,
    email: str,
    role_str: str,
) -> dict:
    """Add or update a project member; raises ValueError on bad input."""
    project = (await db.execute(select(Project).where(Project.id == project_id))).scalar_one_or_none()
    if not project:
        raise LookupError("project")

    email = normalize_email(email)
    if not email:
        raise ValueError("Email is required")

    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if not user:
        raise LookupError("user")

    role_str = (role_str or "member").strip().lower()
    if role_str not in ("admin", "member"):
        raise ValueError("role must be 'admin' or 'member'")
    role = ProjectRole.admin if role_str == "admin" else ProjectRole.member

    membership = (await db.execute(
        select(ProjectMember).where(ProjectMember.project_id == project_id, ProjectMember.user_id == user.id)
    )).scalar_one_or_none()

    if not membership:
        membership = ProjectMember(project_id=project_id, user_id=user.id, role=role)
        db.add(membership)
    else:
        membership.role = role

    await db.commit()
    return {"message": "Member upserted", "project_id": project_id, "email": user.email, "role": membership.role.value}


async def remove_project_member(db: AsyncSession, project_id: str, email: str) -> dict:
    """Remove a member from a project (no-op if user not found)."""
    email_n = normalize_email(email)
    user = (await db.execute(select(User).where(User.email == email_n))).scalar_one_or_none()
    if not user:
        return {"message": "No-op (user not found)"}
    await db.execute(delete(ProjectMember).where(ProjectMember.project_id == project_id, ProjectMember.user_id == user.id))
    await db.commit()
    return {"message": "Member removed", "project_id": project_id, "email": email_n}


# ── Admin project/member views ──

async def list_all_projects(db: AsyncSession) -> list[dict]:
    projects = (await db.execute(select(Project).order_by(Project.created_at.desc()))).scalars().all()
    return [
        {"id": p.id, "name": p.name, "description": p.description,
         "created_at": p.created_at.isoformat() if p.created_at else None}
        for p in projects
    ]


async def list_project_members_admin(db: AsyncSession, project_id: str) -> list[dict]:
    """Member list with user details (admin view)."""
    members = (await db.execute(
        select(ProjectMember)
        .options(selectinload(ProjectMember.user))
        .where(ProjectMember.project_id == project_id)
    )).scalars().all()
    return [
        {
            "id": m.id,
            "user_id": m.user_id,
            "email": m.user.email if m.user else None,
            "full_name": m.user.full_name if m.user else None,
            "role": m.role.value,
            "is_active": m.user.is_active if m.user else None,
            "created_at": m.created_at.isoformat() if m.created_at else None,
        }
        for m in members
    ]
