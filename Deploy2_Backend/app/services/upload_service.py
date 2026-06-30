"""Upload business logic: Excel import, PDF drawing upload, export, image serving.

All intermediate files (Excel staging, export output) are written to temp locations
and deleted immediately after use — nothing persists to local disk.
"""

import asyncio
import json
import logging
import os
import tempfile
import uuid
from pathlib import Path

from sqlalchemy import select, delete, insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import settings
from app.database import set_request_lock_timeout, is_lock_timeout_error
from app.models.asset import Asset
from app.models.column_mapping import ColumnMapping
from app.models.project import DrawingSheet, DrawingCalibration, Project, new_uuid
from app.services.excel_parser import preview_excel_file, _parse_excel_to_rows, export_to_excel, get_distinct_column_values
from app.services.pdf_processor import pdf_to_all_pages
from app.services.sharepoint import sharepoint

log = logging.getLogger(__name__)

# User-facing lock timeout message (reused by both Excel import routes)
UPLOAD_LOCKED_MESSAGE = (
    "Upload is temporarily blocked because a previous import on this project "
    "is still finishing or was interrupted mid-write. Please wait ~30 seconds "
    "and try again."
)


# ── Excel preview ──

async def save_and_preview_excel(upload_dir: str, file_content: bytes, filename: str) -> tuple[str, dict]:
    """Save uploaded Excel/CSV file and return (file_id, preview_dict)."""
    ext = Path(filename).suffix.lower()
    file_id = str(uuid.uuid4())
    save_path = Path(upload_dir) / "excel" / f"{file_id}{ext}"
    await asyncio.to_thread(save_path.write_bytes, file_content)
    preview = await preview_excel_file(str(save_path))
    return file_id, preview


async def get_column_values(upload_dir: str, file_id: str, column: str) -> list[str]:
    """Return distinct non-null values for a column from a saved preview file."""
    excel_dir = Path(upload_dir) / "excel"
    matches = list(excel_dir.glob(f"{file_id}.*"))
    if not matches:
        raise FileNotFoundError("Preview file not found. Please upload again.")
    return await get_distinct_column_values(str(matches[0]), column)


# ── Excel confirm import ──

async def confirm_data_import(
    db: AsyncSession,
    project_id: str,
    file_id: str,
    upload_dir: str,
    unique_id_column: str,
    label_column: str,
    coord_x_column: str,
    coord_y_column: str,
    coord_z_column: str,
    hierarchy_list: list,
    status_list: list,
    info_list: list,
    all_cols_list: list,
    page_name_column: str,
    page_map_dict: dict,
) -> dict:
    """Replace column mapping and assets for a project from a saved Excel file.

    Returns a dict with keys: rows_inserted, warnings.
    Raises ValueError on bad input, RuntimeError with UPLOAD_LOCKED_MESSAGE on lock timeout.
    """
    excel_dir = Path(upload_dir) / "excel"
    matching_files = list(excel_dir.glob(f"{file_id}.*"))
    if not matching_files:
        raise FileNotFoundError("Preview file not found. Please upload again.")
    save_path = str(matching_files[0])

    mapping = ColumnMapping(
        id=new_uuid(),
        project_id=project_id,
        unique_id_column=unique_id_column,
        label_column=label_column or None,
        coord_x_column=coord_x_column or None,
        coord_y_column=coord_y_column or None,
        coord_z_column=coord_z_column or None,
        hierarchy_columns=json.dumps(hierarchy_list),
        status_columns=json.dumps(status_list),
        info_columns=json.dumps(info_list),
        all_columns=json.dumps(all_cols_list),
        page_name_column=page_name_column or None,
        page_mapping=json.dumps(page_map_dict),
    )

    log.info("[upload/confirm] project=%s parsing file=%s", project_id, save_path)
    rows_to_insert, warnings = await _parse_excel_to_rows(
        file_path=save_path,
        project_id=project_id,
        mapping=mapping,
    )
    log.info("[upload/confirm] project=%s parsed rows=%d warnings=%d", project_id, len(rows_to_insert), len(warnings))

    await set_request_lock_timeout(db)

    old_mapping = (await db.execute(
        select(ColumnMapping).where(ColumnMapping.project_id == project_id)
    )).scalar_one_or_none()
    if old_mapping:
        await db.delete(old_mapping)

    log.info("[upload/confirm] project=%s deleting existing assets", project_id)
    await db.execute(delete(Asset).where(Asset.project_id == project_id))
    db.add(mapping)

    CHUNK_SIZE = 2000
    log.info("[upload/confirm] project=%s inserting %d rows in chunks of %d", project_id, len(rows_to_insert), CHUNK_SIZE)
    for i in range(0, len(rows_to_insert), CHUNK_SIZE):
        await db.execute(insert(Asset), rows_to_insert[i: i + CHUNK_SIZE])

    await db.commit()
    log.info("[upload/confirm] project=%s commit OK rows=%d", project_id, len(rows_to_insert))

    # Delete the staging file — it has been fully imported, no longer needed.
    try:
        Path(save_path).unlink(missing_ok=True)
        log.info("[upload/confirm] project=%s deleted staging file %s", project_id, save_path)
    except Exception:
        pass

    rows_in_file = len(rows_to_insert) + len(warnings)
    return {
        "rows_inserted": len(rows_to_insert),
        "rows_in_file": rows_in_file,
        "warnings": warnings,
    }


async def import_excel_auto(
    db: AsyncSession,
    project_id: str,
    file_content: bytes,
    filename: str,
    upload_dir: str,
) -> dict:
    """Legacy auto-detect import: save, preview, build default mapping, import.

    Returns dict with keys: file_id, rows_inserted, warnings.
    """
    ext = Path(filename).suffix.lower()
    file_id = str(uuid.uuid4())
    save_path = Path(upload_dir) / "excel" / f"{file_id}{ext}"
    await asyncio.to_thread(save_path.write_bytes, file_content)

    preview = await preview_excel_file(str(save_path))
    columns = preview["columns"]

    unique_id_col = columns[0] if columns else "id"
    coord_x = coord_y = coord_z = None
    for c in columns:
        cl = c.lower().strip()
        if cl in ("x", "x_cleaned", "longitude", "lon", "coord_x", "pixel_x"):
            coord_x = c
        elif cl in ("y", "y_cleaned", "latitude", "lat", "coord_y", "pixel_y"):
            coord_y = c
        elif cl in ("z", "z_cleaned", "altitude", "elevation", "coord_z"):
            coord_z = c

    mapping = ColumnMapping(
        id=new_uuid(),
        project_id=project_id,
        unique_id_column=unique_id_col,
        coord_x_column=coord_x,
        coord_y_column=coord_y,
        coord_z_column=coord_z,
        hierarchy_columns=json.dumps([]),
        status_columns=json.dumps([]),
        info_columns=json.dumps(columns),
        all_columns=json.dumps(columns),
    )

    log.info("[upload/excel] project=%s parsing file=%s", project_id, save_path)
    rows_to_insert, warnings = await _parse_excel_to_rows(
        file_path=str(save_path),
        project_id=project_id,
        mapping=mapping,
    )
    log.info("[upload/excel] project=%s parsed rows=%d warnings=%d", project_id, len(rows_to_insert), len(warnings))

    await set_request_lock_timeout(db)
    old = (await db.execute(select(ColumnMapping).where(ColumnMapping.project_id == project_id))).scalar_one_or_none()
    if old:
        await db.delete(old)

    log.info("[upload/excel] project=%s deleting existing assets", project_id)
    await db.execute(delete(Asset).where(Asset.project_id == project_id))
    db.add(mapping)

    CHUNK_SIZE = 2000
    for i in range(0, len(rows_to_insert), CHUNK_SIZE):
        await db.execute(insert(Asset), rows_to_insert[i: i + CHUNK_SIZE])

    await db.commit()
    log.info("[upload/excel] project=%s commit OK rows=%d", project_id, len(rows_to_insert))

    # Delete the staging file — fully imported, no longer needed.
    try:
        save_path.unlink(missing_ok=True)
        log.info("[upload/excel] project=%s deleted staging file", project_id)
    except Exception:
        pass

    rows_in_file = len(rows_to_insert) + len(warnings)
    return {
        "file_id": file_id,
        "rows_inserted": len(rows_to_insert),
        "rows_in_file": rows_in_file,
        "warnings": warnings,
    }


# ── Chunked Excel import (prepare → chunk loop → done) ──

async def prepare_chunked_import(
    db: AsyncSession,
    project_id: str,
    file_id: str,
    upload_dir: str,
    unique_id_column: str,
    label_column: str,
    coord_x_column: str,
    coord_y_column: str,
    coord_z_column: str,
    hierarchy_list: list,
    status_list: list,
    info_list: list,
    all_cols_list: list,
    page_name_column: str,
    page_map_dict: dict,
) -> dict:
    """Phase 1 of chunked import.

    Parses the uploaded file, writes all parsed rows to a temporary job file,
    clears old mapping + assets, inserts the new column mapping, and returns
    the job_id and total row count so the frontend can drive the insert loop.

    Returns: { job_id, total_rows, rows_in_file, warnings }
    """
    excel_dir = Path(upload_dir) / "excel"
    matching = list(excel_dir.glob(f"{file_id}.*"))
    if not matching:
        raise FileNotFoundError("Preview file not found. Please upload again.")
    save_path = str(matching[0])

    mapping = ColumnMapping(
        id=new_uuid(),
        project_id=project_id,
        unique_id_column=unique_id_column,
        label_column=label_column or None,
        coord_x_column=coord_x_column or None,
        coord_y_column=coord_y_column or None,
        coord_z_column=coord_z_column or None,
        hierarchy_columns=json.dumps(hierarchy_list),
        status_columns=json.dumps(status_list),
        info_columns=json.dumps(info_list),
        all_columns=json.dumps(all_cols_list),
        page_name_column=page_name_column or None,
        page_mapping=json.dumps(page_map_dict),
    )

    log.info("[chunk/prepare] project=%s parsing file=%s", project_id, save_path)
    rows, warnings = await _parse_excel_to_rows(
        file_path=save_path,
        project_id=project_id,
        mapping=mapping,
    )
    total_rows = len(rows)
    rows_in_file = total_rows + len(warnings)
    log.info("[chunk/prepare] project=%s parsed total=%d warnings=%d", project_id, total_rows, len(warnings))

    # Store parsed rows as a job file for the chunk loop
    job_id = str(uuid.uuid4())
    job_path = excel_dir / f"{job_id}_job.json"
    await asyncio.to_thread(
        lambda: job_path.write_text(json.dumps(rows, default=str), encoding="utf-8")
    )

    # Clear old data and insert new mapping — all in one transaction
    await set_request_lock_timeout(db)

    old_mapping = (await db.execute(
        select(ColumnMapping).where(ColumnMapping.project_id == project_id)
    )).scalar_one_or_none()
    if old_mapping:
        await db.delete(old_mapping)

    await db.execute(delete(Asset).where(Asset.project_id == project_id))
    db.add(mapping)
    await db.commit()
    log.info("[chunk/prepare] project=%s old data cleared, mapping saved, job_id=%s", project_id, job_id)

    # Delete the staging Excel file — rows are now in the job file
    try:
        Path(save_path).unlink(missing_ok=True)
    except Exception:
        pass

    return {
        "job_id": job_id,
        "total_rows": total_rows,
        "rows_in_file": rows_in_file,
        "warnings": warnings,
    }


async def insert_chunk_import(
    db: AsyncSession,
    project_id: str,
    job_id: str,
    offset: int,
    limit: int,
    upload_dir: str,
) -> dict:
    """Phase 2 of chunked import — insert rows[offset : offset+limit].

    Auto-deletes the job file when the last chunk is consumed.
    Returns: { inserted, offset, total_rows, is_last }
    """
    job_path = Path(upload_dir) / "excel" / f"{job_id}_job.json"
    if not job_path.exists():
        raise FileNotFoundError("Import job not found or already completed. Please start over.")

    rows: list = json.loads(await asyncio.to_thread(
        lambda: job_path.read_text(encoding="utf-8")
    ))
    total_rows = len(rows)
    chunk = rows[offset: offset + limit]

    if chunk:
        await db.execute(insert(Asset), chunk)
        await db.commit()

    next_offset = offset + len(chunk)
    is_last = next_offset >= total_rows

    if is_last:
        try:
            job_path.unlink(missing_ok=True)
            log.info("[chunk/insert] project=%s job=%s complete, job file deleted", project_id, job_id)
        except Exception:
            pass

    log.info(
        "[chunk/insert] project=%s job=%s offset=%d inserted=%d total=%d is_last=%s",
        project_id, job_id, offset, len(chunk), total_rows, is_last,
    )
    return {
        "inserted": len(chunk),
        "offset": next_offset,
        "total_rows": total_rows,
        "is_last": is_last,
    }


# ── Drawing upload ──

async def upload_drawing_pages(
    db: AsyncSession,
    project_id: str,
    upload_files: list,  # list of (bytes, filename) tuples
    floor_name: str | None,
) -> list[DrawingSheet]:
    """Process PDF(s) → PNG pages → SharePoint → DB rows.

    The DB connection is NOT held during PDF rendering or SharePoint I/O —
    it is only re-acquired for the final bulk INSERT at the end.
    All per-page SharePoint uploads run in parallel via asyncio.gather.

    Returns list of persisted DrawingSheet objects.
    """
    drawings: list[DrawingSheet] = []

    for pdf_bytes, filename in upload_files:
        ext = Path(filename).suffix.lower()
        if ext != ".pdf":
            raise ValueError(f"Only PDF files are supported, got: {filename}")

        file_id = str(uuid.uuid4())
        fname = Path(filename).stem
        log.info("[upload/drawing] project=%s file=%s rendering PDF", project_id, filename)

        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_pdf = Path(tmp_dir) / f"{file_id}.pdf"
            await asyncio.to_thread(tmp_pdf.write_bytes, pdf_bytes)

            pages = await pdf_to_all_pages(pdf_path=str(tmp_pdf), output_dir=tmp_dir, dpi=300)
            log.info("[upload/drawing] project=%s file=%s rendered %d page(s)", project_id, filename, len(pages))

            # ── Upload original PDF + all rendered pages to SharePoint in parallel ──
            async def _upload_page(page_index: int, img_path: str, width_px: float, height_px: float) -> DrawingSheet:
                page_id = file_id if page_index == 0 else new_uuid()
                page_num = page_index + 1
                original_name = (
                    f"{fname} — Page {page_num}" if len(pages) > 1 else (filename or "drawing.pdf")
                )
                img_data = await asyncio.to_thread(Path(img_path).read_bytes)
                img_filename = Path(img_path).name
                png_remote = f"{settings.SP_DRIVE_FOLDER}/drawings/{project_id}/{img_filename}"
                await sharepoint.upload_bytes(img_data, png_remote)
                log.info("[upload/drawing] project=%s uploaded page %d/%d", project_id, page_num, len(pages))
                return DrawingSheet(
                    id=page_id,
                    project_id=project_id,
                    filename=img_filename,
                    original_filename=original_name,
                    width_px=width_px,
                    height_px=height_px,
                    page_number=page_num,
                    floor_name=floor_name or None,
                    sharepoint_path=png_remote,
                )

            pdf_remote = f"{settings.SP_DRIVE_FOLDER}/drawings/{project_id}/originals/{file_id}.pdf"
            results = await asyncio.gather(
                sharepoint.upload_bytes(pdf_bytes, pdf_remote),
                *[_upload_page(i, img_path, w, h) for i, (img_path, w, h) in enumerate(pages)],
            )
            # results[0] is the pdf upload return value (remote path), rest are DrawingSheet objects
            drawings.extend(results[1:])

    # ── Single DB round-trip at the very end — connection re-acquired here ──
    log.info("[upload/drawing] project=%s persisting %d drawing rows", project_id, len(drawings))
    db.add_all(drawings)
    await db.commit()
    # Bulk refresh in one query instead of N individual db.refresh() calls
    drawing_ids = [d.id for d in drawings]
    refreshed = list((await db.execute(
        select(DrawingSheet).where(DrawingSheet.id.in_(drawing_ids))
    )).scalars().all())
    log.info("[upload/drawing] project=%s commit OK, %d rows saved", project_id, len(refreshed))
    return refreshed


# ── Drawing image serving ──

async def get_drawing(db: AsyncSession, drawing_id: str) -> DrawingSheet:
    """Fetch drawing row only (no external I/O)."""
    drawing = (await db.execute(
        select(DrawingSheet).where(DrawingSheet.id == drawing_id)
    )).scalar_one_or_none()
    if not drawing:
        raise FileNotFoundError("Drawing not found")
    return drawing


async def get_drawing_image_bytes_checked(drawing: DrawingSheet) -> bytes:
    """Download PNG bytes for an already-authorized drawing row."""
    if not drawing.sharepoint_path:
        raise FileNotFoundError("Drawing image not found")
    return await sharepoint.download_bytes(drawing.sharepoint_path)


async def get_drawing_image_bytes(db: AsyncSession, drawing_id: str) -> tuple[DrawingSheet, bytes]:
    """Return (drawing, png_bytes). Raises FileNotFoundError/ValueError on missing data."""
    drawing = await get_drawing(db, drawing_id)
    data = await get_drawing_image_bytes_checked(drawing)
    return drawing, data


# ── Export ──

async def export_project_excel(db: AsyncSession, project_id: str) -> str:
    """Export project assets to Excel; return a temporary file path.

    The caller MUST delete the file after sending it to the client.
    Raises FileNotFoundError if project has no assets or no mapping.
    """
    assets = list((await db.execute(
        select(Asset).where(Asset.project_id == project_id).order_by(Asset.row_number)
    )).scalars().all())
    if not assets:
        raise FileNotFoundError("No assets found for this project")

    mapping = (await db.execute(
        select(ColumnMapping).where(ColumnMapping.project_id == project_id)
    )).scalar_one_or_none()
    if not mapping:
        raise FileNotFoundError("No column mapping found for project")

    # Write to OS temp dir — never touches the uploads folder.
    # delete=False so the file survives until the caller explicitly removes it.
    tmp = tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False)
    tmp.close()
    await export_to_excel(assets, mapping, tmp.name)
    return tmp.name


# ── List drawings ──

async def list_project_drawings(db: AsyncSession, project_id: str) -> list[DrawingSheet]:
    """Return drawings with calibration eagerly loaded."""
    return list((await db.execute(
        select(DrawingSheet)
        .options(selectinload(DrawingSheet.calibration))
        .where(DrawingSheet.project_id == project_id)
        .order_by(DrawingSheet.created_at.desc())
    )).scalars().all())
