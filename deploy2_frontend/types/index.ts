/**
 * Shared TypeScript types matching the backend Pydantic schemas.
 */

export interface Project {
    id: string;
    name: string;
    description?: string;
    created_at: string;
    updated_at: string;
    drawing_count: number;
    asset_count: number;
}

export interface Asset {
    id: string;
    unique_id: string;
    coord_x?: number;
    coord_y?: number;
    coord_z?: number;
    canvas_x?: number;
    canvas_y?: number;
    data: Record<string, any>;
    drawing_id?: string;
    row_number?: number;
    assign_date?: string | null;
    due_date?: string | null;
    note?: string | null;
}

export interface AssetMessage {
    id: string;
    asset_id: string;
    project_id: string;
    user_email?: string | null;
    content: string;
    is_own: boolean;
    created_at?: string | null;
    updated_at?: string | null;
}

export interface ColumnMapping {
    id: string;
    project_id: string;
    unique_id_column: string;
    label_column?: string;
    coord_x_column?: string;
    coord_y_column?: string;
    coord_z_column?: string;
    hierarchy_columns: string[];
    status_columns: string[];
    status_colors?: Record<string, string>;
    info_columns: string[];
    all_columns: string[];
    page_name_column?: string;
    page_mapping?: Record<string, string>;
}

export interface PreviewData {
    file_id: string;
    columns: string[];
    sample_rows: Record<string, any>[];
    row_count: number;
    suggested_x_column?: string;
    suggested_y_column?: string;
    pixel_format_detected?: boolean;
}

export interface TreeNode {
    key: string;
    label: string;
    type: string;
    level_name?: string;
    children: TreeNode[];
    asset_count: number;
    asset_id?: string;
    status?: string;
    color?: string;
    has_coordinates?: boolean;
}

export interface Drawing {
    id: string;
    project_id: string;
    filename: string;
    original_filename: string;
    page_number: number;
    width_px?: number;
    height_px?: number;
    floor_name?: string;
    created_at: string;
    is_calibrated: boolean;
}

export interface User {
    id: string;
    email: string;
    full_name?: string;
    is_active: boolean;
    is_global_admin: boolean;
    created_at: string;
}

export interface ProjectMemberDetail {
    id: string;
    user_id: string;
    email: string;
    full_name?: string;
    role: 'admin' | 'member';
    is_active: boolean;
    created_at: string;
}

export interface MappedPoint {
    id: string;
    asset_id: string;
    label?: string;
    canvas_x: number;
    canvas_y: number;
    status: string;
    color: string;
    data: Record<string, any>;
}

export interface ProjectStats {
    total_assets: number;
    with_coordinates: number;
    mapped_to_drawing: number;
    status_counts: {
        pending: number;
        in_progress: number;
        complete: number;
    };
    hierarchy_counts: Record<string, number>;
    status_field_counts: Record<string, number>;
}

// ── Stage Tasks (per-status assignments) ─────────────────────────────────────

export interface StageTask {
    id: string;
    project_id: string;
    status_column: string;
    scope: 'asset' | 'selection' | string;
    asset_ids: string[];
    assigned_to_email?: string | null;
    assigned_by_email?: string | null;
    assign_date?: string | null;
    due_date?: string | null;
    note?: string | null;
    completed_by_email?: string | null;
    completed_at?: string | null;
    created_at: string;
    updated_at: string;
}

export interface StageTaskCalendarEvent {
    id: string;
    title: string;
    status_column: string;
    due_date: string;
    assignee_email?: string | null;
    asset_count: number;
}

export interface StagePageRow {
    page_name: string;
    drawing_id?: string | null;
    filled: number;
    empty: number;
    total: number;
}

export interface StageColumnBreakdown {
    status_column: string;
    pages: StagePageRow[];
    has_mapping: boolean;
}

export interface StageOverviewCard {
    status_column: string;
    finished_count: number;
    assigned_count: number;
    due_count: number;
    overdue_count: number;
    unassigned_count: number;
}

export interface StageOverviewAssetRow {
    asset_id: string;
    unique_id: string;
    label?: string | null;

    status_column: string;
    is_finished: boolean;

    assignee_email?: string | null;
    assign_date?: string | null;
    due_date?: string | null;
    note?: string | null;

    is_due: boolean;
    is_overdue: boolean;

    finished_at?: string | null;
    finished_by_email?: string | null;
}

export interface StageOverviewDetailResponse {
    status_column: string;
    total: number;
    items: StageOverviewAssetRow[];
}


export interface AssetStatusUpdate {
    updates: Record<string, string>;
}
