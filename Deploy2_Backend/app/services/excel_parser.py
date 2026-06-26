"""Excel parser service - reads uploaded Excel/CSV files and creates Asset records.

Supports any column structure. The user's ColumnMapping configuration
determines how columns map to coordinates, hierarchy, status, etc.
"""

import asyncio
import json
import pandas as pd
from pathlib import Path
from typing import List, Tuple, Dict, Any, Optional
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import insert

from app.models.asset import Asset
from app.models.column_mapping import ColumnMapping
from app.models.project import new_uuid


def _clean_value(val) -> Any:
    """Clean a cell value, handling NaN/None."""
    if val is None:
        return None
    if isinstance(val, float) and pd.isna(val):
        return None
    s = str(val).strip()
    if s.lower() in ("nan", "none", "nat", ""):
        return None
    # Try to preserve numeric types
    try:
        if isinstance(val, (int, float)):
            return val
        f = float(s)
        if f == int(f):
            return int(f)
        return f
    except (ValueError, TypeError):
        return s


def _clean_float(val) -> Optional[float]:
    """Convert a value to float, returning None for empty/NaN."""
    if val is None:
        return None
    try:
        f = float(val)
        if pd.isna(f):
            return None
        return f
    except (ValueError, TypeError):
        return None


def _detect_pixel_columns(df: pd.DataFrame) -> Dict[str, Any]:
    """Detect which columns contain pixel-format coordinates by analyzing values.

    A column is a pixel-coordinate candidate when:
    - All non-null values are numeric
    - All values are non-negative
    - Values fall within 0–20 000 (plausible canvas/PDF pixel range)
    - The value spread is ≥ 10 (not a constant or near-constant column)

    The two candidates with the widest spread are returned as X and Y suggestions.
    Columns whose names already match the known-name patterns are given priority.
    """
    X_PATTERN = r'(?i)^(coord_?x|x_cleaned|^x$|longitude|lon|pixel_?x|easting|.*_?x$|^x_.*)$'
    Y_PATTERN = r'(?i)^(coord_?y|y_cleaned|^y$|latitude|lat|pixel_?y|northing|.*_?y$|^y_.*)$'

    import re
    candidates = []  # (col_name, spread, name_priority)

    for col in df.columns:
        series = pd.to_numeric(df[col], errors='coerce')
        non_null = series.dropna()
        if len(non_null) < max(1, len(df) * 0.5):  # require at least 50% non-null
            continue
        col_min = float(non_null.min())
        col_max = float(non_null.max())
        if col_min < 0 or col_max > 20_000:
            continue
        spread = col_max - col_min
        if spread < 10:
            continue
        is_x_name = bool(re.match(X_PATTERN, col.strip()))
        is_y_name = bool(re.match(Y_PATTERN, col.strip()))
        candidates.append({
            "col": col,
            "spread": spread,
            "is_x_name": is_x_name,
            "is_y_name": is_y_name,
        })

    if not candidates:
        return {"suggested_x_column": None, "suggested_y_column": None, "pixel_format_detected": False}

    # Prefer name-matched columns; fall back to widest spread
    x_cands = [c for c in candidates if c["is_x_name"]] or sorted(candidates, key=lambda c: c["spread"], reverse=True)
    y_cands = [c for c in candidates if c["is_y_name"]] or sorted(candidates, key=lambda c: c["spread"], reverse=True)

    suggested_x = x_cands[0]["col"] if x_cands else None

    # Y must be a different column from X
    y_filtered = [c for c in y_cands if c["col"] != suggested_x]
    suggested_y = y_filtered[0]["col"] if y_filtered else None

    pixel_detected = suggested_x is not None and suggested_y is not None
    return {
        "suggested_x_column": suggested_x,
        "suggested_y_column": suggested_y,
        "pixel_format_detected": pixel_detected,
    }


async def get_distinct_column_values(file_path: str, column_name: str) -> List[str]:
    """Return ordered distinct non-null string values from one column of an Excel/CSV file."""
    def _sync() -> List[str]:
        path = Path(file_path)
        if path.suffix.lower() in (".xlsx", ".xls"):
            df = pd.read_excel(file_path, engine="openpyxl")
        elif path.suffix.lower() == ".csv":
            df = pd.read_csv(file_path)
        else:
            raise ValueError(f"Unsupported file format: {path.suffix}")
        df.columns = df.columns.str.strip()
        if column_name not in df.columns:
            raise ValueError(f"Column '{column_name}' not found in file")
        series = df[column_name].dropna()
        seen: dict = {}
        for v in series:
            cleaned = _clean_value(v)
            if cleaned is not None:
                key = str(cleaned)
                if key not in seen:
                    seen[key] = key
        return list(seen.keys())

    return await asyncio.to_thread(_sync)


async def preview_excel_file(file_path: str) -> Dict[str, Any]:
    """Read an Excel/CSV file and return column names, sample rows, and pixel-coord suggestions.

    Returns:
        Dict with keys: columns, sample_rows, row_count,
                        suggested_x_column, suggested_y_column, pixel_format_detected
    """
    def _sync() -> Dict[str, Any]:
        path = Path(file_path)
        if path.suffix.lower() in (".xlsx", ".xls"):
            df = pd.read_excel(file_path, engine="openpyxl")
        elif path.suffix.lower() == ".csv":
            df = pd.read_csv(file_path)
        else:
            raise ValueError(f"Unsupported file format: {path.suffix}")
        df.columns = df.columns.str.strip()
        columns = list(df.columns)
        row_count = len(df)
        sample_df = df.head(5)
        sample_rows = []
        for _, row in sample_df.iterrows():
            row_data = {}
            for col in columns:
                val = _clean_value(row.get(col))
                row_data[col] = val
            sample_rows.append(row_data)
        detection = _detect_pixel_columns(df)
        return {
            "columns": columns,
            "sample_rows": sample_rows,
            "row_count": row_count,
            **detection,
        }

    return await asyncio.to_thread(_sync)


async def _parse_excel_to_rows(
    file_path: str,
    project_id: str,
    mapping: ColumnMapping,
) -> Tuple[List[dict], List[str]]:
    """Pure-pandas parse step that holds ZERO database connections.

    Runs in a thread-pool so the event loop is never blocked.  Returns
    bulk-insert-ready row dicts and a list of warning strings.  The caller
    is responsible for the DB write inside its own transaction.
    """
    def _parse() -> Tuple[List[dict], List[str]]:
        path = Path(file_path)
        # dtype=str prevents pandas from auto-converting "001" → 1,
        # which would silently strip leading zeros from ID columns.
        if path.suffix.lower() in (".xlsx", ".xls"):
            df = pd.read_excel(file_path, engine="openpyxl", dtype=str)
        elif path.suffix.lower() == ".csv":
            df = pd.read_csv(file_path, dtype=str)
        else:
            raise ValueError(f"Unsupported file format: {path.suffix}")

        df.columns = df.columns.str.strip()

        if mapping.unique_id_column not in df.columns:
            raise ValueError(
                f"Unique ID column '{mapping.unique_id_column}' not found in file"
            )

        page_col = mapping.page_name_column or None
        raw_page_map: Dict[str, str] = {}
        if page_col and mapping.page_mapping:
            try:
                raw_page_map = json.loads(mapping.page_mapping) or {}
            except (json.JSONDecodeError, TypeError):
                raw_page_map = {}

        rows: List[dict] = []
        warnings: List[str] = []
        seen_ids: Dict[str, int] = {}  # unique_id → first row_num

        for idx, row in df.iterrows():
            row_num = int(idx) + 2  # 1-based; +1 for header

            uid_raw = row.get(mapping.unique_id_column)
            if uid_raw is None or str(uid_raw).strip().lower() in ("", "nan", "none", "nat"):
                warnings.append(
                    f"Row {row_num}: skipped (no value in '{mapping.unique_id_column}')"
                )
                continue
            unique_id = str(uid_raw).strip()

            if unique_id in seen_ids:
                warnings.append(
                    f"Row {row_num}: skipped — duplicate ID '{unique_id}' "
                    f"(first seen at row {seen_ids[unique_id]})"
                )
                continue
            seen_ids[unique_id] = row_num

            coord_x = (
                _clean_float(row.get(mapping.coord_x_column))
                if mapping.coord_x_column else None
            )
            coord_y = (
                _clean_float(row.get(mapping.coord_y_column))
                if mapping.coord_y_column else None
            )
            coord_z = (
                _clean_float(row.get(mapping.coord_z_column))
                if mapping.coord_z_column else None
            )

            drawing_id: Optional[str] = None
            if page_col and raw_page_map and page_col in df.columns:
                cell_val = _clean_value(row.get(page_col))
                if cell_val is not None:
                    drawing_id = raw_page_map.get(str(cell_val))

            data = {}
            for col in df.columns:
                val = _clean_value(row.get(col))
                if val is not None:
                    data[col] = val

            rows.append({
                "id": new_uuid(),
                "project_id": project_id,
                "unique_id": unique_id,
                "coord_x": coord_x,
                "coord_y": coord_y,
                "coord_z": coord_z,
                "canvas_x": None,
                "canvas_y": None,
                "data": json.dumps(data),
                "drawing_id": drawing_id,
                "row_number": row_num,
            })

        return rows, warnings

    return await asyncio.to_thread(_parse)


async def parse_excel_file(
    file_path: str,
    project_id: str,
    mapping: ColumnMapping,
    db: AsyncSession,
) -> Tuple[List[Asset], List[str]]:
    """Parse an Excel/CSV and bulk-insert Asset rows.

    Delegates all pandas work to _parse_excel_to_rows() so the DB connection
    is NOT held during the slow file-reading phase.
    """
    rows_to_insert, warnings = await _parse_excel_to_rows(
        file_path, project_id, mapping
    )

    # Bulk insert in chunks — caller owns the transaction boundary
    CHUNK_SIZE = 2000
    for i in range(0, len(rows_to_insert), CHUNK_SIZE):
        await db.execute(insert(Asset), rows_to_insert[i : i + CHUNK_SIZE])

    # Return lightweight Asset stubs so callers can count them
    assets = [Asset(id=r["id"], project_id=project_id, unique_id=r["unique_id"]) for r in rows_to_insert]
    return assets, warnings


async def export_to_excel(
    assets: List[Asset],
    mapping: ColumnMapping,
    output_path: str,
) -> str:
    """Export assets back to Excel with updated data values.

    Reconstructs the original columns from the JSON data. Any custom status
    columns that were added after the upload (not in all_columns) are appended
    at the end so they are visible in the exported file.
    """
    def _sync() -> str:
        all_cols = json.loads(mapping.all_columns) if mapping.all_columns else []
        status_cols = json.loads(mapping.status_columns) if mapping.status_columns else []
        all_columns_set = set(all_cols)
        extra_status_cols = [c for c in status_cols if c not in all_columns_set]
        export_columns = all_cols + extra_status_cols

        rows = []
        for a in assets:
            data = json.loads(a.data) if isinstance(a.data, str) else a.data
            row = {}
            for col in export_columns:
                row[col] = data.get(col, "")
            rows.append(row)

        df = pd.DataFrame(rows, columns=export_columns if export_columns else None)
        df.to_excel(output_path, index=False, engine="openpyxl")
        return output_path

    return await asyncio.to_thread(_sync)
