import { Platform } from 'react-native';
import type { WorkspaceMode } from './types';

export type DrawingViewport = { scale: number; panX: number; panY: number };

export type WorkspaceUiSnapshot = {
    projectName?: string;
    selectedDrawingId?: string | null;
    mode?: WorkspaceMode;
    drawingFilter?: Record<string, string[]>;
    drawingFilterViewMode?: 'filter-only' | 'zoom-to-area';
    drawingLeftTab?: 'hierarchy' | 'filter';
    viewports?: Record<string, DrawingViewport>;
    assetSearch?: string;
    assetStatusFilter?: string;
    listPage?: number;
    selectedAssetId?: string | null;
};

function storageKey(projectId: string) {
    return `coordviz:workspace-ui:${projectId}`;
}

export function loadWorkspaceUi(projectId: string): WorkspaceUiSnapshot | null {
    if (Platform.OS !== 'web' || typeof sessionStorage === 'undefined') return null;
    try {
        const raw = sessionStorage.getItem(storageKey(projectId));
        if (!raw) return null;
        return JSON.parse(raw) as WorkspaceUiSnapshot;
    } catch {
        return null;
    }
}

export function saveWorkspaceUi(projectId: string, snapshot: WorkspaceUiSnapshot): void {
    if (Platform.OS !== 'web' || typeof sessionStorage === 'undefined') return;
    try {
        sessionStorage.setItem(storageKey(projectId), JSON.stringify(snapshot));
    } catch {
        // ignore quota errors
    }
}

/** Merge a partial snapshot into the stored workspace UI state. */
export function patchWorkspaceUi(projectId: string, patch: Partial<WorkspaceUiSnapshot>): void {
    const prev = loadWorkspaceUi(projectId) ?? {};
    saveWorkspaceUi(projectId, {
        ...prev,
        ...patch,
        viewports: patch.viewports
            ? { ...(prev.viewports ?? {}), ...patch.viewports }
            : prev.viewports,
    });
}

export function hasStoredWorkspaceUi(projectId: string): boolean {
    return loadWorkspaceUi(projectId) != null;
}
