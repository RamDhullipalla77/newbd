"""Asset business logic: mapping, CRUD, status, stage tasks, messages, reporting."""

import json
import asyncio
from datetime import timezone, datetime, date
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.asset import Asset
from app.models.asset_message import AssetMessage
from app.models.asset_status_event import AssetStatusEvent
from app.models.column_mapping import ColumnMapping
from app.models.project import DrawingSheet, Project
from app.models.stage_task import StageTask
from app.models.user import User
from app.schemas.schemas import (
    StageOverviewCard,
    StageOverviewDetailResponse,
    StageOverviewAssetRow,
    StageColumnBreakdown,
    StagePageRow,
    StageTaskResponse,
    StageTaskCalendarEvent,
    AssetMessageResponse,
)
from app.services.coordinate_mapper import (
    apply_pixel_map_to_assets,
    get_asset_status,
    build_hierarchy_tree,
)


# ── Private helpers ──

async def _get_mapping(project_id: str, db: AsyncSession) -> ColumnMapping | None:
    result = await db.execute(select(ColumnMapping).where(ColumnMapping.project_id == project_id))
    return result.scalar_one_or_none()


def _safe_json_list(value) -> list:
    if value is None:
        return []
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return []
        try:
            parsed = json.loads(s)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


def _safe_json_dict(value) -> dict:
    if value is None:
        return {}
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return {}
        try:
            parsed = json.loads(s)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def _safe_json_str_list(value) -> list[str]:
    parsed = _safe_json_list(value)
    return [str(x) for x in parsed if x is not None]


def _to_naive_utc(dt):
    if dt is None:
        return None
    try:
        if getattr(dt, "tzinfo", None) is not None:
            return dt.astimezone(timezone.utc).replace(tzinfo=None)
    except Exception:
        pass
    return dt


def _is_filled(v) -> bool:
    return v is not None and str(v).strip() != ""


def _parse_date_like(v) -> datetime | None:
    if v is None:
        return None
    s = str(v).strip()
    if not s:
        return None
    try:
        if len(s) >= 10 and s[4] == "-" and s[7] == "-":
            return datetime.fromisoformat(s[:10])
    except Exception:
        return None
    return None


def _parse_asset(asset: Asset) -> dict:
    data = json.loads(asset.data) if isinstance(asset.data, str) else asset.data
    return {
        "id": asset.id,
        "unique_id": asset.unique_id,
        "coord_x": asset.coord_x,
        "coord_y": asset.coord_y,
        "coord_z": asset.coord_z,
        "canvas_x": asset.canvas_x,
        "canvas_y": asset.canvas_y,
        "data": data,
        "drawing_id": asset.drawing_id,
        "row_number": asset.row_number,
        "assign_date": asset.assign_date.isoformat() if getattr(asset, "assign_date", None) else None,
        "due_date": asset.due_date.isoformat() if getattr(asset, "due_date", None) else None,
        "note": getattr(asset, "note", None),
    }


async def _resolve_user_email(db: AsyncSession, user_id: str | None) -> str | None:
    if not user_id:
        return None
    u = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    return u.email if u else None


async def _batch_user_emails(db: AsyncSession, user_ids: set) -> dict[str, str]:
    ids = {i for i in user_ids if i}
    if not ids:
        return {}
    rows = (await db.execute(select(User).where(User.id.in_(ids)))).scalars().all()
    return {u.id: u.email for u in rows}


async def _resolve_user_id_by_email(db: AsyncSession, email: str | None) -> str | None:
    if not email:
        return None
    u = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    return u.id if u else None


async def _assigned_asset_ids_for_user(db: AsyncSession, project_id: str, user_id: str | None) -> set[str]:
    if not user_id:
        return set()
    tasks = (await db.execute(
        select(StageTask.asset_ids_json).where(
            StageTask.project_id == project_id,
            StageTask.assigned_to_user_id == user_id,
        )
    )).all()
    out: set[str] = set()
    for row in tasks:
        out.update(_safe_json_str_list(row[0]))
    return out


def _build_assignment_html(
    *,
    project_name: str,
    project_desc: str | None,
    status_column: str,
    assigned_by: str,
    assign_date: str,
    due_date: str,
    note: str,
    assets: list[dict],
) -> str:
    asset_rows_html = ""
    for a in assets:
        label = a.get("label") or ""
        unique_id = a.get("unique_id", "")
        display = f"{unique_id}" if not label or label == unique_id else f"{unique_id} — {label}"
        asset_rows_html += f"""
            <tr>
              <td style="padding:8px 12px;border-bottom:1px solid #E5E7EB;color:#111827;font-weight:600;">{display}</td>
            </tr>"""

    desc_block = ""
    if project_desc and project_desc.strip():
        desc_block = f'<p style="margin:0 0 18px 0;color:#6B7280;font-size:14px;">{project_desc}</p>'

    return f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F3F4F6;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#F3F4F6;padding:32px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
        <tr>
          <td style="background:#1E3A5F;padding:28px 32px;">
            <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#93C5FD;">Task Assignment</p>
            <h1 style="margin:6px 0 0 0;font-size:22px;font-weight:900;color:#FFFFFF;">{status_column}</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 0 32px;border-bottom:1px solid #F3F4F6;">
            <h2 style="margin:0 0 6px 0;font-size:18px;font-weight:800;color:#111827;">{project_name}</h2>
            {desc_block}
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px;">
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="width:50%;padding-bottom:16px;vertical-align:top;">
                  <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#9CA3AF;">Assigned By</p>
                  <p style="margin:0;font-size:14px;font-weight:700;color:#111827;">{assigned_by}</p>
                </td>
                <td style="width:50%;padding-bottom:16px;vertical-align:top;">
                  <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#9CA3AF;">Stage / Status</p>
                  <p style="margin:0;font-size:14px;font-weight:700;color:#111827;">{status_column}</p>
                </td>
              </tr>
              <tr>
                <td style="padding-bottom:16px;vertical-align:top;">
                  <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#9CA3AF;">Assign Date</p>
                  <p style="margin:0;font-size:14px;font-weight:700;color:#111827;">{assign_date}</p>
                </td>
                <td style="padding-bottom:16px;vertical-align:top;">
                  <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#DC2626;">Due Date</p>
                  <p style="margin:0;font-size:14px;font-weight:800;color:#DC2626;">{due_date}</p>
                </td>
              </tr>
              <tr>
                <td colspan="2" style="padding-bottom:4px;vertical-align:top;">
                  <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#9CA3AF;">Note</p>
                  <p style="margin:0;font-size:14px;color:#374151;">{note}</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:0 32px 28px 32px;">
            <p style="margin:0 0 10px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#9CA3AF;">
              Assigned Assets ({len(assets)})
            </p>
            <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E5E7EB;border-radius:8px;overflow:hidden;">
              <tr style="background:#F9FAFB;">
                <th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.6px;color:#6B7280;border-bottom:1px solid #E5E7EB;">Asset ID / Label</th>
              </tr>{asset_rows_html}
            </table>
          </td>
        </tr>
        <tr>
          <td style="background:#F9FAFB;padding:18px 32px;border-top:1px solid #E5E7EB;">
            <p style="margin:0;font-size:12px;color:#9CA3AF;text-align:center;">This is an automated notification. Please do not reply to this email.</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>"""


# ── Mapping & prefs ──

async def get_column_mapping(db: AsyncSession, project_id: str) -> dict | None:
    mapping = await _get_mapping(project_id, db)
    if not mapping:
        return None
    return {
        "id": mapping.id,
        "project_id": mapping.project_id,
        "unique_id_column": mapping.unique_id_column,
        "label_column": mapping.label_column,
        "coord_x_column": mapping.coord_x_column,
        "coord_y_column": mapping.coord_y_column,
        "coord_z_column": mapping.coord_z_column,
        "hierarchy_columns": _safe_json_list(mapping.hierarchy_columns),
        "status_columns": _safe_json_list(mapping.status_columns),
        "status_colors": _safe_json_dict(getattr(mapping, "status_colors", None)),
        "info_columns": _safe_json_list(mapping.info_columns),
        "all_columns": _safe_json_list(mapping.all_columns),
        "page_name_column": mapping.page_name_column,
        "page_mapping": _safe_json_dict(mapping.page_mapping),
    }


async def bootstrap_project(
    db: AsyncSession,
    project_id: str,
    user_id: str | None = None,
    is_project_admin: bool = True,
) -> dict:
    """Single-shot project load: assets + mapping + drawings + stats."""
    assets_stmt = select(Asset).where(Asset.project_id == project_id)
    if not is_project_admin:
        assigned_ids = await _assigned_asset_ids_for_user(db, project_id, user_id)
        if assigned_ids:
            assets_stmt = assets_stmt.where(Asset.id.in_(assigned_ids))
        else:
            assets_stmt = assets_stmt.where(Asset.id.in_([]))

    assets_r = await db.execute(assets_stmt)
    mapping_r = await db.execute(select(ColumnMapping).where(ColumnMapping.project_id == project_id))
    drawings_r = await db.execute(
        select(DrawingSheet).where(DrawingSheet.project_id == project_id).order_by(DrawingSheet.created_at)
    )
    assets = list(assets_r.scalars().all())
    mapping = mapping_r.scalar_one_or_none()
    drawings = list(drawings_r.scalars().all())

    hierarchy_columns = _safe_json_list(mapping.hierarchy_columns) if mapping else []
    status_columns = _safe_json_list(mapping.status_columns) if mapping else []

    def _compute_tree_and_stats():
        tree = build_hierarchy_tree(
            assets,
            hierarchy_columns=hierarchy_columns,
            status_columns=status_columns,
            label_column=mapping.label_column if mapping else None,
        ) if assets else []

        total = len(assets)
        with_coords = 0
        mapped_count = 0
        status_counts: dict = {}
        hierarchy_sets: dict = {col: set() for col in hierarchy_columns}
        status_field_counts: dict = {col: 0 for col in status_columns}

        for a in assets:
            if a.coord_x is not None:
                with_coords += 1
            if a.canvas_x is not None:
                mapped_count += 1
            data = json.loads(a.data) if isinstance(a.data, str) else (a.data or {})
            status, _ = get_asset_status(a, status_columns)
            status_counts[status] = status_counts.get(status, 0) + 1
            for col in hierarchy_columns:
                val = data.get(col)
                if val:
                    hierarchy_sets[col].add(str(val))
            for col in status_columns:
                val = data.get(col)
                if val is not None and str(val).strip():
                    status_field_counts[col] += 1

        stats = {
            "total_assets": total,
            "with_coordinates": with_coords,
            "mapped_to_drawing": mapped_count,
            "status_counts": status_counts,
            "hierarchy_counts": {col: len(v) for col, v in hierarchy_sets.items()},
            "status_field_counts": status_field_counts,
        }
        return tree, stats

    tree, stats = await asyncio.to_thread(_compute_tree_and_stats)

    mapping_data = None
    if mapping:
        mapping_data = {
            "id": mapping.id,
            "project_id": mapping.project_id,
            "unique_id_column": mapping.unique_id_column,
            "label_column": mapping.label_column,
            "coord_x_column": mapping.coord_x_column,
            "coord_y_column": mapping.coord_y_column,
            "coord_z_column": mapping.coord_z_column,
            "hierarchy_columns": hierarchy_columns,
            "status_columns": status_columns,
            "status_colors": _safe_json_dict(getattr(mapping, "status_colors", None)),
            "info_columns": _safe_json_list(mapping.info_columns),
            "all_columns": _safe_json_list(mapping.all_columns),
            "page_name_column": mapping.page_name_column,
            "page_mapping": _safe_json_dict(mapping.page_mapping),
        }

    drawings_data = [
        {
            "id": d.id,
            "project_id": d.project_id,
            "filename": d.filename,
            "original_filename": d.original_filename,
            "page_number": d.page_number,
            "width_px": d.width_px,
            "height_px": d.height_px,
            "floor_name": d.floor_name,
            "created_at": d.created_at.isoformat() if d.created_at else None,
            "is_calibrated": False,
        }
        for d in drawings
    ]

    return {"tree": tree, "stats": stats, "mapping": mapping_data, "drawings": drawings_data}


async def update_hierarchy_columns(db: AsyncSession, project_id: str, hierarchy_columns: list) -> dict:
    mapping = await _get_mapping(project_id, db)
    if not mapping:
        raise LookupError("No column mapping found")
    mapping.hierarchy_columns = json.dumps(hierarchy_columns)
    await db.commit()
    return {"message": "Hierarchy updated", "hierarchy_columns": hierarchy_columns}


async def update_status_colors(db: AsyncSession, project_id: str, status_colors: dict) -> dict:
    mapping = await _get_mapping(project_id, db)
    if not mapping:
        raise LookupError("No column mapping found")
    mapping.status_colors = json.dumps(status_colors or {})
    await db.commit()
    return {"message": "Status colors updated", "status_colors": status_colors or {}}


# ── Asset tree ──

async def get_asset_tree(
    db: AsyncSession,
    project_id: str,
    user_id: str | None = None,
    is_project_admin: bool = True,
) -> list:
    stmt = select(Asset).where(Asset.project_id == project_id)
    if not is_project_admin:
        assigned_ids = await _assigned_asset_ids_for_user(db, project_id, user_id)
        if assigned_ids:
            stmt = stmt.where(Asset.id.in_(assigned_ids))
        else:
            stmt = stmt.where(Asset.id.in_([]))
    assets = list((await db.execute(stmt)).scalars().all())
    if not assets:
        return []
    mapping = await _get_mapping(project_id, db)
    return build_hierarchy_tree(
        assets,
        hierarchy_columns=_safe_json_list(mapping.hierarchy_columns) if mapping else [],
        status_columns=_safe_json_list(mapping.status_columns) if mapping else [],
        label_column=mapping.label_column if mapping else None,
    )


# ── Asset CRUD ──

async def list_assets(
    db: AsyncSession,
    project_id: str,
    user_id: str | None = None,
    is_project_admin: bool = True,
) -> list[dict]:
    stmt = select(Asset).where(Asset.project_id == project_id).order_by(Asset.unique_id)
    if not is_project_admin:
        assigned_ids = await _assigned_asset_ids_for_user(db, project_id, user_id)
        if assigned_ids:
            stmt = stmt.where(Asset.id.in_(assigned_ids))
        else:
            stmt = stmt.where(Asset.id.in_([]))
    assets = (await db.execute(stmt)).scalars().all()
    return [_parse_asset(a) for a in assets]


async def get_asset(
    db: AsyncSession,
    project_id: str,
    asset_id: str,
    user_id: str | None = None,
    is_project_admin: bool = True,
) -> dict | None:
    stmt = select(Asset).where(Asset.project_id == project_id, Asset.id == asset_id)
    if not is_project_admin:
        assigned_ids = await _assigned_asset_ids_for_user(db, project_id, user_id)
        if asset_id not in assigned_ids:
            return None
    asset = (await db.execute(stmt)).scalar_one_or_none()
    return _parse_asset(asset) if asset else None


async def update_asset_dates(
    db: AsyncSession, project_id: str, asset_id: str, assign_date: str | None, due_date: str | None
) -> dict | None:
    asset = (await db.execute(
        select(Asset).where(Asset.project_id == project_id, Asset.id == asset_id)
    )).scalar_one_or_none()
    if not asset:
        return None

    asset.assign_date = _to_naive_utc(datetime.fromisoformat(assign_date)) if assign_date else None
    asset.due_date = _to_naive_utc(datetime.fromisoformat(due_date)) if due_date else None

    await db.commit()
    await db.refresh(asset)
    return _parse_asset(asset)


async def update_asset_note(db: AsyncSession, project_id: str, asset_id: str, note: str | None) -> dict | None:
    asset = (await db.execute(
        select(Asset).where(Asset.project_id == project_id, Asset.id == asset_id)
    )).scalar_one_or_none()
    if not asset:
        return None
    asset.note = note.strip() if note and note.strip() else None
    await db.commit()
    await db.refresh(asset)
    return _parse_asset(asset)


# ── Asset drawing lookup ──

async def asset_drawing_lookup(
    db: AsyncSession,
    project_id: str,
    asset_ids: list[str],
    user_id: str | None = None,
    is_project_admin: bool = True,
) -> list[dict]:
    ids = [str(a) for a in asset_ids if a]
    if not ids:
        return []
    if not is_project_admin:
        assigned_ids = await _assigned_asset_ids_for_user(db, project_id, user_id)
        ids = [aid for aid in ids if aid in assigned_ids]
        if not ids:
            return []
    rows = list((await db.execute(
        select(Asset.id, Asset.drawing_id).where(Asset.project_id == project_id, Asset.id.in_(ids))
    )).all())
    return [{"asset_id": r[0], "drawing_id": r[1]} for r in rows]


# ── Status updates ──

def _apply_status_cascade(
    db,
    asset: Asset,
    field: str,
    value,
    status_cols: list[str],
    project_id: str,
    performed_by_user_id: str | None,
    data: dict,
) -> None:
    """Mutate data in-place and add audit events to db session."""
    prev = data.get(field)
    data[field] = value

    if field in status_cols:
        next_filled = _is_filled(value)
        try:
            idx = status_cols.index(field)
        except ValueError:
            idx = -1
        if next_filled:
            # Forward cascade: auto-complete all earlier empty stages
            if idx > 0:
                for prev_col in status_cols[:idx]:
                    if not _is_filled(data.get(prev_col)):
                        data[prev_col] = value
                        db.add(AssetStatusEvent(
                            project_id=project_id,
                            asset_id=asset.id,
                            status_column=prev_col,
                            action="set",
                            value=(str(value) if value is not None else None),
                            performed_by_user_id=performed_by_user_id,
                        ))
        else:
            # Reverse cascade: when clearing a stage, also clear all later stages
            if idx >= 0:
                for later_col in status_cols[idx + 1:]:
                    if _is_filled(data.get(later_col)):
                        data[later_col] = value
                        db.add(AssetStatusEvent(
                            project_id=project_id,
                            asset_id=asset.id,
                            status_column=later_col,
                            action="clear",
                            value=None,
                            performed_by_user_id=performed_by_user_id,
                        ))

        prev_filled = _is_filled(prev)
        if prev_filled != next_filled:
            db.add(AssetStatusEvent(
                project_id=project_id,
                asset_id=asset.id,
                status_column=field,
                action="set" if next_filled else "clear",
                value=(str(value) if value is not None else None),
                performed_by_user_id=performed_by_user_id,
            ))


async def update_asset_status(
    db: AsyncSession,
    project_id: str,
    asset_id: str,
    updates: dict,
    performed_by_user_id: str | None,
    performed_by_email: str | None = None,
) -> dict | None:
    asset = (await db.execute(
        select(Asset).where(Asset.project_id == project_id, Asset.id == asset_id)
    )).scalar_one_or_none()
    if not asset:
        return None

    mapping = await _get_mapping(project_id, db)
    status_cols = _safe_json_str_list(mapping.status_columns) if mapping else []

    data = json.loads(asset.data) if isinstance(asset.data, str) else asset.data
    before_data = dict(data)

    for field, value in updates.items():
        _apply_status_cascade(db, asset, field, value, status_cols, project_id, performed_by_user_id, data)
    asset.data = json.dumps(data)

    # Write completion audit fields for every stage that changed empty→filled (or filled→empty).
    # Uses a single batch query instead of one LIKE scan per changed column.
    if performed_by_email:
        now = datetime.utcnow()
        cols_changed = [
            col for col in status_cols
            if _is_filled(before_data.get(col)) != _is_filled(data.get(col))
        ]
        if cols_changed:
            existing_tasks = list((await db.execute(
                select(StageTask).where(
                    StageTask.project_id == project_id,
                    StageTask.status_column.in_(cols_changed),
                )
            )).scalars().all())
            task_lookup: dict[tuple[str, str], StageTask] = {}
            for t in existing_tasks:
                for aid in _safe_json_str_list(t.asset_ids_json):
                    task_lookup[(t.status_column, aid)] = t

            for col in cols_changed:
                is_now_filled = _is_filled(data.get(col))
                t = task_lookup.get((col, asset_id))
                if t is None:
                    t = StageTask(
                        project_id=project_id,
                        status_column=col,
                        scope="asset",
                        asset_ids_json=json.dumps([asset_id]),
                    )
                    db.add(t)
                if is_now_filled:
                    # Only stamp completion if not already recorded — never
                    # overwrite a prior timestamp (e.g. admin-set StageTask).
                    if t.completed_at is None:
                        t.completed_by_email = performed_by_email.strip().lower()
                        t.completed_at = _to_naive_utc(now)
                else:
                    t.completed_by_email = None
                    t.completed_at = None

    await db.commit()
    await db.refresh(asset)
    return _parse_asset(asset)


async def bulk_update_status(
    db: AsyncSession,
    project_id: str,
    asset_ids: list[str],
    updates: dict,
    performed_by_user_id: str | None,
    performed_by_email: str | None = None,
) -> int:
    if not asset_ids or not updates:
        return 0

    assets = list((await db.execute(
        select(Asset).where(Asset.project_id == project_id, Asset.id.in_(asset_ids))
    )).scalars().all())

    if not assets:
        return 0

    mapping = await _get_mapping(project_id, db)
    status_cols = _safe_json_str_list(mapping.status_columns) if mapping else []

    now = datetime.utcnow()

    # Collect which (asset_id, col) pairs changed fill-state.
    # Avoids calling _upsert_stage_task_completion per-asset (which fires a
    # LIKE '%"id"%' full-table-scan for every asset × every status column).
    completions_to_set: list[tuple[str, str]] = []   # (asset_id, col) — empty→filled
    completions_to_clear: list[tuple[str, str]] = [] # (asset_id, col) — filled→empty

    for asset in assets:
        data = json.loads(asset.data) if isinstance(asset.data, str) else asset.data
        before_data = dict(data)

        for field, value in updates.items():
            _apply_status_cascade(db, asset, field, value, status_cols, project_id, performed_by_user_id, data)
        asset.data = json.dumps(data)

        if performed_by_email:
            for col in status_cols:
                was_empty = not _is_filled(before_data.get(col))
                is_now_filled = _is_filled(data.get(col))
                if was_empty and is_now_filled:
                    completions_to_set.append((asset.id, col))
                elif not was_empty and not is_now_filled:
                    completions_to_clear.append((asset.id, col))

    # Batch completion writes: ONE query for all affected columns instead of
    # one LIKE query per asset per column (was 200 × N_cols round-trips → now 1).
    if performed_by_email and (completions_to_set or completions_to_clear):
        all_cols = list({col for _, col in completions_to_set + completions_to_clear})

        existing_tasks = list((await db.execute(
            select(StageTask).where(
                StageTask.project_id == project_id,
                StageTask.status_column.in_(all_cols),
            )
        )).scalars().all())

        # Build in-memory lookup: (status_column, asset_id) → StageTask
        task_lookup: dict[tuple[str, str], StageTask] = {}
        for t in existing_tasks:
            for aid in _safe_json_str_list(t.asset_ids_json):
                task_lookup[(t.status_column, aid)] = t

        for asset_id, col in completions_to_set:
            t = task_lookup.get((col, asset_id))
            if t is None:
                t = StageTask(
                    project_id=project_id,
                    status_column=col,
                    scope="asset",
                    asset_ids_json=json.dumps([asset_id]),
                )
                db.add(t)
                task_lookup[(col, asset_id)] = t
            # Only stamp completion if not already recorded.
            # Prevents overwriting a prior completed_at when assets.data was
            # stale (e.g. admin-created StageTask) or on duplicate bulk calls.
            if t.completed_at is None:
                t.completed_by_email = performed_by_email.strip().lower()
                t.completed_at = _to_naive_utc(now)

        for asset_id, col in completions_to_clear:
            t = task_lookup.get((col, asset_id))
            if t is None:
                t = StageTask(
                    project_id=project_id,
                    status_column=col,
                    scope="asset",
                    asset_ids_json=json.dumps([asset_id]),
                )
                db.add(t)
                task_lookup[(col, asset_id)] = t
            t.completed_by_email = None
            t.completed_at = None

    await db.commit()
    return len(assets)


# ── Drawing mapping ──

async def pixel_map_drawing(db: AsyncSession, project_id: str, drawing_id: str) -> dict:
    drawing = (await db.execute(
        select(DrawingSheet).where(DrawingSheet.id == drawing_id, DrawingSheet.project_id == project_id)
    )).scalar_one_or_none()
    if not drawing:
        raise LookupError("Drawing not found")
    mapped_count = await apply_pixel_map_to_assets(project_id=project_id, drawing_id=drawing_id, db=db)
    return {"message": f"Pixel map applied. {mapped_count} assets mapped.", "mapped_count": mapped_count}


async def get_mapped_points(
    db: AsyncSession,
    project_id: str,
    drawing_id: str,
    user_id: str | None = None,
    is_project_admin: bool = True,
) -> list[dict]:
    stmt = select(Asset).where(Asset.project_id == project_id, Asset.drawing_id == drawing_id)
    if not is_project_admin:
        assigned_ids = await _assigned_asset_ids_for_user(db, project_id, user_id)
        if assigned_ids:
            stmt = stmt.where(Asset.id.in_(assigned_ids))
        else:
            stmt = stmt.where(Asset.id.in_([]))

    assets = (await db.execute(stmt)).scalars().all()

    mapping = await _get_mapping(project_id, db)
    status_columns = json.loads(mapping.status_columns) if mapping else []
    status_colors = _safe_json_dict(getattr(mapping, "status_colors", None)) if mapping else {}
    label_column = mapping.label_column if mapping else None

    points = []
    for asset in assets:
        cx = asset.canvas_x
        cy = asset.canvas_y
        if cx is None or cy is None:
            continue

        data = json.loads(asset.data) if isinstance(asset.data, str) else asset.data
        status, color = get_asset_status(asset, status_columns)
        label = data.get(label_column, asset.unique_id) if label_column else asset.unique_id

        stage_color = None
        if status_columns and status_colors:
            last_filled = None
            for col in status_columns:
                v = data.get(col)
                if v is not None and str(v).strip():
                    last_filled = col
            if last_filled:
                stage_color = status_colors.get(last_filled)

        points.append({
            "id": asset.id,
            "asset_id": asset.unique_id,
            "label": str(label or asset.unique_id),
            "canvas_x": cx,
            "canvas_y": cy,
            "status": status,
            "color": stage_color or color,
            "data": data,
        })

    return points


# ── Stage tasks ──

def _task_to_response(t: StageTask, user_email_map: dict) -> StageTaskResponse:
    return StageTaskResponse(
        id=t.id,
        project_id=t.project_id,
        status_column=t.status_column,
        scope=t.scope,
        asset_ids=_safe_json_str_list(t.asset_ids_json),
        assigned_to_email=user_email_map.get(t.assigned_to_user_id),
        assigned_by_email=user_email_map.get(t.assigned_by_user_id),
        assign_date=getattr(t, "assign_date", None),
        due_date=t.due_date,
        note=t.note,
        completed_by_email=getattr(t, "completed_by_email", None),
        completed_at=getattr(t, "completed_at", None),
        created_at=t.created_at,
        updated_at=t.updated_at,
    )


async def list_my_stage_tasks(db: AsyncSession, project_id: str, user_id: str) -> list[StageTaskResponse]:
    tasks = list((await db.execute(
        select(StageTask)
        .where(StageTask.project_id == project_id, StageTask.assigned_to_user_id == user_id)
        .order_by(StageTask.due_date.asc().nullslast(), StageTask.created_at.desc())
    )).scalars().all())
    all_user_ids = {t.assigned_to_user_id for t in tasks} | {t.assigned_by_user_id for t in tasks}
    email_map = await _batch_user_emails(db, all_user_ids)
    return [_task_to_response(t, email_map) for t in tasks]


async def list_stage_tasks(
    db: AsyncSession,
    project_id: str,
    user_id: str,
    is_project_admin: bool,
    status_column: str | None = None,
    assigned_to_email: str | None = None,
) -> list[StageTaskResponse]:
    stmt = select(StageTask).where(StageTask.project_id == project_id)
    if status_column:
        stmt = stmt.where(StageTask.status_column == status_column)
    if is_project_admin:
        if assigned_to_email:
            uid = await _resolve_user_id_by_email(db, assigned_to_email.strip().lower())
            if not uid:
                return []
            stmt = stmt.where(StageTask.assigned_to_user_id == uid)
    else:
        stmt = stmt.where(StageTask.assigned_to_user_id == user_id)
    stmt = stmt.order_by(StageTask.due_date.asc().nullslast(), StageTask.created_at.desc())
    tasks = list((await db.execute(stmt)).scalars().all())
    all_user_ids = {t.assigned_to_user_id for t in tasks} | {t.assigned_by_user_id for t in tasks}
    email_map = await _batch_user_emails(db, all_user_ids)
    return [_task_to_response(t, email_map) for t in tasks]


async def get_stage_tasks_calendar(db: AsyncSession, project_id: str) -> list[StageTaskCalendarEvent]:
    tasks = list((await db.execute(
        select(StageTask)
        .where(StageTask.project_id == project_id, StageTask.due_date.isnot(None))
        .order_by(StageTask.due_date.asc())
    )).scalars().all())
    all_user_ids = {t.assigned_to_user_id for t in tasks}
    email_map = await _batch_user_emails(db, all_user_ids)
    return [
        StageTaskCalendarEvent(
            id=t.id,
            title=f"{t.status_column} due ({len(_safe_json_str_list(t.asset_ids_json))})",
            status_column=t.status_column,
            due_date=t.due_date,
            assignee_email=email_map.get(t.assigned_to_user_id),
            asset_count=len(_safe_json_str_list(t.asset_ids_json)),
        )
        for t in tasks
    ]


async def create_stage_task(
    db: AsyncSession,
    project_id: str,
    payload,
    created_by_user_id: str,
    created_by_email: str,
) -> tuple[StageTaskResponse, str | None, str | None, str | None]:
    """Create task. Returns (response, assigned_to_email, email_subject, email_html) for background send."""
    mapping = await _get_mapping(project_id, db)
    if not mapping:
        raise LookupError("No column mapping found")
    status_cols = _safe_json_str_list(mapping.status_columns)
    if payload.status_column not in status_cols:
        raise ValueError("Invalid status_column for this project")

    asset_ids = [str(a) for a in (payload.asset_ids or []) if a]
    if not asset_ids:
        raise ValueError("asset_ids is required")

    assigned_to_email = payload.assigned_to_email.strip().lower() if payload.assigned_to_email else None
    assigned_to_user_id = await _resolve_user_id_by_email(db, assigned_to_email) if assigned_to_email else None
    if assigned_to_email and not assigned_to_user_id:
        raise LookupError("Assigned user not found")

    t = StageTask(
        project_id=project_id,
        status_column=payload.status_column,
        scope="asset" if len(asset_ids) == 1 else "selection",
        asset_ids_json=json.dumps(asset_ids),
        assigned_to_user_id=assigned_to_user_id,
        assigned_by_user_id=created_by_user_id,
        assign_date=_to_naive_utc(payload.assign_date) if payload.assign_date else None,
        due_date=_to_naive_utc(payload.due_date),
        note=payload.note,
        completed_by_email=getattr(payload, 'completed_by_email', None),
        completed_at=_to_naive_utc(payload.completed_at) if getattr(payload, 'completed_at', None) else None,
    )
    db.add(t)
    await db.commit()
    await db.refresh(t)

    email_subject = email_html = None
    if assigned_to_email:
        project_row = (await db.execute(select(Project).where(Project.id == project_id))).scalar_one_or_none()
        proj_name = project_row.name if project_row else project_id
        proj_desc = (project_row.description or "") if project_row else ""

        asset_objs = list((await db.execute(
            select(Asset).where(Asset.id.in_(asset_ids), Asset.project_id == project_id)
        )).scalars().all())
        label_col = mapping.label_column
        email_assets = []
        for a in asset_objs:
            lbl = ""
            if label_col:
                d = json.loads(a.data) if isinstance(a.data, str) else (a.data or {})
                lv = d.get(label_col)
                if lv and str(lv).strip():
                    lbl = str(lv).strip()
            email_assets.append({"unique_id": a.unique_id, "label": lbl})

        email_subject = f"Task Assignment: {payload.status_column} — {proj_name}"
        email_html = _build_assignment_html(
            project_name=proj_name,
            project_desc=proj_desc,
            status_column=payload.status_column,
            assigned_by=created_by_email,
            assign_date=str(t.assign_date)[:10] if t.assign_date else "—",
            due_date=str(t.due_date)[:10] if t.due_date else "—",
            note=t.note or "—",
            assets=email_assets,
        )

    response = StageTaskResponse(
        id=t.id,
        project_id=t.project_id,
        status_column=t.status_column,
        scope=t.scope,
        asset_ids=asset_ids,
        assigned_to_email=assigned_to_email,
        assigned_by_email=created_by_email,
        assign_date=t.assign_date,
        due_date=t.due_date,
        note=t.note,
        completed_by_email=getattr(t, 'completed_by_email', None),
        completed_at=getattr(t, 'completed_at', None),
        created_at=t.created_at,
        updated_at=t.updated_at,
    )
    return response, assigned_to_email, email_subject, email_html


async def update_stage_task(
    db: AsyncSession,
    project_id: str,
    task_id: str,
    payload,
    updated_by_user_id: str,
    updated_by_email: str,
) -> tuple[StageTaskResponse, str | None, str | None, str | None]:
    """Update task. Returns (response, assigned_to_email, email_subject, email_html)."""
    t = (await db.execute(
        select(StageTask).where(StageTask.id == task_id, StageTask.project_id == project_id)
    )).scalar_one_or_none()
    if not t:
        raise LookupError("Stage task not found")

    assigned_to_email = None
    if payload.assigned_to_email is not None:
        if payload.assigned_to_email.strip() == "":
            t.assigned_to_user_id = None
        else:
            assigned_to_email = payload.assigned_to_email.strip().lower()
            uid = await _resolve_user_id_by_email(db, assigned_to_email)
            if not uid:
                raise LookupError("Assigned user not found")
            t.assigned_to_user_id = uid
            t.assigned_by_user_id = updated_by_user_id
    if payload.due_date is not None:
        t.due_date = _to_naive_utc(payload.due_date)
    if payload.assign_date is not None:
        t.assign_date = _to_naive_utc(payload.assign_date)
    if payload.note is not None:
        t.note = payload.note
    if payload.completed_by_email is not None:
        t.completed_by_email = payload.completed_by_email.strip() if payload.completed_by_email.strip() else None
    if payload.completed_at is not None:
        t.completed_at = _to_naive_utc(payload.completed_at)

    await db.commit()
    await db.refresh(t)

    email_subject = email_html = None
    if assigned_to_email:
        project_row = (await db.execute(select(Project).where(Project.id == project_id))).scalar_one_or_none()
        proj_name = project_row.name if project_row else project_id
        proj_desc = (project_row.description or "") if project_row else ""

        update_asset_ids = _safe_json_str_list(t.asset_ids_json)
        asset_objs = list((await db.execute(
            select(Asset).where(Asset.id.in_(update_asset_ids), Asset.project_id == project_id)
        )).scalars().all())
        upd_mapping = await _get_mapping(project_id, db)
        label_col = upd_mapping.label_column if upd_mapping else None
        email_assets = []
        for a in asset_objs:
            lbl = ""
            if label_col:
                d = json.loads(a.data) if isinstance(a.data, str) else (a.data or {})
                lv = d.get(label_col)
                if lv and str(lv).strip():
                    lbl = str(lv).strip()
            email_assets.append({"unique_id": a.unique_id, "label": lbl})

        email_subject = f"Task Assignment Updated: {t.status_column} — {proj_name}"
        email_html = _build_assignment_html(
            project_name=proj_name,
            project_desc=proj_desc,
            status_column=t.status_column,
            assigned_by=updated_by_email,
            assign_date=str(t.assign_date)[:10] if getattr(t, "assign_date", None) else "—",
            due_date=str(t.due_date)[:10] if t.due_date else "—",
            note=t.note or "—",
            assets=email_assets,
        )

    response = StageTaskResponse(
        id=t.id,
        project_id=t.project_id,
        status_column=t.status_column,
        scope=t.scope,
        asset_ids=_safe_json_str_list(t.asset_ids_json),
        assigned_to_email=await _resolve_user_email(db, t.assigned_to_user_id),
        assigned_by_email=await _resolve_user_email(db, t.assigned_by_user_id),
        assign_date=getattr(t, "assign_date", None),
        due_date=t.due_date,
        note=t.note,
        completed_by_email=getattr(t, 'completed_by_email', None),
        completed_at=getattr(t, 'completed_at', None),
        created_at=t.created_at,
        updated_at=t.updated_at,
    )
    return response, assigned_to_email, email_subject, email_html


async def mark_stage_task_complete(
    db: AsyncSession,
    project_id: str,
    task_id: str,
    completed_by_email: str | None,
    completed_at,  # datetime | None
) -> StageTaskResponse:
    """Update only completion fields. No admin required — called by assignee."""
    t = (await db.execute(
        select(StageTask).where(StageTask.id == task_id, StageTask.project_id == project_id)
    )).scalar_one_or_none()
    if not t:
        raise LookupError("Stage task not found")
    # Invariant: completed_at and completed_by_email are always set/cleared together.
    if completed_by_email and completed_at:
        # Only stamp if not already recorded — prevents the old frontend
        # upsertCompletion path from overwriting a timestamp set by
        # update_asset_status / bulk_update_status in the same action.
        if t.completed_at is None:
            t.completed_by_email = completed_by_email.strip().lower()
            t.completed_at = _to_naive_utc(completed_at)
    else:
        # Explicit clear — always honour.
        t.completed_by_email = None
        t.completed_at = None
    await db.commit()
    await db.refresh(t)
    email_map = await _batch_user_emails(db, {t.assigned_to_user_id, t.assigned_by_user_id})
    return _task_to_response(t, email_map)


async def bulk_complete_stage_by_asset(
    db: AsyncSession,
    project_id: str,
    asset_ids: list[str],
    status_column: str,
    completed_by_email: str | None,
    completed_at,  # datetime | None
    completer_user_id: str,
    force: bool = False,
) -> dict:
    """Mark completion metadata for many assets in one transaction.
    force=True: always overwrite existing completed_at (used by Edit Completion tab).
    force=False: only stamp if completed_at is not already set (automatic tracking).
    """
    ids = [str(a) for a in asset_ids if a]
    if not ids:
        return {"updated": 0}

    # Invariant: completed_at and completed_by_email are always set/cleared together.
    if completed_by_email and completed_at:
        completed_by = completed_by_email.strip().lower()
        completed_at_naive = _to_naive_utc(completed_at)
    else:
        completed_by = None
        completed_at_naive = None

    tasks = list((await db.execute(
        select(StageTask).where(
            StageTask.project_id == project_id,
            StageTask.status_column == status_column,
        ).order_by(StageTask.created_at.desc())
    )).scalars().all())

    asset_to_task: dict[str, StageTask] = {}
    for task in tasks:
        for aid in _safe_json_str_list(task.asset_ids_json):
            if aid not in asset_to_task:
                asset_to_task[aid] = task

    updated = 0
    for asset_id in ids:
        task = asset_to_task.get(asset_id)
        if task is None:
            task = StageTask(
                project_id=project_id,
                status_column=status_column,
                scope="asset",
                asset_ids_json=json.dumps([asset_id]),
            )
            db.add(task)
            # No flush needed — IDs are Python-generated UUIDs; commit handles all inserts.
            asset_to_task[asset_id] = task
        if completed_by is not None:
            # force=True  → Edit Completion tab: always overwrite (admin intent).
            # force=False → automatic tracking: only stamp if not already recorded
            #               so bulk_update_status's atomic write is never clobbered.
            if force or task.completed_at is None:
                task.completed_by_email = completed_by
                task.completed_at = completed_at_naive
        else:
            # Clearing — always honour regardless of force flag.
            task.completed_by_email = None
            task.completed_at = None
        updated += 1

    await db.commit()
    return {"updated": updated}


async def complete_stage_by_asset(
    db: AsyncSession,
    project_id: str,
    asset_id: str,
    status_column: str,
    completed_by_email: str | None,
    completed_at,  # datetime | None
    completer_user_id: str,
) -> StageTaskResponse:
    """Find or create a stage task for this asset+column and mark it complete.
    No admin required — for when the user completes a stage with no prior assignment.
    """
    t = (await db.execute(
        select(StageTask).where(
            StageTask.project_id == project_id,
            StageTask.status_column == status_column,
            # Use quoted match so we find the exact UUID as a JSON array element,
            # not as a substring of another ID (e.g. "abc" inside "abcdef").
            StageTask.asset_ids_json.like(f'%"{asset_id}"%'),
        ).order_by(StageTask.created_at.desc())
    )).scalars().first()

    if t is None:
        # Create a minimal task record for this self-completion.
        # Do NOT set assigned_to_user_id — this is a completion, not an assignment.
        t = StageTask(
            project_id=project_id,
            status_column=status_column,
            scope="asset",
            asset_ids_json=json.dumps([asset_id]),
        )
        db.add(t)
        await db.flush()

    # Invariant: completed_at and completed_by_email are always set/cleared together.
    if completed_by_email and completed_at:
        # Only stamp if not already recorded — this endpoint is called by the
        # old deployed frontend (upsertCompletion / completeByAsset) which fires
        # after update_asset_status has already written the timestamp.
        if t.completed_at is None:
            t.completed_by_email = completed_by_email.strip().lower()
            t.completed_at = _to_naive_utc(completed_at)
    else:
        t.completed_by_email = None
        t.completed_at = None
    await db.commit()
    await db.refresh(t)
    email_map = await _batch_user_emails(db, {t.assigned_to_user_id, t.assigned_by_user_id})
    return _task_to_response(t, email_map)


async def delete_stage_task(db: AsyncSession, project_id: str, task_id: str) -> bool:
    t = (await db.execute(
        select(StageTask).where(StageTask.id == task_id, StageTask.project_id == project_id)
    )).scalar_one_or_none()
    if not t:
        return False
    await db.delete(t)
    await db.commit()
    return True


# ── Asset messages ──

async def list_asset_messages(
    db: AsyncSession, project_id: str, asset_id: str, current_user_id: str
) -> list[AssetMessageResponse]:
    msgs = list((await db.execute(
        select(AssetMessage)
        .where(AssetMessage.asset_id == asset_id, AssetMessage.project_id == project_id)
        .order_by(AssetMessage.created_at.asc())
    )).scalars().all())
    user_ids = {m.user_id for m in msgs if m.user_id}
    email_map = await _batch_user_emails(db, user_ids)
    return [
        AssetMessageResponse(
            id=m.id,
            asset_id=m.asset_id,
            project_id=m.project_id,
            user_email=email_map.get(m.user_id) if m.user_id else None,
            content=m.content,
            is_own=(m.user_id == current_user_id),
            created_at=m.created_at,
            updated_at=m.updated_at,
        )
        for m in msgs
    ]


async def post_asset_message(
    db: AsyncSession, project_id: str, asset_id: str, content: str, user_id: str, user_email: str
) -> AssetMessageResponse:
    asset = (await db.execute(
        select(Asset).where(Asset.id == asset_id, Asset.project_id == project_id)
    )).scalar_one_or_none()
    if not asset:
        raise LookupError("Asset not found")

    msg = AssetMessage(asset_id=asset_id, project_id=project_id, user_id=user_id, content=content)
    db.add(msg)
    await db.commit()
    await db.refresh(msg)

    return AssetMessageResponse(
        id=msg.id,
        asset_id=msg.asset_id,
        project_id=msg.project_id,
        user_email=user_email,
        content=msg.content,
        is_own=True,
        created_at=msg.created_at,
        updated_at=msg.updated_at,
    )


async def delete_asset_message(
    db: AsyncSession,
    project_id: str,
    asset_id: str,
    message_id: str,
    current_user_id: str,
    is_admin: bool,
) -> bool:
    msg = (await db.execute(
        select(AssetMessage).where(
            AssetMessage.id == message_id,
            AssetMessage.asset_id == asset_id,
            AssetMessage.project_id == project_id,
        )
    )).scalar_one_or_none()
    if not msg:
        raise LookupError("Message not found")
    if msg.user_id != current_user_id and not is_admin:
        raise PermissionError("You can only delete your own messages")
    await db.delete(msg)
    await db.commit()
    return True


# ── Stage overview reporting ──

async def stage_overview_cards(db: AsyncSession, project_id: str) -> list[StageOverviewCard]:
    mapping = await _get_mapping(project_id, db)
    if not mapping:
        return []
    status_cols = _safe_json_str_list(mapping.status_columns)
    if not status_cols:
        return []

    assets = list((await db.execute(select(Asset).where(Asset.project_id == project_id))).scalars().all())
    finished_by_col: dict[str, int] = {c: 0 for c in status_cols}
    asset_data_by_id: dict[str, dict] = {}
    for a in assets:
        d = json.loads(a.data) if isinstance(a.data, str) else a.data
        asset_data_by_id[a.id] = d
        for c in status_cols:
            if _is_filled(d.get(c)):
                finished_by_col[c] += 1

    tasks = list((await db.execute(select(StageTask).where(StageTask.project_id == project_id))).scalars().all())
    assigned_assets_by_col: dict[str, set[str]] = {c: set() for c in status_cols}
    due_assets_by_col: dict[str, set[str]] = {c: set() for c in status_cols}
    overdue_assets_by_col: dict[str, set[str]] = {c: set() for c in status_cols}
    today = date.today()

    for t in tasks:
        col = t.status_column
        if col not in assigned_assets_by_col:
            continue
        asset_ids = _safe_json_str_list(t.asset_ids_json)
        for aid in asset_ids:
            assigned_assets_by_col[col].add(aid)
        if t.due_date is None:
            continue
        due_dt = t.due_date.date()
        for aid in asset_ids:
            if _is_filled((asset_data_by_id.get(aid) or {}).get(col)):
                continue
            due_assets_by_col[col].add(aid)
            if due_dt < today:
                overdue_assets_by_col[col].add(aid)

    unassigned_by_col: dict[str, int] = {c: 0 for c in status_cols}
    for a in assets:
        d = asset_data_by_id.get(a.id) or {}
        for c in status_cols:
            if _is_filled(d.get(c)):
                continue
            if a.id not in assigned_assets_by_col[c]:
                unassigned_by_col[c] += 1

    return [
        StageOverviewCard(
            status_column=c,
            finished_count=finished_by_col.get(c, 0),
            assigned_count=len(assigned_assets_by_col.get(c, set())),
            due_count=len(due_assets_by_col.get(c, set())),
            overdue_count=len(overdue_assets_by_col.get(c, set())),
            unassigned_count=unassigned_by_col.get(c, 0),
        )
        for c in status_cols
    ]


async def stage_overview_detail(
    db: AsyncSession,
    project_id: str,
    status_column: str,
    filter: str | None,
    search: str | None,
    offset: int,
    limit: int,
) -> StageOverviewDetailResponse:
    mapping = await _get_mapping(project_id, db)
    if not mapping:
        raise LookupError("No column mapping found")
    status_cols = _safe_json_str_list(mapping.status_columns)
    if status_column not in status_cols:
        raise ValueError("Invalid status_column for this project")

    label_col = mapping.label_column
    assets = list((await db.execute(select(Asset).where(Asset.project_id == project_id))).scalars().all())

    tasks = list((await db.execute(
        select(StageTask).where(StageTask.project_id == project_id, StageTask.status_column == status_column)
    )).scalars().all())

    task_by_asset_id: dict[str, StageTask] = {}
    for t in tasks:
        for aid in _safe_json_str_list(t.asset_ids_json):
            prev = task_by_asset_id.get(aid)
            if prev is None:
                task_by_asset_id[aid] = t
            else:
                # Prefer the task that has explicit completion info (admin edit)
                t_has_completion = bool(getattr(t, 'completed_by_email', None))
                prev_has_completion = bool(getattr(prev, 'completed_by_email', None))
                if t_has_completion and not prev_has_completion:
                    task_by_asset_id[aid] = t
                elif not t_has_completion and not prev_has_completion:
                    # Fall back to nearest due date
                    pd = prev.due_date
                    td = t.due_date
                    if pd is None and td is not None:
                        task_by_asset_id[aid] = t
                    elif pd is not None and td is not None and td < pd:
                        task_by_asset_id[aid] = t

    events = list((await db.execute(
        select(AssetStatusEvent)
        .where(
            AssetStatusEvent.project_id == project_id,
            AssetStatusEvent.status_column == status_column,
            AssetStatusEvent.action == "set",
        )
        .order_by(AssetStatusEvent.performed_at.desc())
    )).scalars().all())
    finish_evt_by_asset_id: dict[str, AssetStatusEvent] = {}
    for e in events:
        if e.asset_id not in finish_evt_by_asset_id:
            finish_evt_by_asset_id[e.asset_id] = e

    batch_user_ids = {e.performed_by_user_id for e in finish_evt_by_asset_id.values()}
    batch_user_ids |= {t.assigned_to_user_id for t in task_by_asset_id.values()}
    user_email_map = await _batch_user_emails(db, batch_user_ids)

    today = date.today()
    rows: list[StageOverviewAssetRow] = []
    for a in assets:
        data = json.loads(a.data) if isinstance(a.data, str) else a.data
        is_finished = _is_filled(data.get(status_column))

        t = task_by_asset_id.get(a.id)
        due_date = t.due_date if t else None
        is_due = bool(due_date and (not is_finished))
        is_overdue = bool(due_date and (not is_finished) and (due_date.date() < today))

        finished_at = finished_by = None
        if is_finished:
            # Priority 1: explicit completed_by_email/completed_at on the StageTask (editable by admin)
            if t and getattr(t, 'completed_by_email', None):
                finished_by = t.completed_by_email
                finished_at = getattr(t, 'completed_at', None) or _parse_date_like(data.get(status_column))
            else:
                # Priority 2: AssetStatusEvent (who set the status)
                evt = finish_evt_by_asset_id.get(a.id)
                if evt:
                    finished_at = evt.performed_at
                    finished_by = user_email_map.get(evt.performed_by_user_id)
                else:
                    finished_at = _parse_date_like(data.get(status_column))

        label = None
        if label_col:
            lv = data.get(label_col)
            label = str(lv) if lv is not None and str(lv).strip() else None

        rows.append(StageOverviewAssetRow(
            asset_id=a.id,
            unique_id=a.unique_id,
            label=label,
            status_column=status_column,
            is_finished=is_finished,
            assignee_email=user_email_map.get(t.assigned_to_user_id) if t else None,
            assign_date=t.assign_date if t else None,
            due_date=due_date,
            note=t.note if t else None,
            is_due=is_due,
            is_overdue=is_overdue,
            finished_at=finished_at,
            finished_by_email=finished_by,
        ))

    f = (filter or "all").lower()
    if f == "finished":
        rows = [r for r in rows if r.is_finished]
    elif f == "due":
        rows = [r for r in rows if r.is_due]
    elif f == "overdue":
        rows = [r for r in rows if r.is_overdue]
    elif f == "unassigned":
        rows = [r for r in rows if (not r.is_finished) and (not r.assignee_email)]

    if search and search.strip():
        q = search.strip().lower()
        rows = [r for r in rows if q in (r.unique_id or "").lower() or q in (r.label or "").lower()]

    total = len(rows)
    rows = rows[offset: offset + max(1, min(limit, 5000))]
    return StageOverviewDetailResponse(status_column=status_column, total=total, items=rows)


async def stage_page_breakdown(db: AsyncSession, project_id: str) -> list[StageColumnBreakdown]:
    mapping = await _get_mapping(project_id, db)
    if not mapping:
        return []
    status_cols = _safe_json_str_list(mapping.status_columns)
    if not status_cols:
        return []

    assets = list((await db.execute(select(Asset).where(Asset.project_id == project_id))).scalars().all())

    raw_page_mapping = _safe_json_dict(getattr(mapping, "page_mapping", None)) if mapping else {}
    page_name_column = getattr(mapping, "page_name_column", None)
    has_mapping = bool(raw_page_mapping)
    page_mapping: dict[str, str] = raw_page_mapping
    drawing_to_page: dict[str, str] = {v: k for k, v in raw_page_mapping.items()}

    def _build_breakdown(status_col: str) -> StageColumnBreakdown:
        if has_mapping:
            counters: dict[str, dict] = {pn: {"drawing_id": did, "filled": 0, "empty": 0} for pn, did in page_mapping.items()}
            no_page_filled = no_page_empty = 0
            for asset in assets:
                data = json.loads(asset.data) if isinstance(asset.data, str) else asset.data
                filled = _is_filled(data.get(status_col))
                if asset.drawing_id and asset.drawing_id in drawing_to_page:
                    pn = drawing_to_page[asset.drawing_id]
                    if filled:
                        counters[pn]["filled"] += 1
                    else:
                        counters[pn]["empty"] += 1
                elif page_name_column and page_name_column in data:
                    pn_val = str(data[page_name_column]).strip()
                    if pn_val in counters:
                        if filled:
                            counters[pn_val]["filled"] += 1
                        else:
                            counters[pn_val]["empty"] += 1
                    else:
                        if filled:
                            no_page_filled += 1
                        else:
                            no_page_empty += 1
                else:
                    if filled:
                        no_page_filled += 1
                    else:
                        no_page_empty += 1

            pages = [
                StagePageRow(
                    page_name=pn,
                    drawing_id=info["drawing_id"],
                    filled=info["filled"],
                    empty=info["empty"],
                    total=info["filled"] + info["empty"],
                )
                for pn, info in counters.items()
            ]
            if no_page_filled + no_page_empty > 0:
                pages.append(StagePageRow(
                    page_name="(No Page)",
                    drawing_id=None,
                    filled=no_page_filled,
                    empty=no_page_empty,
                    total=no_page_filled + no_page_empty,
                ))
            return StageColumnBreakdown(status_column=status_col, pages=pages, has_mapping=True)
        else:
            filled_count = sum(
                1 for a in assets
                if _is_filled((json.loads(a.data) if isinstance(a.data, str) else a.data).get(status_col))
            )
            empty_count = len(assets) - filled_count
            return StageColumnBreakdown(
                status_column=status_col,
                has_mapping=False,
                pages=[StagePageRow(page_name="Overall", drawing_id=None, filled=filled_count, empty=empty_count, total=len(assets))],
            )

    return [_build_breakdown(c) for c in status_cols]


async def get_project_stats(db: AsyncSession, project_id: str) -> dict:
    assets = list((await db.execute(select(Asset).where(Asset.project_id == project_id))).scalars().all())
    mapping = await _get_mapping(project_id, db)
    status_columns = _safe_json_list(mapping.status_columns) if mapping else []
    hierarchy_columns = _safe_json_list(mapping.hierarchy_columns) if mapping else []

    total = len(assets)
    with_coords = sum(1 for a in assets if a.coord_x is not None)
    mapped = sum(1 for a in assets if a.canvas_x is not None)

    status_counts = {"pending": 0, "in_progress": 0, "complete": 0}
    for a in assets:
        status, _ = get_asset_status(a, status_columns)
        status_counts[status] = status_counts.get(status, 0) + 1

    hierarchy_counts = {}
    for col in hierarchy_columns:
        values = set()
        for a in assets:
            data = json.loads(a.data) if isinstance(a.data, str) else a.data
            val = data.get(col)
            if val:
                values.add(str(val))
        hierarchy_counts[col] = len(values)

    status_field_counts = {}
    for col in status_columns:
        count = sum(
            1 for a in assets
            if (lambda d: d.get(col) is not None and str(d.get(col)).strip())(
                json.loads(a.data) if isinstance(a.data, str) else a.data
            )
        )
        status_field_counts[col] = count

    return {
        "total_assets": total,
        "with_coordinates": with_coords,
        "mapped_to_drawing": mapped,
        "status_counts": status_counts,
        "hierarchy_counts": hierarchy_counts,
        "status_field_counts": status_field_counts,
    }
