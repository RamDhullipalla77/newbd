"""Coordinate mapper service - transforms world coordinates to PDF canvas pixels.

Uses an affine transformation based on 2 user-provided reference points
to map coordinates onto the rendered PDF image.

Also handles hierarchy tree building and asset status computation
using the project's dynamic ColumnMapping.
"""

import json
import math
from typing import List, Optional, Tuple
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update, func

from app.models.asset import Asset
from app.models.column_mapping import ColumnMapping
from app.models.project import DrawingCalibration


def _safe_asset_data(a: Asset) -> dict:
    """Safely parse Asset.data into a dict.

    Malformed JSON or unexpected types fall back to {} so one bad payload
    cannot crash hierarchy/status generation.
    """
    raw = a.data
    if raw is None:
        return {}
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return {}
        try:
            parsed = json.loads(s)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def compute_affine_transform(
    pdf_x1: float, pdf_y1: float, world_x1: float, world_y1: float,
    pdf_x2: float, pdf_y2: float, world_x2: float, world_y2: float,
) -> dict:
    """Compute affine transform parameters from 2 reference point pairs."""
    dw_x = world_x2 - world_x1
    dw_y = world_y2 - world_y1
    dp_x = pdf_x2 - pdf_x1
    dp_y = pdf_y2 - pdf_y1

    if abs(dw_x) < 1e-10 and abs(dw_y) < 1e-10:
        raise ValueError("Reference points are too close in world space.")

    scale_x = dp_x / dw_x if abs(dw_x) > 1e-10 else 0
    scale_y = dp_y / dw_y if abs(dw_y) > 1e-10 else 0

    offset_x = pdf_x1 - world_x1 * scale_x
    offset_y = pdf_y1 - world_y1 * scale_y

    rotation_rad = math.atan2(dp_y, dp_x) - math.atan2(dw_y, dw_x)
    rotation_deg = math.degrees(rotation_rad)

    return {
        "scale_x": scale_x,
        "scale_y": scale_y,
        "offset_x": offset_x,
        "offset_y": offset_y,
        "rotation_deg": rotation_deg,
    }


def compute_single_point_transform(
    pdf_x: float, pdf_y: float,
    world_x: float, world_y: float,
    scale: float,
    flip_y: bool = True,
) -> dict:
    """Compute transform from 1 reference point + a known scale."""
    scale_x = scale
    scale_y = -scale if flip_y else scale

    offset_x = pdf_x - world_x * scale_x
    offset_y = pdf_y - world_y * scale_y

    return {
        "scale_x": scale_x,
        "scale_y": scale_y,
        "offset_x": offset_x,
        "offset_y": offset_y,
        "rotation_deg": 0.0,
    }


def world_to_canvas(
    world_x: float,
    world_y: float,
    scale_x: float,
    scale_y: float,
    offset_x: float,
    offset_y: float,
) -> Tuple[float, float]:
    """Transform a single world coordinate to canvas pixel position."""
    canvas_x = world_x * scale_x + offset_x
    canvas_y = world_y * scale_y + offset_y
    return canvas_x, canvas_y


async def apply_calibration_to_assets(
    calibration: DrawingCalibration,
    project_id: str,
    drawing_id: str,
    db: AsyncSession,
) -> int:
    """Apply calibration transform to assets assigned to this drawing.

    Only assets whose drawing_id matches drawing_id are updated.
    Returns count of mapped assets.
    """
    result = await db.execute(
        select(Asset).where(
            Asset.project_id == project_id,
            Asset.drawing_id == drawing_id,
            Asset.coord_x.isnot(None),
            Asset.coord_y.isnot(None),
        )
    )
    assets = result.scalars().all()

    mapped_count = 0
    for asset in assets:
        cx, cy = world_to_canvas(
            asset.coord_x,
            asset.coord_y,
            calibration.scale_x,
            calibration.scale_y,
            calibration.offset_x,
            calibration.offset_y,
        )
        asset.canvas_x = cx
        asset.canvas_y = cy
        mapped_count += 1

    await db.commit()
    return mapped_count


async def apply_pixel_map_to_assets(
    project_id: str,
    drawing_id: str,
    db: AsyncSession,
) -> int:
    """Map raw coord_x/coord_y directly to canvas_x/canvas_y.

    Uses a single bulk SQL UPDATE per case instead of per-row Python loops.
    When a page_mapping is configured, assets are pre-assigned to drawings on
    import, so we only update assets whose drawing_id already matches.
    For projects with no page mapping (single drawing), we fall back to
    updating all assets that have coordinates and assign them to this drawing.
    """
    # Count how many assets are already assigned to this drawing
    count_result = await db.execute(
        select(func.count()).select_from(Asset).where(
            Asset.project_id == project_id,
            Asset.drawing_id == drawing_id,
            Asset.coord_x.isnot(None),
            Asset.coord_y.isnot(None),
        )
    )
    assigned_count = count_result.scalar() or 0

    if assigned_count > 0:
        # Bulk UPDATE: set canvas_x/canvas_y = coord_x/coord_y in one query
        await db.execute(
            update(Asset)
            .where(
                Asset.project_id == project_id,
                Asset.drawing_id == drawing_id,
                Asset.coord_x.isnot(None),
                Asset.coord_y.isnot(None),
            )
            .values(canvas_x=Asset.coord_x, canvas_y=Asset.coord_y)
            .execution_options(synchronize_session=False)
        )
        await db.commit()
        return assigned_count

    # Fallback for single-drawing projects: assign unassigned assets then map.
    fallback_count_result = await db.execute(
        select(func.count()).select_from(Asset).where(
            Asset.project_id == project_id,
            Asset.drawing_id.is_(None),
            Asset.coord_x.isnot(None),
            Asset.coord_y.isnot(None),
        )
    )
    fallback_count = fallback_count_result.scalar() or 0
    if fallback_count == 0:
        return 0

    # Assign drawing_id + map canvas coords in one UPDATE
    await db.execute(
        update(Asset)
        .where(
            Asset.project_id == project_id,
            Asset.drawing_id.is_(None),
            Asset.coord_x.isnot(None),
            Asset.coord_y.isnot(None),
        )
        .values(drawing_id=drawing_id, canvas_x=Asset.coord_x, canvas_y=Asset.coord_y)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    return fallback_count


def get_asset_status(asset: Asset, status_columns: List[str]) -> Tuple[str, str]:
    """Determine overall status and color for an asset based on its status columns.

    Returns (status_label, hex_color)
    """
    if not status_columns:
        return "pending", "#94A3B8"  # Grey if no status columns configured

    data = _safe_asset_data(asset)

    filled = 0
    for col in status_columns:
        val = data.get(col)
        if val is not None and str(val).strip():
            filled += 1

    total = len(status_columns)
    if filled == 0:
        return "pending", "#EF4444"       # Red
    elif filled == total:
        return "complete", "#22C55E"      # Green
    else:
        return "in_progress", "#F59E0B"   # Amber


def build_hierarchy_tree(
    assets: List[Asset],
    hierarchy_columns: List[str],
    status_columns: List[str],
    label_column: Optional[str] = None,
    coord_x_column: Optional[str] = None,
) -> List[dict]:
    """Build the LEFT PANEL hierarchy tree from assets using dynamic columns.

    The hierarchy is built using the user-chosen column order.
    For example if hierarchy_columns = ["Building", "Floor", "Room"],
    the tree is:  Building → Floor → Room → Asset
    """
    if not hierarchy_columns:
        # No hierarchy - flat list of assets
        result = []
        for asset in assets:
            data = _safe_asset_data(asset)
            status, color = get_asset_status(asset, status_columns)
            label_val = data.get(label_column, asset.unique_id) if label_column else asset.unique_id
            result.append({
                "key": f"asset:{asset.id}",
                "label": str(label_val or asset.unique_id),
                "type": "asset",
                "children": [],
                "asset_count": 0,
                "asset_id": asset.id,
                "status": status,
                "color": color,
                "has_coordinates": asset.coord_x is not None,
            })
        return result

    # Build nested structure
    tree = {}

    for asset in assets:
        data = _safe_asset_data(asset)
        status, color = get_asset_status(asset, status_columns)

        # Navigate down the hierarchy levels
        current_level = tree
        for i, col in enumerate(hierarchy_columns):
            val = str(data.get(col, "Unassigned") or "Unassigned")
            if val not in current_level:
                if i < len(hierarchy_columns) - 1:
                    current_level[val] = {}
                else:
                    current_level[val] = []
            current_level = current_level[val]

        # At the deepest level, add the asset
        label_val = data.get(label_column, asset.unique_id) if label_column else asset.unique_id
        if isinstance(current_level, list):
            current_level.append({
                "id": asset.id,
                "label": str(label_val or asset.unique_id),
                "unique_id": asset.unique_id,
                "status": status,
                "color": color,
                "has_coordinates": asset.coord_x is not None,
            })

    # Convert nested dicts to tree nodes
    def _build_nodes(data_dict, depth: int, path: str) -> List[dict]:
        result = []
        col_name = hierarchy_columns[depth] if depth < len(hierarchy_columns) else "item"

        for name, children in sorted(data_dict.items()):
            node_path = f"{path}/{name}" if path else name
            node = {
                "key": f"level_{depth}:{node_path}",
                "label": str(name),
                "type": f"level_{depth}",
                "level_name": col_name,
                "children": [],
                "asset_count": 0,
            }

            if isinstance(children, list):
                # Leaf level - children are assets
                for a in children:
                    node["children"].append({
                        "key": f"asset:{a['id']}",
                        "label": a["label"],
                        "type": "asset",
                        "children": [],
                        "asset_count": 0,
                        "asset_id": a["id"],
                        "status": a["status"],
                        "color": a["color"],
                        "has_coordinates": a["has_coordinates"],
                    })
                node["asset_count"] = len(children)
            elif isinstance(children, dict):
                # Intermediate level
                child_nodes = _build_nodes(children, depth + 1, node_path)
                node["children"] = child_nodes
                node["asset_count"] = sum(c["asset_count"] for c in child_nodes)

            result.append(node)
        return result

    return _build_nodes(tree, 0, "")
