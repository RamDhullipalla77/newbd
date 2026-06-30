"""File upload API routes: Excel/CSV preview, confirmation, PDF upload, export."""

import asyncio
import json
import logging
import os
from pathlib import Path
from typing import List

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from fastapi.responses import FileResponse, Response
from starlette.background import BackgroundTask
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.api.auth import get_current_user, get_current_user_query
from app.config import settings
from app.database import get_db, is_lock_timeout_error
from app.models.project import Project
from app.models.user import User
from app.permissions import require_project_member
from app.schemas.schemas import (
    UploadResponse,
    DrawingResponse,
    PreviewResponse,
    ColumnValuesResponse,
)
from app.services import upload_service

router = APIRouter(prefix="/upload", tags=["Upload"])
log = logging.getLogger(__name__)


@router.post("/preview/{project_id}", response_model=PreviewResponse)
async def preview_excel(
    project_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Project).where(Project.id == project_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Project not found")
    await require_project_member(db=db, project_id=project_id, user=current_user)

    allowed = {".xlsx", ".xls", ".csv"}
    ext = Path(file.filename).suffix.lower()
    if ext not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {ext}. Allowed: {', '.join(allowed)}")

    content = await asyncio.to_thread(file.file.read)
    try:
        file_id, preview = await upload_service.save_and_preview_excel(settings.UPLOAD_DIR, content, file.filename)
        return PreviewResponse(
            file_id=file_id,
            columns=preview["columns"],
            sample_rows=preview["sample_rows"],
            row_count=preview["row_count"],
            suggested_x_column=preview.get("suggested_x_column"),
            suggested_y_column=preview.get("suggested_y_column"),
            pixel_format_detected=preview.get("pixel_format_detected", False),
        )
    except ValueError as e:
        # ValueError is used for user-correctable validation errors (safe to surface).
        raise HTTPException(status_code=400, detail=str(e))
    except Exception:
        # Avoid leaking internal exception details to clients; log server-side instead.
        log.exception("Excel preview processing error project_id=%s filename=%s", project_id, file.filename)
        raise HTTPException(status_code=500, detail="Processing error. Please try again or contact support.")


@router.post("/confirm/{project_id}", response_model=UploadResponse)
async def confirm_upload(
    project_id: str,
    file_id: str = Form(...),
    unique_id_column: str = Form(...),
    label_column: str = Form(default=""),
    coord_x_column: str = Form(default=""),
    coord_y_column: str = Form(default=""),
    coord_z_column: str = Form(default=""),
    hierarchy_columns: str = Form(default="[]"),
    status_columns: str = Form(default="[]"),
    info_columns: str = Form(default="[]"),
    all_columns: str = Form(default="[]"),
    page_name_column: str = Form(default=""),
    page_mapping: str = Form(default="{}"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Project).where(Project.id == project_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Project not found")
    await require_project_member(db=db, project_id=project_id, user=current_user)
    await db.commit()

    try:
        hierarchy_list = json.loads(hierarchy_columns)
        status_list = json.loads(status_columns)
        info_list = json.loads(info_columns)
        all_cols_list = json.loads(all_columns)
        page_map_dict = json.loads(page_mapping) if page_mapping else {}
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid JSON in column configuration")

    try:
        result = await upload_service.confirm_data_import(
            db=db,
            project_id=project_id,
            file_id=file_id,
            upload_dir=settings.UPLOAD_DIR,
            unique_id_column=unique_id_column,
            label_column=label_column,
            coord_x_column=coord_x_column,
            coord_y_column=coord_y_column,
            coord_z_column=coord_z_column,
            hierarchy_list=hierarchy_list,
            status_list=status_list,
            info_list=info_list,
            all_cols_list=all_cols_list,
            page_name_column=page_name_column,
            page_map_dict=page_map_dict,
        )
        rows_in_file = result.get("rows_in_file", result["rows_inserted"])
        rows_skipped = rows_in_file - result["rows_inserted"]
        return UploadResponse(
            message=f"Successfully imported {result['rows_inserted']} of {rows_in_file} records",
            project_id=project_id,
            file_id=file_id,
            assets_count=result["rows_inserted"],
            rows_in_file=rows_in_file,
            rows_inserted=result["rows_inserted"],
            rows_skipped=rows_skipped,
            warnings=result["warnings"],
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        await db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        await db.rollback()
        if is_lock_timeout_error(e):
            raise HTTPException(status_code=503, detail=upload_service.UPLOAD_LOCKED_MESSAGE)
        log.exception("Confirm import processing error project_id=%s file_id=%s", project_id, file_id)
        raise HTTPException(status_code=500, detail="Processing error. Please try again or contact support.")


@router.post("/confirm-prepare/{project_id}")
async def confirm_prepare(
    project_id: str,
    file_id: str = Form(...),
    unique_id_column: str = Form(...),
    label_column: str = Form(default=""),
    coord_x_column: str = Form(default=""),
    coord_y_column: str = Form(default=""),
    coord_z_column: str = Form(default=""),
    hierarchy_columns: str = Form(default="[]"),
    status_columns: str = Form(default="[]"),
    info_columns: str = Form(default="[]"),
    all_columns: str = Form(default="[]"),
    page_name_column: str = Form(default=""),
    page_mapping: str = Form(default="{}"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Phase 1 of chunked import.

    Parses the file, stores rows in a server-side job file, clears old data,
    inserts the new column mapping. Returns job_id + total_rows so the
    frontend can drive the insert loop via /confirm-chunk.
    """
    result = await db.execute(select(Project).where(Project.id == project_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Project not found")
    await require_project_member(db=db, project_id=project_id, user=current_user)
    await db.commit()

    try:
        hierarchy_list = json.loads(hierarchy_columns)
        status_list = json.loads(status_columns)
        info_list = json.loads(info_columns)
        all_cols_list = json.loads(all_columns)
        page_map_dict = json.loads(page_mapping) if page_mapping else {}
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid JSON in column configuration")

    try:
        result = await upload_service.prepare_chunked_import(
            db=db,
            project_id=project_id,
            file_id=file_id,
            upload_dir=settings.UPLOAD_DIR,
            unique_id_column=unique_id_column,
            label_column=label_column,
            coord_x_column=coord_x_column,
            coord_y_column=coord_y_column,
            coord_z_column=coord_z_column,
            hierarchy_list=hierarchy_list,
            status_list=status_list,
            info_list=info_list,
            all_cols_list=all_cols_list,
            page_name_column=page_name_column,
            page_map_dict=page_map_dict,
        )
        return result
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        await db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        await db.rollback()
        if is_lock_timeout_error(e):
            raise HTTPException(status_code=503, detail=upload_service.UPLOAD_LOCKED_MESSAGE)
        log.exception("Confirm-prepare processing error project_id=%s file_id=%s", project_id, file_id)
        raise HTTPException(status_code=500, detail="Processing error. Please try again or contact support.")


@router.post("/confirm-chunk/{project_id}")
async def confirm_chunk(
    project_id: str,
    job_id: str,
    offset: int,
    limit: int = 200,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Phase 2 of chunked import — insert rows[offset : offset+limit].

    Call repeatedly until is_last=true. Auto-deletes the job file on last chunk.
    """
    result = await db.execute(select(Project).where(Project.id == project_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Project not found")
    await require_project_member(db=db, project_id=project_id, user=current_user)

    try:
        result = await upload_service.insert_chunk_import(
            db=db,
            project_id=project_id,
            job_id=job_id,
            offset=offset,
            limit=limit,
            upload_dir=settings.UPLOAD_DIR,
        )
        return result
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        await db.rollback()
        log.exception(
            "Confirm-chunk insert error project_id=%s job_id=%s offset=%s limit=%s",
            project_id,
            job_id,
            offset,
            limit,
        )
        raise HTTPException(status_code=500, detail="Upload insert error. Please try again.")


@router.post("/excel/{project_id}", response_model=UploadResponse)
async def upload_excel(
    project_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Legacy endpoint: Upload Excel directly without column mapping wizard."""
    result = await db.execute(select(Project).where(Project.id == project_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Project not found")
    await require_project_member(db=db, project_id=project_id, user=current_user)

    allowed = {".xlsx", ".xls", ".csv"}
    ext = Path(file.filename).suffix.lower()
    if ext not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {ext}. Allowed: {', '.join(allowed)}")

    await db.commit()
    content = await asyncio.to_thread(file.file.read)

    try:
        result = await upload_service.import_excel_auto(db, project_id, content, file.filename, settings.UPLOAD_DIR)
        rows_in_file = result.get("rows_in_file", result["rows_inserted"])
        rows_skipped = rows_in_file - result["rows_inserted"]
        return UploadResponse(
            message=f"Successfully imported {result['rows_inserted']} of {rows_in_file} assets from {file.filename}",
            project_id=project_id,
            file_id=result["file_id"],
            assets_count=result["rows_inserted"],
            rows_in_file=rows_in_file,
            rows_inserted=result["rows_inserted"],
            rows_skipped=rows_skipped,
            warnings=result["warnings"],
        )
    except ValueError as e:
        await db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        await db.rollback()
        if is_lock_timeout_error(e):
            raise HTTPException(status_code=503, detail=upload_service.UPLOAD_LOCKED_MESSAGE)
        log.exception("Excel auto-import processing error project_id=%s filename=%s", project_id, file.filename)
        raise HTTPException(status_code=500, detail="Processing error. Please try again or contact support.")


@router.get("/column-values/{project_id}", response_model=ColumnValuesResponse)
async def get_column_values(
    project_id: str,
    file_id: str,
    column: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Project).where(Project.id == project_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Project not found")
    await require_project_member(db=db, project_id=project_id, user=current_user)

    try:
        values = await upload_service.get_column_values(settings.UPLOAD_DIR, file_id, column)
        return ColumnValuesResponse(values=values)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        log.exception("Column values read error project_id=%s file_id=%s column=%s", project_id, file_id, column)
        raise HTTPException(status_code=500, detail="Could not read column values. Please try again.")


@router.post("/drawing/{project_id}", response_model=List[DrawingResponse])
async def upload_drawing(
    project_id: str,
    file: UploadFile | None = File(default=None),
    files: List[UploadFile] | None = File(default=None),
    floor_name: str = Form(default=""),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Project).where(Project.id == project_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Project not found")
    await require_project_member(db=db, project_id=project_id, user=current_user)

    in_files: List[UploadFile] = []
    if files:
        in_files.extend([f for f in files if f is not None])
    if file is not None:
        in_files.append(file)
    if not in_files:
        raise HTTPException(status_code=400, detail="No PDF files provided")

    # Release the DB connection back to the pool BEFORE the long-running
    # PDF render + SharePoint upload work.  Without this, each in-flight
    # drawing upload holds a pool connection for minutes, exhausting the
    # pool and making every other request (including auth) time out.
    await db.commit()
    await db.close()

    try:
        upload_pairs = [(await asyncio.to_thread(up.file.read), up.filename) for up in in_files]
        drawings = await upload_service.upload_drawing_pages(db, project_id, upload_pairs, floor_name or None)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        log.exception("PDF drawing upload processing error project_id=%s", project_id)
        raise HTTPException(status_code=500, detail="PDF processing error. Please try again.")

    return [
        DrawingResponse(
            id=d.id,
            project_id=d.project_id,
            filename=d.filename,
            original_filename=d.original_filename,
            page_number=d.page_number,
            width_px=d.width_px,
            height_px=d.height_px,
            floor_name=d.floor_name,
            created_at=d.created_at,
            is_calibrated=False,
        )
        for d in drawings
    ]


@router.get("/drawing-image/{drawing_id}")
async def get_drawing_image(
    drawing_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_query),
):
    # Permission check MUST happen before any expensive I/O (e.g. SharePoint download).
    try:
        drawing = await upload_service.get_drawing(db, drawing_id)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))

    await require_project_member(db=db, project_id=drawing.project_id, user=current_user)

    try:
        data = await upload_service.get_drawing_image_bytes_checked(drawing)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception:
        raise HTTPException(status_code=404, detail="Drawing image could not be retrieved")

    return Response(
        content=data,
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=3600",
            "Access-Control-Allow-Origin": "*",
        },
    )


@router.get("/export/{project_id}")
async def export_excel_endpoint(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_query),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    try:
        export_path = await upload_service.export_project_excel(db, project_id)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))

    # Delete the temp file from the OS temp dir immediately after the response is streamed.
    return FileResponse(
        export_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=f"assets_export_{project_id}.xlsx",
        background=BackgroundTask(os.unlink, export_path),
    )


@router.get("/drawings/{project_id}", response_model=List[DrawingResponse])
async def list_drawings(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project_member(db=db, project_id=project_id, user=current_user)
    drawings = await upload_service.list_project_drawings(db, project_id)
    return [
        DrawingResponse(
            id=d.id,
            project_id=d.project_id,
            filename=d.filename,
            original_filename=d.original_filename,
            page_number=d.page_number,
            width_px=d.width_px,
            height_px=d.height_px,
            floor_name=d.floor_name,
            created_at=d.created_at,
            is_calibrated=d.calibration is not None,
        )
        for d in drawings
    ]
