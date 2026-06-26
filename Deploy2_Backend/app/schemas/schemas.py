"""Pydantic schemas for API request/response models."""

from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any
from datetime import datetime


# ── Project Schemas ──

class ProjectCreate(BaseModel):
    name: str
    description: Optional[str] = None


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None


class ProjectResponse(BaseModel):
    id: str
    name: str
    description: Optional[str]
    created_at: datetime
    updated_at: datetime
    drawing_count: int = 0
    asset_count: int = 0

    class Config:
        from_attributes = True


# ── Column Mapping Schemas ──

class ColumnMappingCreate(BaseModel):
    """Submitted by the frontend after the column mapping wizard."""
    unique_id_column: str
    label_column: Optional[str] = None
    coord_x_column: Optional[str] = None
    coord_y_column: Optional[str] = None
    coord_z_column: Optional[str] = None
    hierarchy_columns: List[str] = []
    status_columns: List[str] = []
    status_colors: Dict[str, str] = {}
    info_columns: List[str] = []
    all_columns: List[str] = []
    page_name_column: Optional[str] = None
    page_mapping: Dict[str, str] = {}


class ColumnMappingResponse(BaseModel):
    id: str
    project_id: str
    unique_id_column: str
    label_column: Optional[str]
    coord_x_column: Optional[str]
    coord_y_column: Optional[str]
    coord_z_column: Optional[str]
    hierarchy_columns: List[str] = []
    status_columns: List[str] = []
    status_colors: Dict[str, str] = {}
    info_columns: List[str] = []
    all_columns: List[str] = []
    page_name_column: Optional[str] = None
    page_mapping: Dict[str, str] = {}

    class Config:
        from_attributes = True


class ColumnValuesResponse(BaseModel):
    """Distinct non-null values from a single column of the uploaded Excel file."""
    values: List[str]


class HierarchyUpdate(BaseModel):
    """Update the hierarchy column order."""
    hierarchy_columns: List[str]


class StatusColorsUpdate(BaseModel):
    """Update per-status-column colors."""
    status_colors: Dict[str, str] = Field(default_factory=dict)


# ── Asset Schemas ──

class AssetResponse(BaseModel):
    id: str
    unique_id: str
    coord_x: Optional[float] = None
    coord_y: Optional[float] = None
    coord_z: Optional[float] = None
    canvas_x: Optional[float] = None
    canvas_y: Optional[float] = None
    data: Dict[str, Any] = {}
    drawing_id: Optional[str] = None
    row_number: Optional[int] = None
    assign_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    note: Optional[str] = None

    class Config:
        from_attributes = True


class AssetStatusUpdate(BaseModel):
    """Update status fields dynamically by field name."""
    updates: Dict[str, str]  # {column_name: value}


class AssetBulkStatusUpdate(BaseModel):
    """Update multiple assets at once."""
    asset_ids: List[str]
    updates: Dict[str, str]  # {column_name: value}


# ── Hierarchy Tree (LEFT PANEL) ──

class TreeNode(BaseModel):
    """Represents a node in the hierarchy tree."""
    key: str
    label: str
    type: str  # level_0 | level_1 | ... | asset
    children: List["TreeNode"] = []
    asset_count: int = 0
    asset_id: Optional[str] = None  # Only for leaf nodes


# ── Drawing Schemas ──

class DrawingResponse(BaseModel):
    id: str
    project_id: str
    filename: str
    original_filename: str
    page_number: int
    width_px: Optional[float]
    height_px: Optional[float]
    floor_name: Optional[str]
    created_at: datetime
    is_calibrated: bool = False

    class Config:
        from_attributes = True


# ── Upload / Preview Response ──

class PreviewResponse(BaseModel):
    """Returned after uploading an Excel file for preview."""
    file_id: str
    columns: List[str]
    sample_rows: List[Dict[str, Any]]
    row_count: int
    # Pixel-coordinate auto-detection results
    suggested_x_column: Optional[str] = None
    suggested_y_column: Optional[str] = None
    pixel_format_detected: bool = False


class UploadResponse(BaseModel):
    message: str
    project_id: str
    file_id: Optional[str] = None
    assets_count: Optional[int] = None
    warnings: List[str] = []


# ── Mapped Points for Drawing Viewer ──

class MappedPointResponse(BaseModel):
    """A point to render on the PDF canvas."""
    id: str
    asset_id: str
    label: Optional[str] = None
    canvas_x: float
    canvas_y: float
    status: str  # "pending" | "in_progress" | "complete"
    color: str  # Hex color based on status
    data: Dict[str, Any] = {}


# ── Auth / Users ──

class AuthRequestCode(BaseModel):
    email: str


class AuthVerifyCode(BaseModel):
    email: str
    code: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserResponse(BaseModel):
    id: str
    email: str
    full_name: Optional[str] = None
    is_active: bool
    is_global_admin: bool
    created_at: datetime

    class Config:
        from_attributes = True


class UserCreate(BaseModel):
    email: str
    full_name: Optional[str] = None
    is_global_admin: bool = False
    is_active: bool = True


class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    is_active: Optional[bool] = None
    is_global_admin: Optional[bool] = None


# ── Admin: Bulk user import (Excel/CSV) ──

class UserImportRow(BaseModel):
    email: str
    full_name: Optional[str] = None
    valid: bool = True
    error: Optional[str] = None


class UserImportPreviewResponse(BaseModel):
    file_id: str
    row_count: int
    sample_rows: List[UserImportRow]
    invalid_count: int = 0


class UserImportConfirmResponse(BaseModel):
    created: int
    updated: int
    skipped: int
    invalid: int
    errors: List[str] = []


class ProjectMemberUpsert(BaseModel):
    email: str
    role: str = "member"  # "admin" | "member"


# ── Stage Tasks (per-status assignments) ──

class StageTaskComplete(BaseModel):
    completed_by_email: Optional[str] = None
    completed_at: Optional[datetime] = None


class StageTaskCompleteByAsset(BaseModel):
    asset_id: str
    status_column: str
    completed_by_email: Optional[str] = None
    completed_at: Optional[datetime] = None


class StageTaskBulkCompleteByAsset(BaseModel):
    asset_ids: List[str]
    status_column: str
    completed_by_email: Optional[str] = None
    completed_at: Optional[datetime] = None
    force: bool = False  # when True, overwrite even if completed_at already set (Edit Completion tab)


class StageTaskCreate(BaseModel):
    status_column: str
    asset_ids: List[str] = []
    assigned_to_email: Optional[str] = None
    assign_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    note: Optional[str] = None
    completed_by_email: Optional[str] = None
    completed_at: Optional[datetime] = None


class StageTaskUpdate(BaseModel):
    assigned_to_email: Optional[str] = None
    assign_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    note: Optional[str] = None
    completed_by_email: Optional[str] = None
    completed_at: Optional[datetime] = None


class StageTaskResponse(BaseModel):
    id: str
    project_id: str
    status_column: str
    scope: str
    asset_ids: List[str] = []
    assigned_to_email: Optional[str] = None
    assigned_by_email: Optional[str] = None
    assign_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    note: Optional[str] = None
    completed_by_email: Optional[str] = None
    completed_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class StageTaskCalendarEvent(BaseModel):
    id: str
    title: str
    status_column: str
    due_date: datetime
    assignee_email: Optional[str] = None
    asset_count: int = 0


# ── Stage Page Breakdown (Admin Reporting) ──────────────────────────────────────

class StagePageRow(BaseModel):
    page_name: str
    drawing_id: Optional[str] = None
    filled: int = 0
    empty: int = 0
    total: int = 0


class StageColumnBreakdown(BaseModel):
    status_column: str
    pages: List[StagePageRow] = []
    has_mapping: bool = False


# ── Stage Overview (Admin Reporting) ───────────────────────────────────────────

class StageOverviewCard(BaseModel):
    status_column: str
    finished_count: int = 0
    assigned_count: int = 0
    due_count: int = 0
    overdue_count: int = 0
    unassigned_count: int = 0


class StageOverviewAssetRow(BaseModel):
    asset_id: str
    unique_id: str
    label: Optional[str] = None

    status_column: str
    is_finished: bool = False

    assignee_email: Optional[str] = None
    assign_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    note: Optional[str] = None

    is_due: bool = False
    is_overdue: bool = False

    finished_at: Optional[datetime] = None
    finished_by_email: Optional[str] = None


class StageOverviewDetailResponse(BaseModel):
    status_column: str
    total: int
    items: List[StageOverviewAssetRow] = []


# ── Asset Messages (discussion thread) ──

class AssetMessageCreate(BaseModel):
    content: str


class AssetMessageResponse(BaseModel):
    id: str
    asset_id: str
    project_id: str
    user_email: Optional[str] = None
    content: str
    is_own: bool = False
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True
