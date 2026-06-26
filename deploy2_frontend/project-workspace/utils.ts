import { Asset, MappedPoint, TreeNode } from '@/types/index';

/**
 * Returns the set of ancestor node keys on the path to a given asset,
 * or null if the asset is not found in the tree.
 */
export function findAncestorKeys(
    nodes: TreeNode[],
    targetAssetId: string,
    path: string[] = [],
): Set<string> | null {
    for (const node of nodes) {
        if (node.type === 'asset' && node.asset_id === targetAssetId) {
            return new Set(path);
        }
        if (node.children?.length) {
            const result = findAncestorKeys(node.children, targetAssetId, [
                ...path,
                node.key,
            ]);
            if (result !== null) return result;
        }
    }
    return null;
}

/** Top-left of the scaled drawing image in viewport (drawing-area) coordinates. */
export function getDrawingOrigin(
    areaW: number,
    areaH: number,
    drawingW: number,
    drawingH: number,
    panX: number,
    panY: number,
    scaleVal: number,
) {
    return {
        x: (areaW - drawingW * scaleVal) / 2 + panX,
        y: (areaH - drawingH * scaleVal) / 2 + panY,
    };
}

/** Scrollable body height for mobile bulk-update bottom sheets (RN needs explicit px). */
export function mobileBulkModalBodyHeight(screenHeight: number): number {
    return Math.max(240, Math.round(screenHeight * 0.36));
}

/** Map a point from drawing-area viewport coords to drawing canvas coords. */
export function screenToCanvas(
    sx: number,
    sy: number,
    originX: number,
    originY: number,
    scaleVal: number,
) {
    return {
        x: (sx - originX) / scaleVal,
        y: (sy - originY) / scaleVal,
    };
}

/** Mirrors backend `_is_filled` / status column checks. */
export function isStatusFilled(value: unknown): boolean {
    return value != null && String(value).trim() !== '';
}

/** Mirrors backend `get_asset_status` in coordinate_mapper.py. */
export function getAssetStatusFromData(
    data: Record<string, unknown>,
    statusColumns: string[],
): { status: string; color: string } {
    if (!statusColumns.length) return { status: 'pending', color: '#94A3B8' };

    let filled = 0;
    for (const col of statusColumns) {
        if (isStatusFilled(data[col])) filled += 1;
    }

    const total = statusColumns.length;
    if (filled === 0) return { status: 'pending', color: '#EF4444' };
    if (filled === total) return { status: 'complete', color: '#22C55E' };
    return { status: 'in_progress', color: '#F59E0B' };
}

/** Mirrors backend `get_mapped_points` stage color logic. */
export function getMappedPointDisplayColor(
    data: Record<string, unknown>,
    statusColumns: string[],
    statusColors: Record<string, string>,
): { status: string; color: string } {
    const { status, color } = getAssetStatusFromData(data, statusColumns);

    if (!statusColumns.length || !Object.keys(statusColors).length) {
        return { status, color };
    }

    let lastFilled: string | null = null;
    for (const col of statusColumns) {
        if (isStatusFilled(data[col])) lastFilled = col;
    }

    return {
        status,
        color: lastFilled && statusColors[lastFilled] ? statusColors[lastFilled] : color,
    };
}

/** Mirrors backend `_apply_status_cascade` data mutation (no audit events). */
export function applyStatusCascadeToData(
    data: Record<string, unknown>,
    field: string,
    value: string,
    statusColumns: string[],
): Record<string, unknown> {
    // Mirrors backend sequential stage logic:
    // - Mark Done: auto-fill missing previous stages with same value.
    // - Mark Due: clear this stage + all subsequent stages.
    const next = { ...data };
    if (!statusColumns.includes(field)) {
        next[field] = value;
        return next;
    }

    const idx = statusColumns.indexOf(field);
    const isDone = isStatusFilled(value);

    if (isDone) {
        for (let i = 0; i < idx; i += 1) {
            const prevCol = statusColumns[i];
            if (!isStatusFilled(next[prevCol])) next[prevCol] = value;
        }
        next[field] = value;
        return next;
    }

    for (let i = idx; i < statusColumns.length; i += 1) {
        next[statusColumns[i]] = '';
    }
    return next;
}

export function patchMappedPoint(
    pt: MappedPoint,
    data: Record<string, unknown>,
    statusColumns: string[],
    statusColors: Record<string, string>,
): MappedPoint {
    const { status, color } = getMappedPointDisplayColor(data, statusColumns, statusColors);
    return { ...pt, data: data as Record<string, any>, status, color };
}

export function patchAssetsInList(
    list: Asset[],
    assetIds: Set<string>,
    updates: Record<string, string>,
    statusColumns: string[],
): Asset[] {
    if (!assetIds.size || !Object.keys(updates).length) return list;

    return list.map((asset) => {
        if (!assetIds.has(asset.id)) return asset;

        let data: Record<string, unknown> = { ...(asset.data || {}) };
        for (const [field, value] of Object.entries(updates)) {
            data = applyStatusCascadeToData(data, field, value, statusColumns);
        }
        return { ...asset, data: data as Record<string, any> };
    });
}

export function patchMappedPointsBulk(
    points: MappedPoint[],
    assetIds: Set<string>,
    updates: Record<string, string>,
    statusColumns: string[],
    statusColors: Record<string, string>,
): MappedPoint[] {
    if (!assetIds.size || !Object.keys(updates).length) return points;

    return points.map((pt) => {
        if (!assetIds.has(pt.id)) return pt;

        let data: Record<string, unknown> = { ...(pt.data || {}) };
        for (const [field, value] of Object.entries(updates)) {
            data = applyStatusCascadeToData(data, field, value, statusColumns);
        }
        return patchMappedPoint(pt, data, statusColumns, statusColors);
    });
}

export function patchTreeNodesBulk(
    nodes: TreeNode[],
    patches: Map<string, { status: string; color: string }>,
): TreeNode[] {
    if (!patches.size) return nodes;

    return nodes.map((node) => {
        if (node.type === 'asset' && node.asset_id && patches.has(node.asset_id)) {
            const patch = patches.get(node.asset_id)!;
            return { ...node, status: patch.status, color: patch.color };
        }
        if (node.children?.length) {
            return { ...node, children: patchTreeNodesBulk(node.children, patches) };
        }
        return node;
    });
}

export function buildTreePatchesFromAssets(
    assets: Asset[],
    assetIds: Set<string>,
    statusColumns: string[],
    statusColors: Record<string, string>,
): Map<string, { status: string; color: string }> {
    const patches = new Map<string, { status: string; color: string }>();
    for (const asset of assets) {
        if (!assetIds.has(asset.id)) continue;
        patches.set(asset.id, getMappedPointDisplayColor(asset.data || {}, statusColumns, statusColors));
    }
    return patches;
}
