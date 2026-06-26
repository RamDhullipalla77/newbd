// ─────────────────────────────────────────────
//  DrawingPanel — 2D module: PDF viewer with asset dots,
//  region select, filter cascade, hierarchy tree, and bulk-update modals
// ─────────────────────────────────────────────
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    ActivityIndicator,
    Modal,
    Image,
    Animated,
    Platform,
    StyleSheet,
    findNodeHandle,
} from 'react-native';
import Svg, { Polyline, Polygon } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { Asset, ColumnMapping, Drawing, MappedPoint, ProjectMemberDetail, StageTask } from '@/types/index';
import { projectApi, uploadApi } from '@/services/api';
import { styles } from '../styles';
import { TreeItem } from '../TreeItem';
import { TreeNode } from '@/types/index';
import DateTimePicker from '@react-native-community/datetimepicker';
import { shadow } from '@/utils/shadow';
import { usePlatformLayout } from '@/hooks/usePlatformLayout';
import { BulkModalTabBar, BulkSelectedAssetsList, type BulkModalTab } from '../BulkSelectedAssetsList';
import type { RegionShape } from '../types';
import { getDrawingOrigin, screenToCanvas, mobileBulkModalBodyHeight } from '../utils';

type MapDotProps = {
    pt: MappedPoint;
    scaleValue: number;
    isActive: boolean;
    isRegionSelected: boolean;
    showLabel: boolean;
    onPress: (pt: MappedPoint, isActive: boolean) => void;
};

const MapDot = React.memo(function MapDot({
    pt,
    scaleValue,
    isActive,
    isRegionSelected,
    showLabel,
    onPress,
}: MapDotProps) {
    const dotR = (isActive ? 7 : isRegionSelected ? 6 : 5) / scaleValue;
    const labelSize = Math.max(6, Math.round(9 / scaleValue));

    return (
        <TouchableOpacity
            style={[
                styles.pointMarker,
                {
                    left: pt.canvas_x,
                    top: pt.canvas_y,
                    backgroundColor: isActive ? '#FFFFFF' : pt.color,
                    borderColor: isRegionSelected ? '#FFFFFF' : pt.color,
                    borderWidth: (isRegionSelected ? 3 : 1.5) / scaleValue,
                    width: dotR * 2,
                    height: dotR * 2,
                    borderRadius: dotR,
                    transform: [{ translateX: -dotR }, { translateY: -dotR }],
                    zIndex: isActive ? 30 : 20,
                },
            ]}
            onPress={() => onPress(pt, isActive)}
        >
            <View style={{ width: Math.max(2, 4 / scaleValue), height: Math.max(2, 4 / scaleValue), borderRadius: Math.max(1, 2 / scaleValue), backgroundColor: isActive ? pt.color : 'rgba(255,255,255,0.85)' }} />
            {showLabel && (
                <Text
                    numberOfLines={1}
                    style={{
                        position: 'absolute',
                        left: dotR + 2 / scaleValue,
                        top: -4 / scaleValue,
                        fontSize: labelSize,
                        color: '#1E3A8A',
                        fontWeight: '600',
                        backgroundColor: 'rgba(255,255,255,0.82)',
                        paddingHorizontal: 2 / scaleValue,
                        borderRadius: 1.5 / scaleValue,
                        overflow: 'hidden',
                        maxWidth: 120 / scaleValue,
                    }}
                >{pt.label}</Text>
            )}
        </TouchableOpacity>
    );
}, (prev, next) =>
    prev.pt.id === next.pt.id
    && prev.pt.color === next.pt.color
    && prev.pt.canvas_x === next.pt.canvas_x
    && prev.pt.canvas_y === next.pt.canvas_y
    && prev.pt.label === next.pt.label
    && prev.scaleValue === next.scaleValue
    && prev.isActive === next.isActive
    && prev.isRegionSelected === next.isRegionSelected
    && prev.showLabel === next.showLabel,
);

export interface DrawingPanelProps {
    // data
    drawings: Drawing[];
    selectedDrawing: Drawing | null;
    setSelectedDrawing: (d: Drawing) => void;
    mappedPoints: MappedPoint[];
    setMappedPoints: (pts: MappedPoint[]) => void;
    filteredDrawingPoints: MappedPoint[];
    filteredDrawingPointIds: Set<string>;
    mapping: ColumnMapping | null;
    tree: TreeNode[];
    /** True while project tree or page mapped-points are loading from the API. */
    hierarchyLoading?: boolean;
    /** True when the project has hierarchy data (even if current page tree is empty). */
    hierarchyHasData?: boolean;
    selectedAsset: Asset | null;
    selectedMapPoint: MappedPoint | null;
    setSelectedMapPoint: (p: MappedPoint | null) => void;
    projectId: string | string[] | undefined;
    // drawing state
    pan: Animated.ValueXY;
    scale: Animated.Value;
    scaleValue: number;
    panResponder: any;
    drawingAreaLayout: { width: number; height: number } | null;
    setDrawingAreaLayout: (layout: { width: number; height: number }) => void;
    // zoom
    handleZoomIn: () => void;
    handleZoomOut: () => void;
    handleResetZoom: () => void;
    // region select
    regionTool: 'pan' | 'rect' | 'circle' | 'lasso';
    setRegionTool: React.Dispatch<React.SetStateAction<'pan' | 'rect' | 'circle' | 'lasso'>>;
    regionDraft: { x1: number; y1: number; x2: number; y2: number } | null;
    setRegionDraft: React.Dispatch<React.SetStateAction<{ x1: number; y1: number; x2: number; y2: number } | null>>;
    regionDrawingActive: boolean;
    regionSelectedIds: Set<string>;
    setRegionSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
    handleRegionMouseDown: (e: any) => void;
    handleRegionMouseMove: (e: any) => void;
    handleRegionMouseUp: (e: any) => void;
    clearRegionSelect: () => void;
    lassoPoints: { x: number; y: number }[];
    regionShapes: RegionShape[];
    spacePanHeld?: boolean;
    cancelRegionDraft?: () => void;
    // assignee highlight (2D filter)
    assigneeEmail?: string | null;
    setAssigneeEmail?: (email: string | null) => void;
    assigneeOptions?: { email: string; label: string }[];
    assigneePages?: { drawing_id: string; label: string; count: number; min_due?: string }[];
    assigneePageAssets?: Map<string, { id: string; label: string; due?: string }[]>;
    onAssigneePagePress?: (drawingId: string) => void;
    assigneeHighlightIds?: Set<string>;
    assigneeTaskStatus?: 'unfinished' | 'finished' | 'all';
    setAssigneeTaskStatus?: (v: 'unfinished' | 'finished' | 'all') => void;
    canViewAllAssignments?: boolean;
    // hierarchy tree for left panel
    drawingLeftTab: 'hierarchy' | 'filter';
    setDrawingLeftTab: React.Dispatch<React.SetStateAction<'hierarchy' | 'filter'>>;
    hierarchyAncestorKeys: Set<string>;
    handleSelectAsset: (id: string) => void;
    handlePopupUpdateStatus: (assetId: string, field: string, value: string) => void;
    getAssetStatusLabel: (a: Asset) => string;
    // filter cascade
    drawingFilter: Record<string, string[]>;
    setDrawingFilter: React.Dispatch<React.SetStateAction<Record<string, string[]>>>;
    hasDrawingFilter: boolean;
    drawingFilterDropdown: { levelKey: string; options: string[]; label: string } | null;
    setDrawingFilterDropdown: React.Dispatch<React.SetStateAction<{ levelKey: string; options: string[]; label: string } | null>>;
    getDrawingLevelOptions: (idx: number) => string[];
    setDrawingFilterLevel: (col: string, value: string, idx: number) => void;
    // drawing bulk
    drawingBulkModal: boolean;
    setDrawingBulkModal: React.Dispatch<React.SetStateAction<boolean>>;
    drawingBulkSelections: Record<string, string>;
    setDrawingBulkSelections: React.Dispatch<React.SetStateAction<Record<string, string>>>;
    drawingBulkApplying: boolean;
    handleDrawingBulkApply: (
        assignedOnlyByCol?: Record<string, string[]>,
        perColCompletion?: Record<string, { completedByEmail: string; completedAt: string }>,
        targetIds?: string[],
    ) => void;
    // region bulk
    regionBulkModal: boolean;
    setRegionBulkModal: React.Dispatch<React.SetStateAction<boolean>>;
    regionBulkSelections: Record<string, string>;
    setRegionBulkSelections: React.Dispatch<React.SetStateAction<Record<string, string>>>;
    regionBulkApplying: boolean;
    handleRegionBulkApply: (assignedOnlyByCol?: Record<string, string[]>, perColCompletion?: Record<string, { completedByEmail: string; completedAt: string }>) => void;
    // upload
    triggerPdfUpload: () => void;
    assetApi: any;
    setSelectedAsset?: (a: Asset | null) => void;
    popupPos?: any;
    setPopupPos?: (p: any) => void;
    // IS_WIDE — layout flag passed from parent to keep layout decision centralised
    IS_WIDE: boolean;
    /** Native tablet: hide hierarchy/filter left panel (viewer only). */
    hideLeftPanel?: boolean;
    /** Native tablet: hide upload and region-select tools. */
    viewerOnly?: boolean;
    // Stage task assignment is admin-only UI
    canAssignTasks?: boolean;
    // All asset ids (project scope) for admin bulk assignment
    allAssetIds?: string[];
    myEmail?: string;
    bulkMembers?: { email: string; full_name?: string | null }[];
    // Hierarchy focus — single-asset mode
    focusedAssetId?: string | null;
    onHierarchySelectAsset?: (id: string) => void;
    onClearHierarchyFocus?: () => void;
    hasFocusFilter?: boolean;
    /** When true, only filtered assets are drawn; pan/zoom stay unchanged. */
    canvasFilterActive?: boolean;
    drawingFilterViewMode?: 'filter-only' | 'zoom-to-area';
    setDrawingFilterViewMode?: React.Dispatch<React.SetStateAction<'filter-only' | 'zoom-to-area'>>;
    onApplyHierarchyBranchFilter?: (pathLabels: string[]) => void;
    // Allow forward-compatible props without breaking callers.
    [key: string]: any;
}

export function DrawingPanel({
    drawings,
    selectedDrawing,
    setSelectedDrawing,
    mappedPoints,
    setMappedPoints,
    filteredDrawingPoints,
    filteredDrawingPointIds,
    mapping,
    tree,
    hierarchyLoading = false,
    hierarchyHasData = false,
    selectedAsset,
    selectedMapPoint,
    setSelectedMapPoint,
    projectId,
    pan,
    scale,
    scaleValue,
    panResponder,
    drawingAreaLayout,
    setDrawingAreaLayout,
    handleZoomIn,
    handleZoomOut,
    regionTool,
    setRegionTool,
    regionDraft,
    setRegionDraft,
    regionDrawingActive,
    regionSelectedIds,
    setRegionSelectedIds,
    handleRegionMouseDown,
    handleRegionMouseMove,
    handleRegionMouseUp,
    clearRegionSelect,
    lassoPoints,
    regionShapes = [],
    spacePanHeld = false,
    cancelRegionDraft,
    assigneeEmail,
    setAssigneeEmail,
    assigneeOptions,
    assigneePages,
    assigneePageAssets,
    onAssigneePagePress,
    assigneeHighlightIds,
    assigneeTaskStatus = 'unfinished',
    setAssigneeTaskStatus,
    canViewAllAssignments = false,
    allAssetIds = [],
    drawingLeftTab,
    setDrawingLeftTab,
    hierarchyAncestorKeys,
    handleSelectAsset,
    drawingFilter,
    setDrawingFilter,
    hasDrawingFilter,
    drawingFilterDropdown,
    setDrawingFilterDropdown,
    getDrawingLevelOptions,
    setDrawingFilterLevel,
    drawingBulkModal,
    setDrawingBulkModal,
    drawingBulkSelections,
    setDrawingBulkSelections,
    drawingBulkApplying,
    handleDrawingBulkApply,
    regionBulkModal,
    setRegionBulkModal,
    regionBulkSelections,
    setRegionBulkSelections,
    regionBulkApplying,
    handleRegionBulkApply,
    triggerPdfUpload,
    assetApi,
    setSelectedAsset,
    setPopupPos,
    IS_WIDE,
    hideLeftPanel = false,
    viewerOnly = false,
    canAssignTasks = false,
    myEmail,
    bulkMembers = [],
    focusedAssetId = null,
    onHierarchySelectAsset,
    onClearHierarchyFocus,
    hasFocusFilter = false,
    canvasFilterActive = false,
    drawingFilterViewMode = 'filter-only',
    setDrawingFilterViewMode,
    onApplyHierarchyBranchFilter,
}: DrawingPanelProps) {
    const { isMobile, height: screenHeight } = usePlatformLayout();
    const mobileBulkBodyHeight = mobileBulkModalBodyHeight(screenHeight);
    const treeScrollRef = useRef<ScrollView | null>(null);
    const lastScrolledAssetId = useRef<string | null>(null);
    // Cache the last downloaded drawing image so repeat downloads skip the network round-trip.
    // Must be invalidated on re-upload to avoid stale bitmaps for the same drawing id.
    const drawingImgCacheBustRef = useRef(0);
    const imgCacheRef = useRef<{ key: string; el: HTMLImageElement } | null>(null);
    const [showLabels, setShowLabels] = useState(true);
    const [expandedPageId, setExpandedPageId] = useState<string | null>(null);
    const [hierarchyContextMenu, setHierarchyContextMenu] = useState<{
        x: number;
        y: number;
        pathLabels: string[];
    } | null>(null);

    const selectedAssetId = selectedAsset?.id;
    useEffect(() => {
        // Allow re-scroll when selection changes
        lastScrolledAssetId.current = null;
    }, [selectedAssetId]);

    // New drawing selected → don't reuse prior bitmap.
    useEffect(() => {
        imgCacheRef.current = null;
    }, [selectedDrawing?.id]);

    const [pageLoading, setPageLoading] = useState(false);

    // Drawing metadata refreshed (e.g. upload via Settings) → invalidate bitmap cache even if id is unchanged.
    const selectedDrawingVersionKey = useMemo(() => {
        if (!selectedDrawing) return '';
        return [
            selectedDrawing.id,
            selectedDrawing.filename,
            selectedDrawing.original_filename,
            selectedDrawing.created_at,
            selectedDrawing.width_px ?? '',
            selectedDrawing.height_px ?? '',
            drawings?.length ?? '',
        ].join('|');
    }, [
        selectedDrawing?.id,
        selectedDrawing?.filename,
        selectedDrawing?.original_filename,
        selectedDrawing?.created_at,
        selectedDrawing?.width_px,
        selectedDrawing?.height_px,
        drawings?.length,
    ]);
    useEffect(() => {
        if (!selectedDrawingVersionKey) return;
        imgCacheRef.current = null;
        drawingImgCacheBustRef.current += 1;
    }, [selectedDrawingVersionKey]);

    const effectiveRegionIds = useMemo(() => {
        const visibleIds = new Set(filteredDrawingPoints.map(pt => pt.id));
        return new Set([...regionSelectedIds].filter(id => visibleIds.has(id)));
    }, [regionSelectedIds, filteredDrawingPoints]);

    const isPanMode = regionTool === 'pan' || spacePanHeld;
    const isDrawMode = !isPanMode;
    const cancelDraft = cancelRegionDraft ?? (() => setRegionDraft(null));

    const panX = (pan.x as any)._value ?? 0;
    const panY = (pan.y as any)._value ?? 0;
    const screenToCanvasPoint = (sx: number, sy: number) => {
        if (!drawingAreaLayout || !selectedDrawing) return { x: sx, y: sy };
        const origin = getDrawingOrigin(
            drawingAreaLayout.width,
            drawingAreaLayout.height,
            selectedDrawing.width_px ?? 1,
            selectedDrawing.height_px ?? 1,
            panX,
            panY,
            scaleValue,
        );
        return screenToCanvas(sx, sy, origin.x, origin.y, scaleValue);
    };
    const draftCanvasRect = regionDraft && regionDrawingActive && regionTool !== 'lasso'
        ? (() => {
            const c1 = screenToCanvasPoint(regionDraft.x1, regionDraft.y1);
            const c2 = screenToCanvasPoint(regionDraft.x2, regionDraft.y2);
            return { x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y };
        })()
        : null;
    const draftCanvasLasso = regionTool === 'lasso' && lassoPoints.length > 1 && regionDrawingActive
        ? lassoPoints.map(p => screenToCanvasPoint(p.x, p.y))
        : null;
    const regionStroke = Math.max(1, 2 / scaleValue);

    /** Render only matching assets when any canvas filter is active. */
    const canvasRenderPoints = canvasFilterActive ? filteredDrawingPoints : mappedPoints;

    const handleMapDotPress = React.useCallback((pt: MappedPoint, isActive: boolean) => {
        if (isActive) {
            setSelectedMapPoint(null);
        } else {
            setSelectedMapPoint(pt);
            handleSelectAsset(pt.id);
        }
    }, [handleSelectAsset, setSelectedMapPoint]);

    const selectedRegionPoints = useMemo(() => {
        if (!effectiveRegionIds || effectiveRegionIds.size === 0) return [];
        return mappedPoints.filter((pt) => effectiveRegionIds.has(pt.id));
    }, [mappedPoints, effectiveRegionIds]);

    const filteredBounds = useMemo(() => {
        if (drawingFilterViewMode !== 'zoom-to-area') return null;
        if (!hasDrawingFilter && !hasFocusFilter) return null;
        if (!filteredDrawingPoints || filteredDrawingPoints.length === 0) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const pt of filteredDrawingPoints) {
            const x = pt.canvas_x;
            const y = pt.canvas_y;
            if (typeof x !== 'number' || typeof y !== 'number') continue;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
        }
        if (!isFinite(minX) || !isFinite(minY) || !isFinite(maxX) || !isFinite(maxY)) return null;
        const pad = 90;
        return {
            x: Math.max(0, minX - pad),
            y: Math.max(0, minY - pad),
            w: (maxX - minX) + pad * 2,
            h: (maxY - minY) + pad * 2,
        };
    }, [hasDrawingFilter, hasFocusFilter, filteredDrawingPoints, drawingFilterViewMode]);

    // Optional: zoom/pan to filtered area (disabled by default — filter-only mode)
    const lastAutoZoomKey = useRef<string>('');
    useEffect(() => {
        if (drawingFilterViewMode !== 'zoom-to-area') return;
        if (!selectedDrawing) return;
        if (!drawingAreaLayout) return;
        if (!hasDrawingFilter && !hasFocusFilter) return;
        if (!filteredDrawingPoints || filteredDrawingPoints.length === 0) return;
        if (regionTool !== 'pan') return;

        const key = JSON.stringify({
            d: selectedDrawing.id,
            f: drawingFilter || {},
            n: filteredDrawingPoints.length,
            foc: focusedAssetId ?? '',
            mode: drawingFilterViewMode,
        });
        if (key === lastAutoZoomKey.current) return;
        lastAutoZoomKey.current = key;

        const dW = selectedDrawing.width_px || 1;
        const dH = selectedDrawing.height_px || 1;
        const areaW = drawingAreaLayout.width || 1;
        const areaH = drawingAreaLayout.height || 1;

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const pt of filteredDrawingPoints) {
            const x = pt.canvas_x;
            const y = pt.canvas_y;
            if (typeof x !== 'number' || typeof y !== 'number') continue;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
        }
        if (!isFinite(minX) || !isFinite(minY) || !isFinite(maxX) || !isFinite(maxY)) return;

        const pad = 120; // drawing-space padding (px on original image)
        const boxW = Math.max(40, (maxX - minX) + pad);
        const boxH = Math.max(40, (maxY - minY) + pad);
        const targetScale = Math.max(0.02, Math.min(10, Math.min(areaW / boxW, areaH / boxH) * 0.92));

        const cX = (minX + maxX) / 2;
        const cY = (minY + maxY) / 2;
        // Pan math: drawing is centered in wrapper, then scaled, then translated by pan.
        const targetPanX = -((cX - dW / 2) * targetScale);
        const targetPanY = -((cY - dH / 2) * targetScale);

        Animated.parallel([
            Animated.spring(scale, { toValue: targetScale, useNativeDriver: false }),
            Animated.spring(pan, { toValue: { x: targetPanX, y: targetPanY }, useNativeDriver: false }),
        ]).start();
    }, [
        selectedDrawing?.id,
        selectedDrawing?.width_px,
        selectedDrawing?.height_px,
        drawingAreaLayout?.width,
        drawingAreaLayout?.height,
        hasDrawingFilter,
        hasFocusFilter,
        focusedAssetId,
        filteredDrawingPoints,
        drawingFilter,
        regionTool,
        scale,
        pan,
        drawingFilterViewMode,
    ]);

    const getLocationLabel = useMemo(() => {
        const hier = mapping?.hierarchy_columns || [];
        return (pt: MappedPoint) => {
            const parts = hier
                .map((c) => {
                    const v = pt.data?.[c];
                    return v != null && String(v).trim() !== '' ? String(v) : null;
                })
                .filter(Boolean) as string[];
            return parts.length ? parts.join(' > ') : '—';
        };
    }, [mapping?.hierarchy_columns]);

    const regionBulkAssetItems = useMemo(
        () =>
            selectedRegionPoints.map((pt) => ({
                id: pt.id,
                label: String(pt.label || pt.id),
                subtitle: getLocationLabel(pt),
                dotColor: pt.color || '#94A3B8',
                coordX: pt.canvas_x,
                coordY: pt.canvas_y,
            })),
        [selectedRegionPoints, getLocationLabel],
    );

    // Inverted page_mapping: drawing_id → page_name (from data column)
    const drawingIdToPageName = useMemo(() => {
        const pm = mapping?.page_mapping;
        if (!pm) return {} as Record<string, string>;
        return Object.fromEntries(Object.entries(pm).map(([name, id]) => [id, name]));
    }, [mapping?.page_mapping]);

    const openRegionBulkModal = useMemo(() => {
        return () => {
            const statusCols = mapping?.status_columns || [];
            const today = new Date().toISOString().slice(0, 10);
            const initial: Record<string, string> = {};
            for (const col of statusCols) {
                const allFilled = selectedRegionPoints.length > 0
                    ? selectedRegionPoints.every((pt) => {
                        const v = pt.data?.[col];
                        return v != null && String(v).trim() !== '';
                    })
                    : false;
                // Requested UX:
                // - if ALL selected assets are already "done" (filled), preselect Done
                // - if ANY are not done, default to Keep
                initial[col] = allFilled ? today : '__keep__';
            }
            setRegionBulkSelections(initial);
            const rToday = new Date().toISOString().slice(0, 10);
            const rInitPer: Record<string, { completedBy: string; completedAt: string }> = {};
            for (const col of statusCols) rInitPer[col] = { completedBy: myEmail || '', completedAt: rToday };
            setRegionPerColCompletion(rInitPer);
            setRegionBulkTab('update');
            setRegionBulkModal(true);
        };
    }, [mapping?.status_columns, selectedRegionPoints, setRegionBulkModal, setRegionBulkSelections]);

    // ── Download drawing with plotted markers + legend (web only) ──────────
    const downloadDrawingWithLegend = React.useCallback(async () => {
        if (!selectedDrawing || Platform.OS !== 'web') return;
        const imgUrl = uploadApi.getDrawingImageUrl(selectedDrawing.id);
        try {
            // Reuse cached image element for the same drawing to avoid a network round-trip
            // on every button press.  Only fetch fresh (with CORS cache-bust) on first load
            // or when the selected drawing changes.
            let img: HTMLImageElement;
            const cacheKey = `${selectedDrawing.id}::${drawingImgCacheBustRef.current}`;
            if (imgCacheRef.current?.key === cacheKey) {
                img = imgCacheRef.current.el;
            } else {
                const corsUrl = imgUrl + (imgUrl.includes('?') ? '&' : '?') + '_cb=' + Date.now();
                img = await new Promise<HTMLImageElement>((resolve, reject) => {
                    const el = new (window as any).Image() as HTMLImageElement;
                    el.crossOrigin = 'anonymous';
                    el.onload = () => resolve(el);
                    el.onerror = () => reject(new Error('Image load failed — check the backend CORS config'));
                    el.src = corsUrl;
                });
                imgCacheRef.current = { key: cacheKey, el: img };
            }

            const W = selectedDrawing.width_px || img.naturalWidth;
            const H = selectedDrawing.height_px || img.naturalHeight;
            const canvas = document.createElement('canvas');
            canvas.width = W; canvas.height = H;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;

            // Draw base drawing image
            ctx.drawImage(img, 0, 0, W, H);

            // Scale dot/font size relative to drawing resolution
            const DOT_R = Math.max(6, Math.round(W / 300));
            const FONT_SZ = Math.max(9, Math.round(W / 180));

            // Determine which points are "visible" on screen right now:
            // — respects drawing filter (hierarchy/cascade) AND assignee filter
            const visibleSet = new Set(filteredDrawingPoints.map(pt => pt.id));
            const hasAssigneeFilter = !!(assigneeHighlightIds && assigneeHighlightIds.size > 0);
            const activePoints = mappedPoints.filter(pt => {
                if (!visibleSet.has(pt.id)) return false;
                if (hasAssigneeFilter && !assigneeHighlightIds!.has(pt.id)) return false;
                return true;
            });

            // Draw all marker dots — active ones full opacity, others dimmed
            const activeSet = new Set(activePoints.map(a => a.id));
            const allActive = activeSet.size === mappedPoints.length;
            for (const pt of mappedPoints) {
                const x = pt.canvas_x, y = pt.canvas_y;
                if (typeof x !== 'number' || typeof y !== 'number') continue;
                const isActive = allActive || activeSet.has(pt.id);
                ctx.globalAlpha = isActive ? 1 : 0.15;
                ctx.beginPath();
                ctx.arc(x, y, DOT_R, 0, Math.PI * 2);
                ctx.fillStyle = pt.color || '#94A3B8';
                ctx.fill();
                ctx.strokeStyle = 'rgba(255,255,255,0.75)';
                ctx.lineWidth = Math.max(1, DOT_R * 0.28);
                ctx.stroke();
                // Inner white core
                ctx.beginPath();
                ctx.arc(x, y, DOT_R * 0.35, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(255,255,255,0.88)';
                ctx.fill();
                // Label — only when labels are visible and point is active
                if (showLabels && isActive && pt.label) {
                    ctx.font = `600 ${FONT_SZ}px sans-serif`;
                    const tw = ctx.measureText(pt.label).width;
                    const lx = x + DOT_R + 3, ly = y - FONT_SZ * 0.45;
                    ctx.fillStyle = 'rgba(255,255,255,0.88)';
                    ctx.fillRect(lx - 2, ly - FONT_SZ * 0.85, tw + 6, FONT_SZ + 4);
                    ctx.fillStyle = '#1E3A8A';
                    ctx.fillText(pt.label, lx, ly + FONT_SZ * 0.2);
                }
            }
            ctx.globalAlpha = 1;

            // Build legend entries from status_colors, fall back to default 3 states
            const sc = mapping?.status_colors || {};
            const cols = mapping?.status_columns || [];
            const entries: { color: string; label: string }[] = [];
            for (const col of cols) { if (sc[col]) entries.push({ color: sc[col], label: col }); }
            if (!entries.length) {
                entries.push({ color: '#22C55E', label: 'Complete' });
                entries.push({ color: '#F59E0B', label: 'In Progress' });
                entries.push({ color: '#EF4444', label: 'Not Started' });
            }

            // Add filter note if any filter is active
            const isFiltered = activePoints.length < mappedPoints.length;
            const filterNote = isFiltered
                ? `Showing ${activePoints.length} / ${mappedPoints.length} assets`
                : null;

            // Legend layout
            const LP = Math.round(W * 0.012);
            const LF = Math.max(12, Math.round(W / 120));
            const LIH = LF + 12;
            const LDR = LF * 0.52;
            const LW = Math.round(LF * 15);
            const LH = LP * 2 + LF + 6 + entries.length * LIH + (filterNote ? LF + 6 : 0);
            const LX = LP * 2, LY = H - LH - LP * 2;

            // Helper: rounded rectangle path
            const drawRR = (rx: number, ry: number, rw: number, rh: number, r: number) => {
                ctx.beginPath();
                ctx.moveTo(rx + r, ry);
                ctx.lineTo(rx + rw - r, ry); ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + r);
                ctx.lineTo(rx + rw, ry + rh - r); ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - r, ry + rh);
                ctx.lineTo(rx + r, ry + rh); ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - r);
                ctx.lineTo(rx, ry + r); ctx.quadraticCurveTo(rx, ry, rx + r, ry);
                ctx.closePath();
            };

            // Legend background + border
            ctx.fillStyle = 'rgba(15,23,42,0.88)'; drawRR(LX, LY, LW, LH, 8); ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1; drawRR(LX, LY, LW, LH, 8); ctx.stroke();

            // Title
            ctx.font = `bold ${Math.round(LF * 0.82)}px sans-serif`;
            ctx.fillStyle = '#94A3B8';
            ctx.fillText('STATUS LEGEND', LX + LP, LY + LP + LF * 0.72);

            // Filter note line
            let itemsBaseY = LY + LP + LF + 6;
            if (filterNote) {
                ctx.font = `${Math.round(LF * 0.78)}px sans-serif`;
                ctx.fillStyle = '#38BDF8';
                ctx.fillText(filterNote, LX + LP, itemsBaseY + LF * 0.82);
                itemsBaseY += LF + 6;
            }

            // Items
            for (let i = 0; i < entries.length; i++) {
                const { color, label } = entries[i];
                const iy = itemsBaseY + i * LIH;
                ctx.beginPath();
                ctx.arc(LX + LP + LDR, iy + LDR, LDR, 0, Math.PI * 2);
                ctx.fillStyle = color; ctx.fill();
                ctx.font = `${LF}px sans-serif`;
                ctx.fillStyle = '#F1F5F9';
                ctx.fillText(label, LX + LP + LDR * 2 + 8, iy + LF * 0.82);
            }

            // Trigger PNG download
            canvas.toBlob((b) => {
                if (!b) return;
                const url = URL.createObjectURL(b);
                const a = document.createElement('a');
                a.href = url;
                const filterSuffix = isFiltered ? `_filtered_${activePoints.length}` : '';
                a.download = `${(selectedDrawing.original_filename || 'drawing').replace(/\.[^/.]+$/, '')}${filterSuffix}_with_legend.png`;
                document.body.appendChild(a); a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }, 'image/png');
        } catch (err: any) {
            if (typeof window !== 'undefined') window.alert('Download failed: ' + (err?.message || String(err)));
        }
    }, [selectedDrawing, mappedPoints, mapping, filteredDrawingPoints, assigneeHighlightIds, showLabels]);

    const openDrawingBulkModal = useMemo(() => {
        return () => {
            const statusCols = mapping?.status_columns || [];
            const today = new Date().toISOString().slice(0, 10);
            const initial: Record<string, string> = {};
            for (const col of statusCols) {
                const allFilled = filteredDrawingPoints.length > 0
                    ? filteredDrawingPoints.every((pt) => {
                        const v = pt.data?.[col];
                        return v != null && String(v).trim() !== '';
                    })
                    : false;
                // Match region-bulk UX for filter-bulk:
                // if ALL filtered assets already have this stage done, preselect Done
                initial[col] = allFilled ? today : '__keep__';
            }
            setDrawingBulkSelections(initial);
            const today2 = new Date().toISOString().slice(0, 10);
            const initPer: Record<string, { completedBy: string; completedAt: string }> = {};
            for (const col of statusCols) initPer[col] = { completedBy: myEmail || '', completedAt: today2 };
            setDrawingPerColCompletion(initPer);
            setDrawingBulkTab('update');
            setDrawingBulkModal(true);
        };
    }, [mapping?.status_columns, filteredDrawingPoints, setDrawingBulkModal, setDrawingBulkSelections]);

    // ── Stage task assignment (bulk/region) ──
    const [assignModal, setAssignModal] = React.useState(false);
    const [assignAssetIds, setAssignAssetIds] = React.useState<string[]>([]);
    const [members, setMembers] = React.useState<ProjectMemberDetail[]>([]);
    const [membersLoading, setMembersLoading] = React.useState(false);
    const [assignStatusCols, setAssignStatusCols] = React.useState<Set<string>>(new Set());
    const [assignAssignee, setAssignAssignee] = React.useState<string>('');
    const [assignAssignDate, setAssignAssignDate] = React.useState<string>('');
    const [assignDueDate, setAssignDueDate] = React.useState<string>('');
    const [assignNote, setAssignNote] = React.useState<string>('');
    const [assignSaving, setAssignSaving] = React.useState(false);
    const [showDuePicker, setShowDuePicker] = React.useState(false);
    const [showAssignPicker, setShowAssignPicker] = React.useState(false);
    const webDateRef = useRef<any>(null);
    const webAssignDateRef = useRef<any>(null);
    const [assigneePickerOpen, setAssigneePickerOpen] = React.useState(false);
    const [assignAllAssets, setAssignAllAssets] = React.useState(false);
    const [dropdownSearch, setDropdownSearch] = React.useState('');
    const [drawingPagePickerOpen, setDrawingPagePickerOpen] = React.useState(false);
    const [drawingPageSearch, setDrawingPageSearch] = React.useState('');

    const getDrawingLabel = (d: Drawing) =>
        drawingIdToPageName[d.id] || d.floor_name || d.original_filename;

    const switchDrawingPage = (d: Drawing) => {
        setPageLoading(true);
        setSelectedDrawing(d);
        setMappedPoints([]);
        setSelectedMapPoint(null);
        if (setPopupPos) setPopupPos(null);
        setDrawingPagePickerOpen(false);
        setDrawingPageSearch('');
        // Mapped points + hierarchy reload via parent useEffect on selectedDrawing.id
    };

    const [drawingPerColCompletion, setDrawingPerColCompletion] = React.useState<Record<string, { completedBy: string; completedAt: string }>>({});
    const [regionPerColCompletion, setRegionPerColCompletion] = React.useState<Record<string, { completedBy: string; completedAt: string }>>({}); 
    const [drawingBulkTab, setDrawingBulkTab] = React.useState<BulkModalTab>('update');
    const [regionBulkTab, setRegionBulkTab] = React.useState<BulkModalTab>('update');
    const [drawingBulkExcludedIds, setDrawingBulkExcludedIds] = React.useState<Set<string>>(new Set());

    const drawingBulkTargets = useMemo(
        () => filteredDrawingPoints.filter((pt) => !drawingBulkExcludedIds.has(pt.id)),
        [filteredDrawingPoints, drawingBulkExcludedIds],
    );

    const removeFromDrawingBulk = (id: string) => {
        setDrawingBulkExcludedIds((prev) => {
            const next = new Set(prev);
            next.add(id);
            const remaining = filteredDrawingPoints.filter((pt) => !next.has(pt.id)).length;
            if (remaining === 0) setDrawingBulkModal(false);
            return next;
        });
    };

    const removeFromRegionBulk = (id: string) => {
        setRegionSelectedIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            if (next.size === 0) setRegionBulkModal(false);
            return next;
        });
    };

    const drawingBulkAssetItems = useMemo(
        () =>
            drawingBulkTargets.map((pt) => ({
                id: pt.id,
                label: String(pt.label || pt.id),
                subtitle: getLocationLabel(pt),
                dotColor: pt.color || '#94A3B8',
                coordX: pt.canvas_x,
                coordY: pt.canvas_y,
            })),
        [drawingBulkTargets, getLocationLabel],
    );

    const drawingBulkOpenRef = useRef(false);
    useEffect(() => {
        if (drawingBulkModal && !drawingBulkOpenRef.current) {
            setDrawingBulkExcludedIds(new Set());
        }
        drawingBulkOpenRef.current = drawingBulkModal;
    }, [drawingBulkModal]);

    // Tasks assigned to current user (for quick visibility on drawing dots)
    const [myStageTasks, setMyStageTasks] = React.useState<StageTask[]>([]);
    useEffect(() => {
        if (!projectId) return;
        let active = true;
        assetApi.listMyStageTasks(projectId as string)
            .then((res: any) => { if (active) setMyStageTasks(res.data || []); })
            .catch(() => { if (active) setMyStageTasks([]); });
        return () => { active = false; };
    }, [projectId]);

    const myTaskAssetIds = useMemo(() => {
        const s = new Set<string>();
        for (const t of myStageTasks) for (const aid of (t.asset_ids || [])) s.add(aid);
        return s;
    }, [myStageTasks]);

    // All stage tasks for admin (to show assigned counts in bulk modals)
    const [allStageTasks, setAllStageTasks] = React.useState<StageTask[]>([]);
    useEffect(() => {
        if (!projectId || !canAssignTasks) return;
        let active = true;
        assetApi.listStageTasks(projectId as string)
            .then((res: any) => { if (active) setAllStageTasks(res.data || []); })
            .catch(() => { if (active) setAllStageTasks([]); });
        return () => { active = false; };
    }, [projectId, canAssignTasks]);

    // Map: status_column -> Set of asset_ids that have a task assigned
    const assignedByCol = useMemo(() => {
        const m = new Map<string, Set<string>>();
        for (const t of allStageTasks) {
            if (!t.status_column) continue;
            if (!m.has(t.status_column)) m.set(t.status_column, new Set());
            for (const aid of (t.asset_ids || [])) m.get(t.status_column)!.add(aid);
        }
        return m;
    }, [allStageTasks]);

    useEffect(() => {
        if (!canAssignTasks) return;
        if (!assignModal) return;
        if (!projectId) return;
        let active = true;
        setMembersLoading(true);
        projectApi.members(projectId as string)
            .then((res) => {
                if (!active) return;
                setMembers(res.data || []);
            })
            .catch(() => {
                if (!active) return;
                setMembers([]);
            })
            .finally(() => {
                if (!active) return;
                setMembersLoading(false);
            });
        return () => { active = false; };
    }, [assignModal, projectId, canAssignTasks]);

    const openAssignModalFor = (assetIds: string[]) => {
        const sc0 = (mapping?.status_columns || [])[0] || '';
        setAssignAssetIds(assetIds);
        setAssignStatusCols(sc0 ? new Set([sc0]) : new Set());
        setAssignAssignee('');
        setAssignAssignDate('');
        setAssignDueDate('');
        setAssignNote('');
        setAssignAllAssets(false);
        setAssignModal(true);
    };

    const handleAssignSave = async () => {
        if (!projectId) return;
        if (!assignStatusCols || assignStatusCols.size === 0) return;
        const targetIds = assignAllAssets ? (allAssetIds || []) : assignAssetIds;
        if (!targetIds.length) return;
        setAssignSaving(true);
        try {
            const base: any = {
                asset_ids: targetIds,
                assigned_to_email: assignAssignee || undefined,
                assign_date: assignAssignDate ? new Date(assignAssignDate).toISOString() : undefined,
                due_date: assignDueDate ? new Date(assignDueDate).toISOString() : undefined,
                note: assignNote?.trim() ? assignNote.trim() : undefined,
            };
            for (const col of Array.from(assignStatusCols)) {
                await assetApi.createStageTask(projectId as string, { ...base, status_column: col });
            }
            setAssignModal(false);
        } finally {
            setAssignSaving(false);
        }
    };

    // When selection changes, scroll the hierarchy tree to reveal the selected asset row.
    useEffect(() => {
        if (drawingLeftTab !== 'hierarchy') return;
        if (!selectedAssetId) return;
        if (lastScrolledAssetId.current === selectedAssetId) return;

        // Defer to let forcedOpenKeys expand the tree nodes first.
        const t = setTimeout(() => {
            if (Platform.OS === 'web') {
                // On web use the DOM scrollIntoView — reliable, no measureLayout needed.
                const el = document.getElementById(`tree-row-${selectedAssetId}`);
                if (el) {
                    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
                    lastScrolledAssetId.current = selectedAssetId;
                }
            } else {
                // Native: measure via stored __rowRef.
                const sv: any = treeScrollRef.current as any;
                const inner = sv?.getInnerViewNode?.() ?? sv;
                const handle = inner ? findNodeHandle(inner) : null;
                if (!handle) return;

                const findRef = (nodes: any[]): any | null => {
                    for (const n of nodes) {
                        if (n?.type === 'asset' && n?.asset_id === selectedAssetId) return n.__rowRef ?? null;
                        if (Array.isArray(n?.children)) { const h = findRef(n.children); if (h) return h; }
                    }
                    return null;
                };
                const rowRef = findRef(tree as any);
                if (!rowRef?.measureLayout) return;
                rowRef.measureLayout(
                    handle,
                    (_x: number, y: number) => {
                        treeScrollRef.current?.scrollTo({ y: Math.max(y - 120, 0), animated: true });
                        lastScrolledAssetId.current = selectedAssetId;
                    },
                    () => { }
                );
            }
        }, 80);

        return () => clearTimeout(t);
    }, [drawingLeftTab, selectedAssetId, hierarchyAncestorKeys]);

    return (
        <>
            {/* LEFT PANEL: Hierarchy + Filter tabs */}
            {!hideLeftPanel && (
            <View style={[styles.leftPanel, !IS_WIDE && styles.leftPanelMobile]}>
                {/* Tab toggle strip */}
                <View style={{ flexDirection: 'row', margin: 8, marginBottom: 0, backgroundColor: '#0F172A', borderRadius: 8, padding: 3, gap: 2 }}>
                    {(['hierarchy', 'filter'] as const).map(tab => {
                        const isActive = drawingLeftTab === tab;
                        return (
                            <TouchableOpacity
                                key={tab}
                                onPress={() => setDrawingLeftTab(tab)}
                                style={{
                                    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
                                    paddingVertical: 7, borderRadius: 6,
                                    backgroundColor: isActive ? '#1E293B' : 'transparent',
                                }}
                            >
                                <Ionicons
                                    name={tab === 'hierarchy' ? 'git-branch-outline' : 'funnel-outline'}
                                    size={13}
                                    color={isActive ? (tab === 'hierarchy' ? '#818CF8' : '#F59E0B') : '#475569'}
                                />
                                <Text style={{ fontSize: 12, fontWeight: '700', color: isActive ? (tab === 'hierarchy' ? '#818CF8' : '#F59E0B') : '#475569' }}>
                                    {tab === 'hierarchy' ? 'Hierarchy' : 'Filter'}
                                </Text>
                                {tab === 'filter' && hasDrawingFilter && (
                                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#F59E0B' }} />
                                )}
                            </TouchableOpacity>
                        );
                    })}
                </View>

                {/* HIERARCHY TAB */}
                {drawingLeftTab === 'hierarchy' && (
                    <>
                    {/* Focus-mode banner — visible when a single asset is isolated */}
                    {focusedAssetId && onClearHierarchyFocus && (
                        <View style={{
                            margin: 8, marginBottom: 4,
                            backgroundColor: '#1E293B',
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: '#818CF8',
                            overflow: 'hidden',
                        }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7, gap: 6 }}>
                                <Ionicons name="eye-outline" size={13} color="#818CF8" />
                                <Text style={{ color: '#A5B4FC', fontSize: 11, fontWeight: '700', flex: 1 }}>
                                    Focusing 1 asset
                                </Text>
                            </View>
                            <TouchableOpacity
                                onPress={onClearHierarchyFocus}
                                style={{
                                    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
                                    paddingVertical: 7, backgroundColor: '#0F172A',
                                }}
                            >
                                <Ionicons name="layers-outline" size={13} color="#94A3B8" />
                                <Text style={{ color: '#94A3B8', fontSize: 11, fontWeight: '600' }}>Show All Assets</Text>
                            </TouchableOpacity>
                        </View>
                    )}
                    <ScrollView ref={treeScrollRef} style={styles.treeScroll} showsVerticalScrollIndicator={false}>
                        {hierarchyLoading ? (
                            <View style={styles.emptyPanel}>
                                <ActivityIndicator size="large" color="#818CF8" />
                                <Text style={[styles.emptyText, { marginTop: 14 }]}>Loading hierarchy…</Text>
                            </View>
                        ) : tree.length === 0 ? (
                            <View style={styles.emptyPanel}>
                                <Ionicons
                                    name={hierarchyHasData ? 'document-outline' : 'cloud-upload-outline'}
                                    size={40}
                                    color="#334155"
                                />
                                <Text style={styles.emptyText}>
                                    {hierarchyHasData
                                        ? 'No assets on this drawing page'
                                        : 'Upload data to populate'}
                                </Text>
                            </View>
                        ) : tree.map(node => (
                            <TreeItem
                                key={node.key}
                                node={node}
                                onSelectAsset={onHierarchySelectAsset ?? handleSelectAsset}
                                selectedAssetId={selectedAssetId}
                                forcedOpenKeys={hierarchyAncestorKeys}
                                onBranchContextMenu={onApplyHierarchyBranchFilter ? (pathLabels, position) => {
                                    setHierarchyContextMenu({ ...position, pathLabels });
                                } : undefined}
                            />
                        ))}
                    </ScrollView>
                    {Platform.OS === 'web' && onApplyHierarchyBranchFilter && (
                        <View style={{ paddingHorizontal: 10, paddingVertical: 7, borderTopWidth: 1, borderTopColor: '#1E293B' }}>
                            <Text style={{ fontSize: 10, color: '#475569', textAlign: 'center' }}>
                                Right-click a group to filter the canvas
                            </Text>
                        </View>
                    )}
                    </>
                )}

                {/* FILTER TAB */}
                {drawingLeftTab === 'filter' && (
                    <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 8, paddingBottom: 16 }}>
                        {(mapping?.hierarchy_columns || []).length === 0 ? (
                            <View style={styles.emptyPanel}>
                                <Ionicons name="alert-circle-outline" size={32} color="#334155" />
                                <Text style={styles.emptyText}>No hierarchy configured</Text>
                            </View>
                        ) : (
                            <>
                                {hasDrawingFilter && (
                                    <TouchableOpacity
                                        onPress={() => setDrawingFilter({})}
                                        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginBottom: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: '#1E293B', borderWidth: 1, borderColor: '#334155' }}
                                    >
                                        <Ionicons name="close-circle-outline" size={13} color="#94A3B8" />
                                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '600' }}>Clear all filters</Text>
                                    </TouchableOpacity>
                                )}

                                {(mapping?.hierarchy_columns || []).map((col, idx) => {
                                    const levelColors = ['#818CF8', '#34D399', '#F59E0B', '#3B82F6', '#A78BFA', '#EC4899', '#14B8A6'];
                                    const options = getDrawingLevelOptions(idx);
                                    const selected = drawingFilter[col] || [];
                                    const hasSelection = selected.length > 0;
                                    const dotColor = levelColors[idx % levelColors.length];
                                    const selectionLabel = selected.length === 0
                                        ? 'All'
                                        : selected.length === 1
                                        ? selected[0]
                                        : `${selected.length} selected`;
                                    return (
                                        <View key={col} style={{ marginBottom: 8 }}>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                                                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dotColor, marginRight: 6 }} />
                                                <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, flex: 1 }} numberOfLines={1}>{col}</Text>
                                                {hasSelection && (
                                                    <TouchableOpacity onPress={() => setDrawingFilterLevel(col, '', idx)}>
                                                        <Ionicons name="close-circle" size={14} color="#475569" />
                                                    </TouchableOpacity>
                                                )}
                                            </View>
                                            <TouchableOpacity
                                                disabled={options.length === 0}
                                                style={{
                                                    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                                                    backgroundColor: hasSelection ? '#1E3A5F' : '#111827',
                                                    borderWidth: 1, borderColor: hasSelection ? dotColor : '#1E293B',
                                                    borderRadius: 7, paddingHorizontal: 10, paddingVertical: 8,
                                                    opacity: options.length === 0 ? 0.35 : 1,
                                                }}
                                                onPress={() => setDrawingFilterDropdown({ levelKey: col, options, label: col })}
                                            >
                                                <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, color: hasSelection ? '#BFDBFE' : '#475569', fontStyle: hasSelection ? 'normal' : 'italic' }}>
                                                    {selectionLabel}
                                                </Text>
                                                <Ionicons name="chevron-down" size={13} color={hasSelection ? '#60A5FA' : '#334155'} />
                                            </TouchableOpacity>
                                        </View>
                                    );
                                })}

                                {/* Assignee highlight */}
                                {assigneeOptions && assigneeOptions.length > 0 && setAssigneeEmail && (
                                    <View style={{ marginTop: 8, marginBottom: 10 }}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                                            <Ionicons name="people-outline" size={13} color="#475569" />
                                            <Text style={{ marginLeft: 6, fontSize: 10, color: '#64748B', fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, flex: 1 }}>
                                                Assignee highlight
                                            </Text>
                                            {!!assigneeEmail && canViewAllAssignments && (
                                                <TouchableOpacity onPress={() => setAssigneeEmail(null)}>
                                                    <Ionicons name="close-circle" size={14} color="#475569" />
                                                </TouchableOpacity>
                                            )}
                                        </View>
                                        <TouchableOpacity
                                            onPress={() => setAssigneePickerOpen(true)}
                                            style={{
                                                flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                                                backgroundColor: assigneeEmail ? '#1E3A5F' : '#111827',
                                                borderWidth: 1, borderColor: assigneeEmail ? '#38BDF8' : '#1E293B',
                                                borderRadius: 7, paddingHorizontal: 10, paddingVertical: 8,
                                            }}
                                        >
                                            <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, color: assigneeEmail ? '#BFDBFE' : '#475569', fontStyle: assigneeEmail ? 'normal' : 'italic' }}>
                                                {assigneeEmail ? (assigneeOptions.find(o => o.email === assigneeEmail)?.label || assigneeEmail) : 'All'}
                                            </Text>
                                            <Ionicons name="chevron-down" size={13} color={assigneeEmail ? '#7DD3FC' : '#334155'} />
                                        </TouchableOpacity>

                                        {!!assigneeEmail && setAssigneeTaskStatus && (
                                            <View style={{ marginTop: 8, flexDirection: 'row', borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#1E293B' }}>
                                                {([
                                                    { key: 'unfinished', label: 'Unfinished' },
                                                    { key: 'finished', label: 'Finished' },
                                                    { key: 'all', label: 'All' },
                                                ] as const).map((opt) => {
                                                    const active = assigneeTaskStatus === opt.key;
                                                    return (
                                                        <TouchableOpacity
                                                            key={opt.key}
                                                            onPress={() => setAssigneeTaskStatus(opt.key)}
                                                            style={{
                                                                flex: 1,
                                                                paddingVertical: 8,
                                                                alignItems: 'center',
                                                                backgroundColor: active ? '#1E3A5F' : '#0B1220',
                                                                borderRightWidth: opt.key === 'all' ? 0 : 1,
                                                                borderRightColor: '#111827',
                                                            }}
                                                        >
                                                            <Text style={{ fontSize: 11, fontWeight: '900', color: active ? '#BFDBFE' : '#64748B' }}>
                                                                {opt.label}
                                                            </Text>
                                                        </TouchableOpacity>
                                                    );
                                                })}
                                            </View>
                                        )}

                                        {!!assigneeEmail && assigneePages && assigneePages.length > 0 && onAssigneePagePress && (
                                            <View style={{ marginTop: 10, backgroundColor: '#0B1220', borderRadius: 10, borderWidth: 1, borderColor: '#1E293B', overflow: 'hidden' }}>
                                                <View style={{ paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#111827', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                                    <Ionicons name="documents-outline" size={14} color="#94A3B8" />
                                                    <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800' }}>Pages</Text>
                                                </View>
                                                {assigneePages.slice(0, 12).map((p) => {
                                                    const isExpanded = expandedPageId === p.drawing_id;
                                                    const pageAssets = assigneePageAssets?.get(p.drawing_id) || [];
                                                    return (
                                                        <View key={p.drawing_id} style={{ borderBottomWidth: 1, borderBottomColor: '#111827' }}>
                                                            {/* Page row */}
                                                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                                                <TouchableOpacity
                                                                    onPress={() => onAssigneePagePress(p.drawing_id)}
                                                                    style={{ flex: 1, paddingHorizontal: 10, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                                                                >
                                                                    <Ionicons name="document-text-outline" size={14} color="#60A5FA" />
                                                                    <Text style={{ flex: 1, fontSize: 12, color: '#E2E8F0', fontWeight: '700' }} numberOfLines={1}>{p.label}</Text>
                                                                    {!!p.min_due && (
                                                                        <View style={{ backgroundColor: '#0B1220', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, borderWidth: 1, borderColor: '#334155' }}>
                                                                            <Text style={{ fontSize: 11, color: '#FDBA74', fontWeight: '900' }}>{p.min_due}</Text>
                                                                        </View>
                                                                    )}
                                                                    <View style={{ backgroundColor: '#111827', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, borderWidth: 1, borderColor: '#1F2937' }}>
                                                                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800' }}>{p.count}</Text>
                                                                    </View>
                                                                </TouchableOpacity>
                                                                {pageAssets.length > 0 && (
                                                                    <TouchableOpacity
                                                                        onPress={() => setExpandedPageId(isExpanded ? null : p.drawing_id)}
                                                                        style={{ paddingHorizontal: 10, paddingVertical: 10 }}
                                                                    >
                                                                        <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={14} color="#64748B" />
                                                                    </TouchableOpacity>
                                                                )}
                                                            </View>
                                                            {/* Asset dropdown */}
                                                            {isExpanded && pageAssets.length > 0 && (
                                                                <ScrollView style={{ maxHeight: 220, backgroundColor: '#060D18' }} nestedScrollEnabled>
                                                                    {pageAssets.map((asset) => (
                                                                        <View key={asset.id} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 7, borderTopWidth: 1, borderTopColor: '#0F172A', gap: 8 }}>
                                                                            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: '#334155' }} />
                                                                            <Text style={{ flex: 1, fontSize: 11, color: '#CBD5E1', fontWeight: '600' }} numberOfLines={1}>{asset.label}</Text>
                                                                            {asset.due ? (
                                                                                <View style={{ backgroundColor: '#1C1007', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, borderWidth: 1, borderColor: '#92400E' }}>
                                                                                    <Text style={{ fontSize: 10, color: '#FBB757', fontWeight: '800' }}>{asset.due}</Text>
                                                                                </View>
                                                                            ) : (
                                                                                <Text style={{ fontSize: 10, color: '#334155' }}>—</Text>
                                                                            )}
                                                                        </View>
                                                                    ))}
                                                                </ScrollView>
                                                            )}
                                                        </View>
                                                    );
                                                })}
                                                {assigneePages.length > 12 && (
                                                    <View style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
                                                        <Text style={{ fontSize: 11, color: '#64748B' }}>Showing first 12 pages</Text>
                                                    </View>
                                                )}
                                            </View>
                                        )}
                                    </View>
                                )}

                                {/* Filter view mode */}
                                {(hasDrawingFilter || hasFocusFilter || canvasFilterActive) && setDrawingFilterViewMode && (
                                    <View style={{ marginBottom: 10 }}>
                                        <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
                                            Filter behaviour
                                        </Text>
                                        <View style={{ flexDirection: 'row', borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#1E293B' }}>
                                            {([
                                                { key: 'filter-only' as const, label: 'Filter only' },
                                                { key: 'zoom-to-area' as const, label: 'Zoom to area' },
                                            ]).map((opt, idx, arr) => {
                                                const active = drawingFilterViewMode === opt.key;
                                                return (
                                                    <TouchableOpacity
                                                        key={opt.key}
                                                        onPress={() => setDrawingFilterViewMode(opt.key)}
                                                        style={{
                                                            flex: 1,
                                                            paddingVertical: 8,
                                                            alignItems: 'center',
                                                            backgroundColor: active ? '#1E3A5F' : '#0B1220',
                                                            borderRightWidth: idx < arr.length - 1 ? 1 : 0,
                                                            borderRightColor: '#111827',
                                                        }}
                                                    >
                                                        <Text style={{ fontSize: 11, fontWeight: '800', color: active ? '#BFDBFE' : '#64748B' }}>
                                                            {opt.label}
                                                        </Text>
                                                    </TouchableOpacity>
                                                );
                                            })}
                                        </View>
                                    </View>
                                )}

                                {/* Stats row */}
                                <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 10, backgroundColor: '#111827', borderRadius: 7, borderWidth: 1, borderColor: '#1E293B', marginTop: 4, marginBottom: 10, gap: 6 }}>
                                    <Ionicons name="locate-outline" size={12} color="#475569" />
                                    <Text style={{ fontSize: 12, color: '#64748B', flex: 1 }}>
                                        <Text style={{ color: '#F1F5F9', fontWeight: '700' }}>{filteredDrawingPoints.length}</Text>
                                        {' / '}
                                        <Text style={{ color: '#94A3B8' }}>{mappedPoints.length}</Text>
                                        {' dots'}
                                    </Text>
                                    {hasDrawingFilter && (
                                        <View style={{ backgroundColor: '#1E3A5F', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 }}>
                                            <Text style={{ fontSize: 9, color: '#60A5FA', fontWeight: '700' }}>FILTERED</Text>
                                        </View>
                                    )}
                                </View>

                                {/* Bulk Update button */}
                                <TouchableOpacity
                                    disabled={filteredDrawingPoints.length === 0 || (mapping?.status_columns || []).length === 0}
                                    style={{
                                        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
                                        backgroundColor: filteredDrawingPoints.length > 0 && (mapping?.status_columns || []).length > 0 ? '#D97706' : '#1E293B',
                                        borderRadius: 8, paddingVertical: 11, borderWidth: 1,
                                        borderColor: filteredDrawingPoints.length > 0 && (mapping?.status_columns || []).length > 0 ? '#B45309' : '#334155',
                                        opacity: (filteredDrawingPoints.length === 0 || (mapping?.status_columns || []).length === 0) ? 0.4 : 1,
                                    }}
                                    onPress={openDrawingBulkModal}
                                >
                                    <Ionicons name="flash" size={14} color={filteredDrawingPoints.length > 0 && (mapping?.status_columns || []).length > 0 ? '#FFF' : '#475569'} />
                                    <Text style={{ fontSize: 13, fontWeight: '700', color: filteredDrawingPoints.length > 0 && (mapping?.status_columns || []).length > 0 ? '#FFF' : '#475569' }}>
                                        Bulk Update ({filteredDrawingPoints.length})
                                    </Text>
                                </TouchableOpacity>
                            </>
                        )}
                    </ScrollView>
                )}
            </View>
            )}

            {/* MIDDLE PANEL: Drawing Viewer */}
            <View style={styles.middlePanel}>
                <View style={styles.panelHeader}>
                    <Ionicons name="map-outline" size={18} color="#3B82F6" />
                    <Text style={styles.panelTitle}>Drawing Viewer</Text>
                    {selectedDrawing && (
                        <Text style={styles.drawingName} numberOfLines={1}>
                            {drawingIdToPageName[selectedDrawing.id] || selectedDrawing.floor_name || selectedDrawing.original_filename}
                            {drawings.length > 1 && (
                                <Text style={{ color: '#64748B' }}>
                                    {` (${drawings.findIndex((d) => d.id === selectedDrawing.id) + 1} of ${drawings.length})`}
                                </Text>
                            )}
                        </Text>
                    )}

                    {/* Right-side controls: page picker + download */}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
                        {drawings.length > 1 && selectedDrawing && (() => {
                            const ci = drawings.findIndex((d) => d.id === selectedDrawing.id);
                            const hasPrev = ci > 0;
                            const hasNext = ci < drawings.length - 1;
                            return (
                                <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#1E293B', borderRadius: 7, borderWidth: 1, borderColor: '#334155', overflow: 'hidden' }}>
                                    <TouchableOpacity
                                        disabled={!hasPrev}
                                        onPress={() => hasPrev && switchDrawingPage(drawings[ci - 1])}
                                        style={{ paddingHorizontal: 8, paddingVertical: 5, opacity: hasPrev ? 1 : 0.3 }}
                                    >
                                        <Ionicons name="chevron-back" size={15} color="#94A3B8" />
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        onPress={() => setDrawingPagePickerOpen(true)}
                                        style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 5, borderLeftWidth: 1, borderRightWidth: 1, borderColor: '#334155' }}
                                    >
                                        <Ionicons name="document-outline" size={13} color="#60A5FA" />
                                        <Text style={{ fontSize: 12, color: '#E2E8F0', fontWeight: '700' }}>
                                            {ci + 1} / {drawings.length}
                                        </Text>
                                        <Ionicons name="chevron-down" size={13} color="#64748B" />
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        disabled={!hasNext}
                                        onPress={() => hasNext && switchDrawingPage(drawings[ci + 1])}
                                        style={{ paddingHorizontal: 8, paddingVertical: 5, opacity: hasNext ? 1 : 0.3 }}
                                    >
                                        <Ionicons name="chevron-forward" size={15} color="#94A3B8" />
                                    </TouchableOpacity>
                                </View>
                            );
                        })()}
                        {/* Label visibility toggle */}
                        {selectedDrawing && (
                            <TouchableOpacity
                                onPress={() => setShowLabels(v => !v)}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: showLabels ? '#1E293B' : '#0F172A', borderRadius: 7, borderWidth: 1, borderColor: showLabels ? '#334155' : '#475569' }}
                            >
                                <Ionicons name={showLabels ? 'pricetag-outline' : 'pricetag'} size={15} color={showLabels ? '#94A3B8' : '#38BDF8'} />
                                <Text style={{ fontSize: 12, color: showLabels ? '#94A3B8' : '#38BDF8', fontWeight: '700' }}>
                                    {showLabels ? 'Hide Labels' : 'Show Labels'}
                                </Text>
                            </TouchableOpacity>
                        )}
                        {selectedDrawing && Platform.OS === 'web' && (
                            <TouchableOpacity
                                onPress={downloadDrawingWithLegend}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: '#1E293B', borderRadius: 7, borderWidth: 1, borderColor: '#334155' }}
                            >
                                <Ionicons name="download-outline" size={15} color="#818CF8" />
                                <Text style={{ fontSize: 12, color: '#818CF8', fontWeight: '700' }}>Download with Legend</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                </View>

                <View 
                    style={styles.drawingArea} 
                    onLayout={(e) => setDrawingAreaLayout({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
                    {...(Platform.OS === 'web'
                        ? ({
                              onWheel: (e: any) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const delta = e?.deltaY || e?.wheelDelta || 0;
                                  if (Math.abs(delta) > 0) {
                                      if (delta < 0) {
                                          handleZoomIn();
                                      } else {
                                          handleZoomOut();
                                      }
                                  }
                              },
                          } as any)
                        : {})}
                >
                    {selectedDrawing ? (
                        <View style={styles.drawingWrapper}>
                            <Animated.View
                                {...(!isPanMode ? {} : panResponder.panHandlers)}
                                style={[
                                    styles.drawingContainer,
                                    selectedDrawing.width_px
                                        ? { width: selectedDrawing.width_px, height: selectedDrawing.height_px }
                                        : { flex: 1 },
                                    { transform: [{ translateX: pan.x }, { translateY: pan.y }, { scale }] }
                                ]}
                            >
                                <Image
                                    source={{ uri: uploadApi.getDrawingImageUrl(selectedDrawing.id) }}
                                    style={styles.drawingImage}
                                    resizeMode="contain"
                                    onLoad={() => setPageLoading(false)}
                                    onError={() => setPageLoading(false)}
                                />
                                {filteredBounds && (
                                    <View
                                        style={{
                                            pointerEvents: 'none',
                                            position: 'absolute',
                                            left: filteredBounds.x,
                                            top: filteredBounds.y,
                                            width: filteredBounds.w,
                                            height: filteredBounds.h,
                                            borderWidth: 2,
                                            borderColor: '#0EA5E9',
                                            borderStyle: 'solid',
                                            backgroundColor: 'rgba(14,165,233,0.06)',
                                            borderRadius: 10,
                                            zIndex: 15,
                                        }}
                                    />
                                )}
                                {canvasRenderPoints.map(pt => (
                                    <MapDot
                                        key={pt.id}
                                        pt={pt}
                                        scaleValue={scaleValue}
                                        isActive={selectedMapPoint?.id === pt.id}
                                        isRegionSelected={regionSelectedIds.has(pt.id)}
                                        showLabel={showLabels}
                                        onPress={handleMapDotPress}
                                    />
                                ))}

                                {/* Selection shapes — canvas coords, pan/zoom with the drawing */}
                                {regionShapes.map((shape) => {
                                    if (shape.kind === 'lasso') {
                                        if (shape.points.length < 2 || !selectedDrawing?.width_px) return null;
                                        return (
                                            <View key={shape.id} style={{ pointerEvents: 'none', position: 'absolute', top: 0, left: 0, zIndex: 25 }}>
                                                <Svg
                                                    width={selectedDrawing.width_px}
                                                    height={selectedDrawing.height_px ?? selectedDrawing.width_px}
                                                    style={{ position: 'absolute', top: 0, left: 0 } as any}
                                                >
                                                    <Polygon
                                                        points={shape.points.map(p => `${p.x},${p.y}`).join(' ')}
                                                        fill="rgba(99,102,241,0.12)"
                                                        stroke="#6366F1"
                                                        strokeWidth={regionStroke}
                                                    />
                                                </Svg>
                                            </View>
                                        );
                                    }
                                    const isCircle = shape.kind === 'circle';
                                    return (
                                        <View
                                            key={shape.id}
                                            style={{
                                                pointerEvents: 'none',
                                                position: 'absolute',
                                                left: Math.min(shape.x1, shape.x2),
                                                top: Math.min(shape.y1, shape.y2),
                                                width: Math.abs(shape.x2 - shape.x1),
                                                height: Math.abs(shape.y2 - shape.y1),
                                                borderWidth: regionStroke,
                                                borderColor: isCircle ? '#F59E0B' : '#6366F1',
                                                borderStyle: 'solid',
                                                backgroundColor: isCircle ? 'rgba(245,158,11,0.12)' : 'rgba(99,102,241,0.12)',
                                                borderRadius: isCircle ? 99999 : 6 / scaleValue,
                                                zIndex: 25,
                                            }}
                                        />
                                    );
                                })}

                                {draftCanvasRect && (
                                    <View
                                        style={{
                                            pointerEvents: 'none',
                                            position: 'absolute',
                                            left: Math.min(draftCanvasRect.x1, draftCanvasRect.x2),
                                            top: Math.min(draftCanvasRect.y1, draftCanvasRect.y2),
                                            width: Math.abs(draftCanvasRect.x2 - draftCanvasRect.x1),
                                            height: Math.abs(draftCanvasRect.y2 - draftCanvasRect.y1),
                                            borderWidth: regionStroke,
                                            borderColor: regionTool === 'circle' ? '#F59E0B' : '#6366F1',
                                            borderStyle: 'dashed',
                                            backgroundColor: regionTool === 'circle' ? 'rgba(245,158,11,0.06)' : 'rgba(99,102,241,0.06)',
                                            borderRadius: regionTool === 'circle' ? 99999 : 6 / scaleValue,
                                            zIndex: 26,
                                        }}
                                    />
                                )}

                                {draftCanvasLasso && selectedDrawing?.width_px && (
                                    <View style={{ pointerEvents: 'none', position: 'absolute', top: 0, left: 0, zIndex: 26 }}>
                                        <Svg
                                            width={selectedDrawing.width_px}
                                            height={selectedDrawing.height_px ?? selectedDrawing.width_px}
                                            style={{ position: 'absolute', top: 0, left: 0 } as any}
                                        >
                                            <Polyline
                                                points={draftCanvasLasso.map(p => `${p.x},${p.y}`).join(' ')}
                                                fill="rgba(99,102,241,0.08)"
                                                stroke="#818CF8"
                                                strokeWidth={regionStroke}
                                                strokeDasharray={`${6 / scaleValue},${3 / scaleValue}`}
                                            />
                                        </Svg>
                                    </View>
                                )}
                            </Animated.View>

                            {/* Page-switch loading overlay */}
                            {pageLoading && (
                                <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 100, backgroundColor: 'rgba(15,23,42,0.55)', alignItems: 'center', justifyContent: 'center' } as any}>
                                    <ActivityIndicator size="large" color="#38BDF8" />
                                    <Text style={{ color: '#94A3B8', fontSize: 13, marginTop: 10 }}>Loading drawing…</Text>
                                </View>
                            )}

                            {/* Region select overlay — disabled while panning (tool or Space) */}
                            {isDrawMode && Platform.OS === 'web' && (
                                <View
                                    style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, cursor: 'crosshair', zIndex: 50 } as any}
                                    {...{ onMouseDown: handleRegionMouseDown, onMouseMove: handleRegionMouseMove, onMouseUp: handleRegionMouseUp }}
                                />
                            )}

                            {/* Floating Selection Action Card */}
                            {effectiveRegionIds.size > 0 && !regionBulkModal && (
                                <View style={{ pointerEvents: 'box-none', position: 'absolute', bottom: 20, left: 0, right: 0, alignItems: 'center', zIndex: 60 } as any}>
                                    <View style={{
                                        flexDirection: 'row', alignItems: 'center', gap: 0,
                                        backgroundColor: '#0F172A',
                                        borderRadius: 12, borderWidth: 1, borderColor: '#1E293B',
                                        ...shadow('#000', { width: 0, height: 4 }, 0.5, 12, 8),
                                        overflow: 'hidden',
                                    }}>
                                        <View style={{ paddingHorizontal: 14, paddingVertical: 12, borderRightWidth: 1, borderRightColor: '#1E293B' }}>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: regionTool === 'circle' ? '#F59E0B' : regionTool === 'lasso' ? '#34D399' : '#6366F1' }} />
                                                <Text style={{ fontSize: 13, color: '#F1F5F9', fontWeight: '700' }}>{effectiveRegionIds.size}</Text>
                                                <Text style={{ fontSize: 12, color: '#64748B' }}>assets{regionShapes.length > 1 ? ` · ${regionShapes.length} areas` : ''}</Text>
                                            </View>
                                        </View>
                                        {(mapping?.status_columns || []).length > 0 && (
                                            <TouchableOpacity
                                                style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#1E40AF', borderRightWidth: 1, borderRightColor: '#1E293B' }}
                                                onPress={openRegionBulkModal}
                                            >
                                                <Ionicons name="flash" size={15} color="#93C5FD" />
                                                <Text style={{ fontSize: 13, color: '#E0F2FE', fontWeight: '700' }}>Update Status</Text>
                                            </TouchableOpacity>
                                        )}
                                        <TouchableOpacity
                                            style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 14, paddingVertical: 12, borderRightWidth: 1, borderRightColor: '#1E293B' }}
                                            onPress={() => setRegionSelectedIds(new Set())}
                                        >
                                            <Ionicons name="eye-outline" size={15} color="#94A3B8" />
                                            <Text style={{ fontSize: 12, color: '#94A3B8' }}>View only</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity style={{ paddingHorizontal: 12, paddingVertical: 12 }} onPress={clearRegionSelect}>
                                            <Ionicons name="close" size={16} color="#475569" />
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            )}

                            {/* Floating tool palette — anchored top/bottom so it
                                never clips on short screens; vertically centered
                                via justifyContent. ScrollView preserves access to
                                every tool even when the drawing area is too short
                                to show the whole palette at once. */}
                            <View
                                style={{
                                    pointerEvents: 'box-none',
                                    position: 'absolute',
                                    right: 14,
                                    top: 12,
                                    bottom: 12,
                                    zIndex: 55,
                                    justifyContent: 'center',
                                    alignItems: 'flex-end',
                                } as any}
                            >
                                    <ScrollView
                                        showsVerticalScrollIndicator={false}
                                        contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
                                        style={{ maxHeight: '100%', flexGrow: 0 }}
                                    >
                                    <View style={{
                                        backgroundColor: '#0F172A',
                                        borderRadius: 14,
                                        borderWidth: 1,
                                        borderColor: '#1E293B',
                                        padding: 4,
                                        gap: 2,
                                        ...shadow('#000', { width: 0, height: 4 }, 0.5, 10, 8),
                                        alignItems: 'center',
                                    }}>
                                        {!viewerOnly && (
                                            <>
                                        {/* Pan — hold Space for temporary pan while a draw tool is active */}
                                        <TouchableOpacity
                                            onPress={() => { setRegionTool('pan'); cancelDraft(); }}
                                            style={{ width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: isPanMode ? '#1E3A5F' : 'transparent' }}
                                        >
                                            <Ionicons name="hand-left-outline" size={20} color={isPanMode ? '#60A5FA' : '#475569'} />
                                        </TouchableOpacity>
                                        <View style={{ width: 28, height: 1, backgroundColor: '#1E293B', marginVertical: 2 }} />
                                        {/* Rect select */}
                                        <TouchableOpacity
                                            onPress={() => { setRegionTool(prev => prev === 'rect' ? 'pan' : 'rect'); cancelDraft(); }}
                                            style={{ width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: regionTool === 'rect' ? '#1E1B4B' : 'transparent', borderWidth: regionTool === 'rect' ? 1 : 0, borderColor: '#6366F1' }}
                                        >
                                            <Ionicons name="square-outline" size={20} color={regionTool === 'rect' ? '#818CF8' : '#475569'} />
                                        </TouchableOpacity>
                                        {/* Circle select */}
                                        <TouchableOpacity
                                            onPress={() => { setRegionTool(prev => prev === 'circle' ? 'pan' : 'circle'); cancelDraft(); }}
                                            style={{ width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: regionTool === 'circle' ? '#1C1307' : 'transparent', borderWidth: regionTool === 'circle' ? 1 : 0, borderColor: '#F59E0B' }}
                                        >
                                            <Ionicons name="ellipse-outline" size={20} color={regionTool === 'circle' ? '#F59E0B' : '#475569'} />
                                        </TouchableOpacity>
                                        {/* Lasso/freehand select */}
                                        <TouchableOpacity
                                            onPress={() => { setRegionTool(prev => prev === 'lasso' ? 'pan' : 'lasso'); cancelDraft(); }}
                                            style={{ width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: regionTool === 'lasso' ? '#0B1C10' : 'transparent', borderWidth: regionTool === 'lasso' ? 1 : 0, borderColor: '#34D399' }}
                                        >
                                            <Ionicons name="pencil-outline" size={20} color={regionTool === 'lasso' ? '#34D399' : '#475569'} />
                                        </TouchableOpacity>
                                        <View style={{ width: 28, height: 1, backgroundColor: '#1E293B', marginVertical: 2 }} />
                                            </>
                                        )}
                                        {/* Zoom in */}
                                        <TouchableOpacity onPress={handleZoomIn} style={{ width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}>
                                            <Ionicons name="add" size={20} color="#475569" />
                                        </TouchableOpacity>
                                        {/* Zoom out */}
                                        <TouchableOpacity onPress={handleZoomOut} style={{ width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}>
                                            <Ionicons name="remove" size={20} color="#475569" />
                                        </TouchableOpacity>
                                        {/* Fit */}
                                        <TouchableOpacity
                                            onPress={() => {
                                                if (selectedDrawing?.width_px && selectedDrawing?.height_px && drawingAreaLayout) {
                                                    const s = Math.min(drawingAreaLayout.width / selectedDrawing.width_px, drawingAreaLayout.height / selectedDrawing.height_px) * 0.92;
                                                    Animated.spring(scale, { toValue: Math.max(0.005, s), useNativeDriver: false }).start();
                                                    Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
                                                }
                                            }}
                                            style={{ width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}
                                        >
                                            <Ionicons name="scan-outline" size={18} color="#475569" />
                                        </TouchableOpacity>
                                    </View>
                                    </ScrollView>
                                </View>
                        </View>
                    ) : (
                        <View style={styles.emptyDrawing}>
                            <Ionicons name="document-outline" size={64} color="#334155" />
                            <Text style={styles.emptyDrawingTitle}>No Drawing Loaded</Text>
                            <Text style={styles.emptyDrawingDesc}>Upload a PDF drawing to visualize asset locations</Text>
                            {!viewerOnly && (
                            <TouchableOpacity
                                style={styles.uploadDrawingBtn}
                                onPress={() => {
                                    // Upload can replace the underlying bitmap even if drawing id stays the same.
                                    // Bump cache-bust so the next download/export fetches fresh bytes.
                                    drawingImgCacheBustRef.current += 1;
                                    imgCacheRef.current = null;
                                    triggerPdfUpload();
                                }}
                            >
                                <Ionicons name="cloud-upload" size={20} color="#FFF" />
                                <Text style={styles.uploadDrawingBtnText}>Upload PDF Drawing</Text>
                            </TouchableOpacity>
                            )}
                        </View>
                    )}
                </View>
            </View>

            {/* ── Drawing page picker modal ── */}
            {drawingPagePickerOpen && (
                <Modal
                    transparent
                    animationType="fade"
                    visible
                    onRequestClose={() => {
                        setDrawingPagePickerOpen(false);
                        setDrawingPageSearch('');
                    }}
                >
                    <TouchableOpacity
                        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center' }}
                        activeOpacity={1}
                        onPress={() => {
                            setDrawingPagePickerOpen(false);
                            setDrawingPageSearch('');
                        }}
                    >
                        <View
                                style={{
                                    width: 420,
                                    maxWidth: '92%' as any,
                                    backgroundColor: '#1E293B',
                                    borderRadius: 14,
                                    borderWidth: 1,
                                    borderColor: '#334155',
                                    overflow: 'hidden',
                                    maxHeight: 480,
                                }}
                            >
                                <View
                                    style={{
                                        padding: 16,
                                        borderBottomWidth: 1,
                                        borderBottomColor: '#334155',
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                    }}
                                >
                                    <Ionicons name="layers-outline" size={18} color="#60A5FA" style={{ marginRight: 8 }} />
                                    <Text style={{ fontSize: 14, fontWeight: '700', color: '#F1F5F9', flex: 1 }}>
                                        Select drawing page
                                    </Text>
                                    <TouchableOpacity
                                        onPress={() => {
                                            setDrawingPagePickerOpen(false);
                                            setDrawingPageSearch('');
                                        }}
                                        style={{ padding: 4 }}
                                    >
                                        <Ionicons name="close" size={18} color="#64748B" />
                                    </TouchableOpacity>
                                </View>
                                {drawings.length > 6 && (
                                    <View
                                        style={{
                                            paddingHorizontal: 12,
                                            paddingVertical: 8,
                                            borderBottomWidth: 1,
                                            borderBottomColor: '#334155',
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 8,
                                            backgroundColor: '#0F172A',
                                        }}
                                    >
                                        <Ionicons name="search-outline" size={14} color="#475569" />
                                        <TextInput
                                            value={drawingPageSearch}
                                            onChangeText={setDrawingPageSearch}
                                            placeholder="Search pages…"
                                            placeholderTextColor="#475569"
                                            style={{ flex: 1, fontSize: 13, color: '#F1F5F9', paddingVertical: 0 }}
                                            autoFocus
                                        />
                                        {drawingPageSearch.length > 0 && (
                                            <TouchableOpacity onPress={() => setDrawingPageSearch('')}>
                                                <Ionicons name="close-circle" size={14} color="#475569" />
                                            </TouchableOpacity>
                                        )}
                                    </View>
                                )}
                                <ScrollView bounces={false} style={{ maxHeight: 360 }}>
                                    {drawings
                                        .filter((d) => {
                                            if (!drawingPageSearch.trim()) return true;
                                            const q = drawingPageSearch.toLowerCase();
                                            return getDrawingLabel(d).toLowerCase().includes(q);
                                        })
                                        .map((d) => {
                                            const isActive = selectedDrawing?.id === d.id;
                                            const label = getDrawingLabel(d);
                                            return (
                                                <TouchableOpacity
                                                    key={d.id}
                                                    style={{
                                                        paddingHorizontal: 16,
                                                        paddingVertical: 13,
                                                        borderBottomWidth: 1,
                                                        borderBottomColor: '#0F172A',
                                                        flexDirection: 'row',
                                                        alignItems: 'center',
                                                        gap: 10,
                                                        backgroundColor: isActive ? '#1E3A5F' : 'transparent',
                                                    }}
                                                    onPress={() => switchDrawingPage(d)}
                                                >
                                                    <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '700', width: 28 }}>
                                                        {drawings.findIndex((x) => x.id === d.id) + 1}.
                                                    </Text>
                                                    <Text
                                                        numberOfLines={2}
                                                        style={{
                                                            flex: 1,
                                                            fontSize: 13,
                                                            color: isActive ? '#BFDBFE' : '#CBD5E1',
                                                            fontWeight: isActive ? '700' : '500',
                                                        }}
                                                    >
                                                        {label}
                                                    </Text>
                                                    {isActive && (
                                                        <Ionicons name="checkmark-circle" size={18} color="#60A5FA" />
                                                    )}
                                                </TouchableOpacity>
                                            );
                                        })}
                                    {drawingPageSearch.trim().length > 0 &&
                                        drawings.filter((d) =>
                                            getDrawingLabel(d).toLowerCase().includes(drawingPageSearch.toLowerCase()),
                                        ).length === 0 && (
                                            <View style={{ padding: 16 }}>
                                                <Text style={{ fontSize: 13, color: '#475569', fontStyle: 'italic' }}>
                                                    No pages match "{drawingPageSearch}"
                                                </Text>
                                            </View>
                                        )}
                                </ScrollView>
                        </View>
                    </TouchableOpacity>
                </Modal>
            )}

            {/* ── Hierarchy right-click filter menu (web) ── */}
            {hierarchyContextMenu && Platform.OS === 'web' && (
                <Modal transparent animationType="fade" visible onRequestClose={() => setHierarchyContextMenu(null)}>
                    <TouchableOpacity
                        style={{ flex: 1, backgroundColor: 'transparent' }}
                        activeOpacity={1}
                        onPress={() => setHierarchyContextMenu(null)}
                    >
                        <View
                            style={{
                                position: 'absolute',
                                left: hierarchyContextMenu.x,
                                top: hierarchyContextMenu.y,
                                minWidth: 200,
                                backgroundColor: '#1E293B',
                                borderRadius: 10,
                                borderWidth: 1,
                                borderColor: '#334155',
                                overflow: 'hidden',
                                ...shadow('#000', { width: 0, height: 8 }, 0.45, 16, 12),
                            } as any}
                            {...{ onClick: (e: any) => e.stopPropagation() }}
                        >
                            <View style={{ paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#334155' }}>
                                <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 }}>
                                    Filter branch
                                </Text>
                                <Text numberOfLines={2} style={{ fontSize: 12, color: '#94A3B8', marginTop: 2 }}>
                                    {hierarchyContextMenu.pathLabels.join(' › ')}
                                </Text>
                            </View>
                            <TouchableOpacity
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 11 }}
                                onPress={() => {
                                    onApplyHierarchyBranchFilter?.(hierarchyContextMenu.pathLabels);
                                    setDrawingLeftTab('filter');
                                    setHierarchyContextMenu(null);
                                }}
                            >
                                <Ionicons name="funnel-outline" size={16} color="#60A5FA" />
                                <Text style={{ fontSize: 13, color: '#F1F5F9', fontWeight: '600' }}>
                                    Filter to "{hierarchyContextMenu.pathLabels[hierarchyContextMenu.pathLabels.length - 1]}"
                                </Text>
                            </TouchableOpacity>
                            {hasDrawingFilter && (
                                <TouchableOpacity
                                    style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: 1, borderTopColor: '#334155' }}
                                    onPress={() => {
                                        setDrawingFilter({});
                                        setHierarchyContextMenu(null);
                                    }}
                                >
                                    <Ionicons name="close-circle-outline" size={16} color="#94A3B8" />
                                    <Text style={{ fontSize: 13, color: '#94A3B8', fontWeight: '600' }}>Clear all filters</Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    </TouchableOpacity>
                </Modal>
            )}

            {/* ── Hierarchy filter dropdown picker modal ── */}
            {drawingFilterDropdown && (
                <Modal transparent animationType="fade" visible onRequestClose={() => { setDrawingFilterDropdown(null); setDropdownSearch(''); }}>
                    <TouchableOpacity
                        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center' }}
                        activeOpacity={1}
                        onPress={() => { setDrawingFilterDropdown(null); setDropdownSearch(''); }}
                    >
                        <View style={{ width: 320, backgroundColor: '#1E293B', borderRadius: 14, borderWidth: 1, borderColor: '#334155', overflow: 'hidden', maxHeight: 480 }}>
                            {/* Header */}
                            <View style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: '#334155', flexDirection: 'row', alignItems: 'center' }}>
                                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#818CF8', marginRight: 8 }} />
                                <Text style={{ fontSize: 14, fontWeight: '700', color: '#F1F5F9', flex: 1 }}>{drawingFilterDropdown.label}</Text>
                                {(drawingFilter[drawingFilterDropdown.levelKey] || []).length > 0 && (
                                    <Text style={{ fontSize: 11, color: '#60A5FA', fontWeight: '700', marginRight: 8 }}>
                                        {(drawingFilter[drawingFilterDropdown.levelKey] || []).length} selected
                                    </Text>
                                )}
                                <TouchableOpacity onPress={() => { setDrawingFilterDropdown(null); setDropdownSearch(''); }} style={{ padding: 4 }}>
                                    <Ionicons name="close" size={18} color="#64748B" />
                                </TouchableOpacity>
                            </View>
                            {/* Search bar */}
                            <TouchableOpacity activeOpacity={1} style={{ paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#334155', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#0F172A' }}>
                                <Ionicons name="search-outline" size={14} color="#475569" />
                                <TextInput
                                    value={dropdownSearch}
                                    onChangeText={setDropdownSearch}
                                    placeholder="Search..."
                                    placeholderTextColor="#475569"
                                    style={{ flex: 1, fontSize: 13, color: '#F1F5F9', paddingVertical: 0 }}
                                    autoFocus
                                />
                                {dropdownSearch.length > 0 && (
                                    <TouchableOpacity onPress={() => setDropdownSearch('')}>
                                        <Ionicons name="close-circle" size={14} color="#475569" />
                                    </TouchableOpacity>
                                )}
                            </TouchableOpacity>
                            <ScrollView bounces={false}>
                                {/* All option — only show when no search active */}
                                {!dropdownSearch && (
                                    <TouchableOpacity
                                        style={{ paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#0F172A', flexDirection: 'row', alignItems: 'center', gap: 10 }}
                                        onPress={() => {
                                            const col = drawingFilterDropdown.levelKey;
                                            const idx = (mapping?.hierarchy_columns || []).indexOf(col);
                                            setDrawingFilterLevel(col, '', idx);
                                        }}
                                    >
                                        <Ionicons name="layers-outline" size={15} color="#475569" />
                                        <Text style={{ fontSize: 13, color: '#94A3B8', fontStyle: 'italic' }}>All</Text>
                                        {(drawingFilter[drawingFilterDropdown.levelKey] || []).length === 0 && <Ionicons name="checkmark" size={14} color="#60A5FA" style={{ marginLeft: 'auto' as any }} />}
                                    </TouchableOpacity>
                                )}
                                {drawingFilterDropdown.options
                                    .filter(opt => !dropdownSearch || opt.toLowerCase().includes(dropdownSearch.toLowerCase()))
                                    .map(opt => {
                                        const col = drawingFilterDropdown.levelKey;
                                        const idx = (mapping?.hierarchy_columns || []).indexOf(col);
                                        const isSelected = (drawingFilter[col] || []).includes(opt);
                                        return (
                                            <TouchableOpacity
                                                key={opt}
                                                style={{ paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#0F172A', flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: isSelected ? '#1E3A5F' : 'transparent' }}
                                                onPress={() => { setDrawingFilterLevel(col, opt, idx); }}
                                            >
                                                <Ionicons name={isSelected ? 'checkbox' : 'square-outline'} size={16} color={isSelected ? '#60A5FA' : '#334155'} />
                                                <Text style={{ fontSize: 13, color: isSelected ? '#BFDBFE' : '#CBD5E1', flex: 1 }}>{opt}</Text>
                                            </TouchableOpacity>
                                        );
                                    })
                                }
                                {dropdownSearch.length > 0 && drawingFilterDropdown.options.filter(opt => opt.toLowerCase().includes(dropdownSearch.toLowerCase())).length === 0 && (
                                    <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
                                        <Text style={{ fontSize: 13, color: '#475569', fontStyle: 'italic' }}>No results for "{dropdownSearch}"</Text>
                                    </View>
                                )}
                            </ScrollView>
                            {/* Done button */}
                            <TouchableOpacity
                                style={{ padding: 14, borderTopWidth: 1, borderTopColor: '#334155', alignItems: 'center', backgroundColor: '#0F172A' }}
                                onPress={() => { setDrawingFilterDropdown(null); setDropdownSearch(''); }}
                            >
                                <Text style={{ fontSize: 13, color: '#60A5FA', fontWeight: '700' }}>
                                    Done{(drawingFilter[drawingFilterDropdown.levelKey] || []).length > 0 ? ` (${(drawingFilter[drawingFilterDropdown.levelKey] || []).length} selected)` : ''}
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </TouchableOpacity>
                </Modal>
            )}

            {/* ── Assignee picker modal ── */}
            {assigneePickerOpen && assigneeOptions && setAssigneeEmail && (
                <Modal transparent animationType="fade" visible onRequestClose={() => setAssigneePickerOpen(false)}>
                    <TouchableOpacity
                        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center' }}
                        activeOpacity={1}
                        onPress={() => setAssigneePickerOpen(false)}
                    >
                        <View style={{ width: 360, backgroundColor: '#1E293B', borderRadius: 14, borderWidth: 1, borderColor: '#334155', overflow: 'hidden', maxHeight: 420 }}>
                            <View style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: '#334155', flexDirection: 'row', alignItems: 'center' }}>
                                <Ionicons name="people-outline" size={15} color="#38BDF8" />
                                <Text style={{ fontSize: 14, fontWeight: '700', color: '#F1F5F9', flex: 1, marginLeft: 8 }}>Select assignee</Text>
                                <TouchableOpacity onPress={() => setAssigneePickerOpen(false)} style={{ padding: 4 }}>
                                    <Ionicons name="close" size={18} color="#64748B" />
                                </TouchableOpacity>
                            </View>
                            <ScrollView bounces={false}>
                                <TouchableOpacity
                                    style={{ paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#0F172A', flexDirection: 'row', alignItems: 'center', gap: 10 }}
                                    onPress={() => { setAssigneeEmail(null); setAssigneePickerOpen(false); }}
                                >
                                    <Ionicons name="layers-outline" size={15} color="#475569" />
                                    <Text style={{ fontSize: 13, color: '#94A3B8', fontStyle: 'italic' }}>All</Text>
                                    {!assigneeEmail && <Ionicons name="checkmark" size={14} color="#60A5FA" style={{ marginLeft: 'auto' as any }} />}
                                </TouchableOpacity>
                                {assigneeOptions.map((opt) => {
                                    const active = assigneeEmail === opt.email;
                                    return (
                                        <TouchableOpacity
                                            key={opt.email}
                                            style={{ paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#0F172A', flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: active ? '#1E3A5F' : 'transparent' }}
                                            onPress={() => { setAssigneeEmail(opt.email); setAssigneePickerOpen(false); }}
                                        >
                                            <Ionicons name="radio-button-on" size={14} color={active ? '#60A5FA' : '#334155'} />
                                            <Text style={{ fontSize: 13, color: active ? '#BFDBFE' : '#CBD5E1', flex: 1 }} numberOfLines={1}>{opt.label}</Text>
                                            {active && <Ionicons name="checkmark" size={14} color="#60A5FA" />}
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                        </View>
                    </TouchableOpacity>
                </Modal>
            )}

            {/* ── Drawing bulk update modal ── */}
            <Modal transparent animationType="fade" visible={drawingBulkModal} onRequestClose={() => setDrawingBulkModal(false)}>
                <View style={[styles.filterModalOverlay, isMobile && styles.filterModalOverlayMobile]}>
                    <View style={[styles.filterModalContent, !isMobile && { maxWidth: 560 }, isMobile && styles.filterModalContentMobile]}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="flash" size={15} color="#D97706" />
                            <Text style={styles.filterModalTitle}>Bulk Update — {drawingBulkTargets.length} assets</Text>
                        </View>
                        <Text style={styles.bulkModalHint}>
                            Updating <Text style={{ color: '#F1F5F9', fontWeight: '700' }}>{drawingBulkTargets.length}</Text> filtered assets on this drawing.
                        </Text>
                        {hasDrawingFilter && (
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginBottom: 12 }}>
                                {Object.entries(drawingFilter).filter(([, v]) => v && v.length > 0).map(([k, v]) => (
                                    <View key={k} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#1E3A5F', borderRadius: 5, paddingHorizontal: 8, paddingVertical: 3, gap: 4 }}>
                                        <Text style={{ fontSize: 10, color: '#94A3B8' }}>{k}:</Text>
                                        <Text style={{ fontSize: 10, color: '#BFDBFE', fontWeight: '700' }}>{v.length > 2 ? `${v.length} selected` : v.join(', ')}</Text>
                                    </View>
                                ))}
                            </View>
                        )}

                        <BulkModalTabBar
                            tab={drawingBulkTab}
                            setTab={setDrawingBulkTab}
                            accent="#38BDF8"
                            canEdit={!!canAssignTasks}
                            variant="light"
                        />

                        <View style={isMobile ? [styles.bulkModalBodyMobile, { height: mobileBulkBodyHeight }] : undefined}>
                        {drawingBulkTab === 'update' && (
                        <ScrollView style={{ maxHeight: isMobile ? mobileBulkBodyHeight : 300, height: isMobile ? mobileBulkBodyHeight : undefined, marginBottom: isMobile ? 0 : 14 }}>
                            {(mapping?.status_columns || []).map(col => {
                                const sel = drawingBulkSelections[col] ?? '__keep__';
                                const total = drawingBulkTargets.length;
                                const doneCount = drawingBulkTargets.filter(pt => { const v = pt.data?.[col]; return v != null && String(v).trim() !== ''; }).length;
                                const allDone = doneCount === total;
                                const noneDone = doneCount === 0;
                                const pillColor = allDone ? '#16A34A' : noneDone ? '#94A3B8' : '#D97706';
                                return (
                                    <View key={col} style={styles.bulkFieldRow}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                                            <Text style={styles.bulkFieldLabel} numberOfLines={1}>{col}</Text>
                                            <View style={{ flexDirection: 'row', gap: 4 }}>
                                                <View style={{ backgroundColor: pillColor + '22', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, borderWidth: 1, borderColor: pillColor + '66' }}>
                                                    <Text style={{ fontSize: 10, fontWeight: '700', color: pillColor }}>{doneCount}/{total} done</Text>
                                                </View>
                                            </View>
                                        </View>
                                        <View style={styles.bulkFieldBtns}>
                                            {[{ v: new Date().toISOString().slice(0, 10), label: '✓ Done' }, { v: '', label: 'Due' }].map(opt => (
                                                <TouchableOpacity key={opt.label} style={[styles.bulkOptionBtn, sel === opt.v && styles.bulkOptionBtnActive]} onPress={() => setDrawingBulkSelections(p => ({ ...p, [col]: p[col] === opt.v ? '__keep__' : opt.v }))}>
                                                    <Text style={[styles.bulkOptionText, sel === opt.v && styles.bulkOptionTextActive]}>{opt.label}</Text>
                                                </TouchableOpacity>
                                            ))}
                                        </View>
                                    </View>
                                );
                            })}
                        </ScrollView>
                        )}

                        {/* ── Tab 2: Edit Completion (admin-only, per-stage who/when) ── */}
                        {drawingBulkTab === 'edit' && canAssignTasks && (
                            <ScrollView style={{ maxHeight: isMobile ? mobileBulkBodyHeight : 300, height: isMobile ? mobileBulkBodyHeight : undefined, marginBottom: isMobile ? 0 : 14 }}>
                                {(mapping?.status_columns || []).map(col => {
                                    const total = drawingBulkTargets.length;
                                    const doneCount = drawingBulkTargets.filter(pt => { const v = pt.data?.[col]; return v != null && String(v).trim() !== ''; }).length;
                                    const allDone = doneCount === total;
                                    const noneDone = doneCount === 0;
                                    const dotColor = allDone ? '#16A34A' : noneDone ? '#475569' : '#D97706';
                                    const drow = drawingPerColCompletion[col] || { completedBy: myEmail || '', completedAt: new Date().toISOString().slice(0, 10) };
                                    const dOpts = [{ email: myEmail || '', label: 'Me' }, ...(bulkMembers || []).filter(m => m.email !== myEmail).map(m => ({ email: m.email, label: m.full_name || m.email }))];
                                    return (
                                        <View key={col} style={{ backgroundColor: '#0F172A', borderWidth: 1, borderColor: '#1E3A5F', borderRadius: 10, padding: 12, marginBottom: 10 }}>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                                                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dotColor }} />
                                                <Text style={{ fontSize: 13, fontWeight: '800', color: '#F1F5F9', flex: 1 }} numberOfLines={1}>{col}</Text>
                                                <Text style={{ fontSize: 10, color: '#38BDF8', fontWeight: '700' }}>{doneCount}/{total} done</Text>
                                            </View>
                                            <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', marginBottom: 4 }}>COMPLETED BY</Text>
                                            <View style={{ marginBottom: 8 }}>
                                                {Platform.OS === 'web' ? (
                                                    React.createElement('select', { value: drow.completedBy, onChange: (e: any) => setDrawingPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedBy: e.target.value } })), style: { width: '100%', fontSize: 12, border: '1px solid #1E3A5F', borderRadius: 6, padding: '5px 8px', background: '#0B1220', color: '#F1F5F9', outline: 'none' } }, dOpts.map(o => React.createElement('option', { key: o.email, value: o.email }, o.label)))
                                                ) : (
                                                    <TextInput value={drow.completedBy} onChangeText={v => setDrawingPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedBy: v } }))} placeholder="Email" style={{ fontSize: 12, borderWidth: 1, borderColor: '#1E3A5F', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5, color: '#F1F5F9', backgroundColor: '#0B1220' }} />
                                                )}
                                            </View>
                                            <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', marginBottom: 4 }}>COMPLETED ON</Text>
                                            {Platform.OS === 'web' ? (
                                                React.createElement('input', { type: 'date', value: drow.completedAt, onChange: (e: any) => setDrawingPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedAt: e.target.value } })), style: { width: '100%', fontSize: 12, border: '1px solid #1E3A5F', borderRadius: 6, padding: '5px 8px', background: '#0B1220', color: '#F1F5F9', outline: 'none', boxSizing: 'border-box' } })
                                            ) : (
                                                <TextInput value={drow.completedAt} onChangeText={v => setDrawingPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedAt: v } }))} placeholder="YYYY-MM-DD" style={{ fontSize: 12, borderWidth: 1, borderColor: '#1E3A5F', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5, color: '#F1F5F9', backgroundColor: '#0B1220' }} />
                                            )}
                                        </View>
                                    );
                                })}
                            </ScrollView>
                        )}

                        {drawingBulkTab === 'assets' && (
                            <BulkSelectedAssetsList
                                items={drawingBulkAssetItems}
                                variant="dark"
                                maxHeight={300}
                                bodyHeight={isMobile ? mobileBulkBodyHeight : undefined}
                                onRemove={removeFromDrawingBulk}
                            />
                        )}
                        </View>

                        <View style={[styles.bulkModalFooter, isMobile && styles.bulkModalFooterMobile]}>
                            <TouchableOpacity style={styles.filterCloseBtn} onPress={() => setDrawingBulkModal(false)}><Text style={styles.filterCloseText}>Cancel</Text></TouchableOpacity>
                            {canAssignTasks && (
                                <TouchableOpacity
                                    style={[styles.filterCloseBtn, { borderColor: '#38BDF8', backgroundColor: '#0B1220' }]}
                                    onPress={() => openAssignModalFor(drawingBulkTargets.map((p) => p.id))}
                                    disabled={drawingBulkTargets.length === 0 || (mapping?.status_columns || []).length === 0}
                                >
                                    <Text style={[styles.filterCloseText, { color: '#7DD3FC', fontWeight: '800' }]}>Assign due/owner</Text>
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity style={[styles.bulkApplyBtn, drawingBulkApplying && { opacity: 0.6 }]} onPress={() => {
                                const dPcMap: Record<string, { completedByEmail: string; completedAt: string }> = {};
                                for (const [col, r] of Object.entries(drawingPerColCompletion)) dPcMap[col] = { completedByEmail: r.completedBy || myEmail || '', completedAt: r.completedAt };
                                handleDrawingBulkApply({}, dPcMap, drawingBulkTargets.map((pt) => pt.id));
                            }} disabled={drawingBulkApplying}>
                                {drawingBulkApplying ? <ActivityIndicator size="small" color="#FFF" /> : <><Ionicons name="checkmark-circle" size={16} color="#FFF" /><Text style={styles.bulkApplyBtnText}>Apply to {drawingBulkTargets.length} assets</Text></>}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ── Region select bulk update modal ── */}
            <Modal transparent animationType="fade" visible={regionBulkModal} onRequestClose={() => setRegionBulkModal(false)}>
                <View style={[styles.filterModalOverlay, isMobile && styles.filterModalOverlayMobile]}>
                    <View style={[styles.filterModalContent, !isMobile && { maxWidth: 560 }, isMobile && styles.filterModalContentMobile]}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="scan-outline" size={15} color="#818CF8" />
                            <Text style={styles.filterModalTitle}>Region Bulk Update — {effectiveRegionIds.size} assets</Text>
                        </View>
                        <Text style={styles.bulkModalHint}>
                            Set status for <Text style={{ color: '#F1F5F9', fontWeight: '700' }}>{effectiveRegionIds.size}</Text> assets across {regionShapes.length > 0 ? regionShapes.length : 1} selected {regionShapes.length === 1 ? 'area' : 'areas'}.
                        </Text>

                        <BulkModalTabBar
                            tab={regionBulkTab}
                            setTab={setRegionBulkTab}
                            accent="#818CF8"
                            canEdit={!!canAssignTasks}
                            variant="light"
                        />

                        <View style={isMobile ? [styles.bulkModalBodyMobile, { height: mobileBulkBodyHeight }] : undefined}>
                        {regionBulkTab === 'update' && (
                        <ScrollView style={{ maxHeight: isMobile ? mobileBulkBodyHeight : 260, height: isMobile ? mobileBulkBodyHeight : undefined, marginBottom: isMobile ? 0 : 12 }}>
                            {(mapping?.status_columns || []).map(col => {
                                const sel = regionBulkSelections[col] ?? '__keep__';
                                const total = selectedRegionPoints.length;
                                const doneCount = selectedRegionPoints.filter(pt => { const v = pt.data?.[col]; return v != null && String(v).trim() !== ''; }).length;
                                const allDone = doneCount === total;
                                const noneDone = doneCount === 0;
                                const pillColor = allDone ? '#16A34A' : noneDone ? '#94A3B8' : '#D97706';
                                return (
                                    <View key={col} style={styles.bulkFieldRow}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                                            <Text style={styles.bulkFieldLabel} numberOfLines={1}>{col}</Text>
                                            <View style={{ flexDirection: 'row', gap: 4 }}>
                                                <View style={{ backgroundColor: pillColor + '22', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, borderWidth: 1, borderColor: pillColor + '66' }}>
                                                    <Text style={{ fontSize: 10, fontWeight: '700', color: pillColor }}>{doneCount}/{total} done</Text>
                                                </View>
                                            </View>
                                        </View>
                                        <View style={styles.bulkFieldBtns}>
                                            {[{ v: new Date().toISOString().slice(0, 10), label: '✓ Done' }, { v: '', label: 'Due' }].map(opt => (
                                                <TouchableOpacity key={opt.label} style={[styles.bulkOptionBtn, sel === opt.v && styles.bulkOptionBtnActive]} onPress={() => setRegionBulkSelections(p => ({ ...p, [col]: p[col] === opt.v ? '__keep__' : opt.v }))}>
                                                    <Text style={[styles.bulkOptionText, sel === opt.v && styles.bulkOptionTextActive]}>{opt.label}</Text>
                                                </TouchableOpacity>
                                            ))}
                                        </View>
                                    </View>
                                );
                            })}
                        </ScrollView>
                        )}

                        {/* ── Tab 2: Edit Completion (admin-only, per-stage who/when) ── */}
                        {regionBulkTab === 'edit' && canAssignTasks && (
                            <ScrollView style={{ maxHeight: isMobile ? mobileBulkBodyHeight : 260, height: isMobile ? mobileBulkBodyHeight : undefined, marginBottom: isMobile ? 0 : 12 }}>
                                {(mapping?.status_columns || []).map(col => {
                                    const total = selectedRegionPoints.length;
                                    const doneCount = selectedRegionPoints.filter(pt => { const v = pt.data?.[col]; return v != null && String(v).trim() !== ''; }).length;
                                    const allDone = doneCount === total;
                                    const noneDone = doneCount === 0;
                                    const dotColor = allDone ? '#16A34A' : noneDone ? '#475569' : '#D97706';
                                    const rrow = regionPerColCompletion[col] || { completedBy: myEmail || '', completedAt: new Date().toISOString().slice(0, 10) };
                                    const rOpts = [{ email: myEmail || '', label: 'Me' }, ...(bulkMembers || []).filter(m => m.email !== myEmail).map(m => ({ email: m.email, label: m.full_name || m.email }))];
                                    return (
                                        <View key={col} style={{ backgroundColor: '#0F172A', borderWidth: 1, borderColor: '#312E81', borderRadius: 10, padding: 12, marginBottom: 10 }}>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                                                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dotColor }} />
                                                <Text style={{ fontSize: 13, fontWeight: '800', color: '#F1F5F9', flex: 1 }} numberOfLines={1}>{col}</Text>
                                                <Text style={{ fontSize: 10, color: '#818CF8', fontWeight: '700' }}>{doneCount}/{total} done</Text>
                                            </View>
                                            <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', marginBottom: 4 }}>COMPLETED BY</Text>
                                            <View style={{ marginBottom: 8 }}>
                                                {Platform.OS === 'web' ? (
                                                    React.createElement('select', { value: rrow.completedBy, onChange: (e: any) => setRegionPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedBy: e.target.value } })), style: { width: '100%', fontSize: 12, border: '1px solid #312E81', borderRadius: 6, padding: '5px 8px', background: '#0B1220', color: '#F1F5F9', outline: 'none' } }, rOpts.map(o => React.createElement('option', { key: o.email, value: o.email }, o.label)))
                                                ) : (
                                                    <TextInput value={rrow.completedBy} onChangeText={v => setRegionPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedBy: v } }))} placeholder="Email" style={{ fontSize: 12, borderWidth: 1, borderColor: '#312E81', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5, color: '#F1F5F9', backgroundColor: '#0B1220' }} />
                                                )}
                                            </View>
                                            <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', marginBottom: 4 }}>COMPLETED ON</Text>
                                            {Platform.OS === 'web' ? (
                                                React.createElement('input', { type: 'date', value: rrow.completedAt, onChange: (e: any) => setRegionPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedAt: e.target.value } })), style: { width: '100%', fontSize: 12, border: '1px solid #312E81', borderRadius: 6, padding: '5px 8px', background: '#0B1220', color: '#F1F5F9', outline: 'none', boxSizing: 'border-box' } })
                                            ) : (
                                                <TextInput value={rrow.completedAt} onChangeText={v => setRegionPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedAt: v } }))} placeholder="YYYY-MM-DD" style={{ fontSize: 12, borderWidth: 1, borderColor: '#312E81', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5, color: '#F1F5F9', backgroundColor: '#0B1220' }} />
                                            )}
                                        </View>
                                    );
                                })}
                            </ScrollView>
                        )}

                        {regionBulkTab === 'assets' && (
                            <BulkSelectedAssetsList
                                items={regionBulkAssetItems}
                                variant="dark"
                                maxHeight={300}
                                bodyHeight={isMobile ? mobileBulkBodyHeight : undefined}
                                onRemove={removeFromRegionBulk}
                            />
                        )}
                        </View>

                        <View style={[styles.bulkModalFooter, isMobile && styles.bulkModalFooterMobile]}>
                            <TouchableOpacity style={styles.filterCloseBtn} onPress={() => setRegionBulkModal(false)}><Text style={styles.filterCloseText}>Cancel</Text></TouchableOpacity>
                            {canAssignTasks && (
                                <TouchableOpacity
                                    style={[styles.filterCloseBtn, { borderColor: '#38BDF8', backgroundColor: '#0B1220' }]}
                                    onPress={() => openAssignModalFor(selectedRegionPoints.map((p) => p.id))}
                                    disabled={selectedRegionPoints.length === 0 || (mapping?.status_columns || []).length === 0}
                                >
                                    <Text style={[styles.filterCloseText, { color: '#7DD3FC', fontWeight: '800' }]}>Assign due/owner</Text>
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity style={[styles.bulkApplyBtn, regionBulkApplying && { opacity: 0.6 }]} onPress={() => {
                                const rPcMap: Record<string, { completedByEmail: string; completedAt: string }> = {};
                                for (const [col, r] of Object.entries(regionPerColCompletion)) rPcMap[col] = { completedByEmail: r.completedBy || myEmail || '', completedAt: r.completedAt };
                                handleRegionBulkApply({}, rPcMap);
                            }} disabled={regionBulkApplying}>
                                {regionBulkApplying ? <ActivityIndicator size="small" color="#FFF" /> : <><Ionicons name="checkmark-circle" size={16} color="#FFF" /><Text style={styles.bulkApplyBtnText}>Apply to {effectiveRegionIds.size} assets</Text></>}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ── Assign Stage Task Modal (admin-only UI) ── */}
            <Modal visible={canAssignTasks && assignModal} transparent animationType="fade" onRequestClose={() => setAssignModal(false)}>
                <View style={styles.filterModalOverlay}>
                    <View style={[styles.filterModalContent, { maxWidth: 560 }]}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="calendar-outline" size={15} color="#38BDF8" />
                            <Text style={styles.filterModalTitle}>
                                Assign stage task — {(assignAllAssets ? (allAssetIds || []).length : assignAssetIds.length)} assets
                            </Text>
                        </View>
                        <Text style={styles.bulkModalHint}>Assign an owner and due date for a specific status column.</Text>

                        {/* Asset scope */}
                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800', marginBottom: 6, marginTop: 2 }}>SCOPE</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                            <TouchableOpacity
                                onPress={() => setAssignAllAssets(false)}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: !assignAllAssets ? '#38BDF8' : '#1E293B', backgroundColor: !assignAllAssets ? '#1E3A5F' : '#0B1220' }}
                            >
                                <Ionicons name={!assignAllAssets ? 'radio-button-on' : 'radio-button-off'} size={14} color={!assignAllAssets ? '#7DD3FC' : '#334155'} />
                                <Text style={{ fontSize: 12, fontWeight: '900', color: !assignAllAssets ? '#E0F2FE' : '#94A3B8' }}>
                                    Current ({assignAssetIds.length})
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => setAssignAllAssets(true)}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: assignAllAssets ? '#38BDF8' : '#1E293B', backgroundColor: assignAllAssets ? '#1E3A5F' : '#0B1220' }}
                            >
                                <Ionicons name={assignAllAssets ? 'radio-button-on' : 'radio-button-off'} size={14} color={assignAllAssets ? '#7DD3FC' : '#334155'} />
                                <Text style={{ fontSize: 12, fontWeight: '900', color: assignAllAssets ? '#E0F2FE' : '#94A3B8' }}>
                                    All assets ({(allAssetIds || []).length})
                                </Text>
                            </TouchableOpacity>
                        </View>

                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800', marginBottom: 6, marginTop: 2 }}>STATUS COLUMN</Text>
                        <View style={{ borderWidth: 1, borderColor: '#1E293B', borderRadius: 12, overflow: 'hidden', marginBottom: 10, backgroundColor: '#0B1220' }}>
                            <ScrollView style={{ maxHeight: 160 }}>
                                {(mapping?.status_columns || []).map((col) => {
                                    const active = assignStatusCols.has(col);
                                    return (
                                        <TouchableOpacity
                                            key={col}
                                            onPress={() => {
                                                setAssignStatusCols((prev) => {
                                                    const next = new Set(prev);
                                                    if (next.has(col)) next.delete(col);
                                                    else next.add(col);
                                                    return next;
                                                });
                                            }}
                                            style={{ paddingHorizontal: 12, paddingVertical: 10, backgroundColor: active ? '#1E3A5F' : 'transparent', flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: '#0F172A' }}
                                        >
                                            <Ionicons name={active ? 'checkbox' : 'square-outline'} size={14} color={active ? '#7DD3FC' : '#334155'} />
                                            <Text style={{ fontSize: 13, color: active ? '#E0F2FE' : '#CBD5E1', fontWeight: active ? '800' : '600' }}>{col}</Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                        </View>

                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800', marginBottom: 6 }}>ASSIGNEE</Text>
                        <View style={{ borderWidth: 1, borderColor: '#1E293B', borderRadius: 12, overflow: 'hidden', marginBottom: 10, backgroundColor: '#0B1220' }}>
                            <ScrollView style={{ maxHeight: 160 }}>
                                <TouchableOpacity
                                    onPress={() => setAssignAssignee('')}
                                    style={{ paddingHorizontal: 12, paddingVertical: 10, backgroundColor: !assignAssignee ? '#111827' : 'transparent', flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: '#0F172A' }}
                                >
                                    <Ionicons name={!assignAssignee ? 'radio-button-on' : 'radio-button-off'} size={14} color={!assignAssignee ? '#7DD3FC' : '#334155'} />
                                    <Text style={{ fontSize: 13, color: '#E5E7EB', fontWeight: !assignAssignee ? '800' : '600' }}>Unassigned</Text>
                                </TouchableOpacity>
                                {membersLoading ? (
                                    <View style={{ padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                        <ActivityIndicator size="small" color="#7DD3FC" />
                                        <Text style={{ color: '#94A3B8', fontWeight: '700' }}>Loading members…</Text>
                                    </View>
                                ) : members.map((m) => {
                                    const active = assignAssignee === m.email;
                                    return (
                                        <TouchableOpacity
                                            key={m.email}
                                            onPress={() => setAssignAssignee(m.email)}
                                            style={{ paddingHorizontal: 12, paddingVertical: 10, backgroundColor: active ? '#1E3A5F' : 'transparent', flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: '#0F172A' }}
                                        >
                                            <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={14} color={active ? '#7DD3FC' : '#334155'} />
                                            <View style={{ flex: 1 }}>
                                                <Text style={{ fontSize: 13, color: active ? '#E0F2FE' : '#CBD5E1', fontWeight: active ? '800' : '700' }} numberOfLines={1}>{m.full_name || m.email}</Text>
                                                <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '600' }} numberOfLines={1}>{m.email} · {m.role}</Text>
                                            </View>
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                        </View>

                        <View style={{ flexDirection: 'row', gap: 10 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800', marginBottom: 6 }}>ASSIGN DATE (YYYY-MM-DD)</Text>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#1E293B', borderRadius: 12, backgroundColor: '#0B1220', paddingHorizontal: 12, paddingVertical: 10 }}>
                                    <TouchableOpacity
                                        onPress={() => {
                                            if (Platform.OS !== 'web') { setShowAssignPicker(true); return; }
                                            try { webAssignDateRef.current?.showPicker?.(); } catch { }
                                            try { webAssignDateRef.current?.focus?.(); } catch { }
                                        }}
                                        style={{ padding: 2 }}
                                    >
                                        <Ionicons name="calendar" size={14} color="#475569" />
                                    </TouchableOpacity>
                                    {Platform.OS === 'web' ? (
                                        <View style={{ flex: 1 }}>
                                            {React.createElement('input', {
                                                type: 'date',
                                                value: assignAssignDate || '',
                                                onChange: (e: any) => setAssignAssignDate(e?.target?.value || ''),
                                                ref: webAssignDateRef,
                                                style: { width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 13, color: '#E5E7EB' },
                                            })}
                                        </View>
                                    ) : (
                                        <TouchableOpacity style={{ flex: 1 }} onPress={() => setShowAssignPicker(true)}>
                                            <Text style={{ fontSize: 13, color: assignAssignDate ? '#E5E7EB' : '#475569' }}>
                                                {assignAssignDate || 'Pick date'}
                                            </Text>
                                        </TouchableOpacity>
                                    )}
                                </View>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800', marginBottom: 6 }}>DUE DATE (YYYY-MM-DD)</Text>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#1E293B', borderRadius: 12, backgroundColor: '#0B1220', paddingHorizontal: 12, paddingVertical: 10 }}>
                                    <TouchableOpacity
                                        onPress={() => {
                                            if (Platform.OS !== 'web') { setShowDuePicker(true); return; }
                                            try { webDateRef.current?.showPicker?.(); } catch { }
                                            try { webDateRef.current?.focus?.(); } catch { }
                                        }}
                                        style={{ padding: 2 }}
                                    >
                                        <Ionicons name="calendar" size={14} color="#475569" />
                                    </TouchableOpacity>
                                    {Platform.OS === 'web' ? (
                                        <View style={{ flex: 1 }}>
                                            {React.createElement('input', {
                                                type: 'date',
                                                value: assignDueDate || '',
                                                onChange: (e: any) => setAssignDueDate(e?.target?.value || ''),
                                                ref: webDateRef,
                                                style: {
                                                    width: '100%',
                                                    border: 'none',
                                                    outline: 'none',
                                                    background: 'transparent',
                                                    fontSize: 13,
                                                    color: '#E5E7EB',
                                                },
                                            })}
                                        </View>
                                    ) : (
                                        <TouchableOpacity style={{ flex: 1 }} onPress={() => setShowDuePicker(true)}>
                                            <Text style={{ fontSize: 13, color: assignDueDate ? '#E5E7EB' : '#475569' }}>
                                                {assignDueDate || 'Pick date'}
                                            </Text>
                                        </TouchableOpacity>
                                    )}
                                </View>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800', marginBottom: 6 }}>NOTE (OPTIONAL)</Text>
                                <View style={{ borderWidth: 1, borderColor: '#1E293B', borderRadius: 12, backgroundColor: '#0B1220', paddingHorizontal: 12, paddingVertical: 10 }}>
                                    <TextInput
                                        value={assignNote}
                                        onChangeText={setAssignNote}
                                        placeholder="Add a short note…"
                                        placeholderTextColor="#475569"
                                        style={{ fontSize: 13, color: '#E5E7EB' }}
                                    />
                                </View>
                            </View>
                        </View>

                        {Platform.OS !== 'web' && showAssignPicker && (
                            <DateTimePicker
                                value={assignAssignDate ? new Date(`${assignAssignDate}T00:00:00`) : new Date()}
                                mode="date"
                                display="default"
                                onChange={(_e: any, d?: Date) => {
                                    setShowAssignPicker(false);
                                    if (d) setAssignAssignDate(d.toISOString().slice(0, 10));
                                }}
                            />
                        )}

                        {Platform.OS !== 'web' && showDuePicker && (
                            <DateTimePicker
                                value={assignDueDate ? new Date(`${assignDueDate}T00:00:00`) : new Date()}
                                mode="date"
                                display="default"
                                onChange={(_e: any, d?: Date) => {
                                    setShowDuePicker(false);
                                    if (d) setAssignDueDate(d.toISOString().slice(0, 10));
                                }}
                            />
                        )}

                        <View style={styles.bulkModalFooter}>
                            <TouchableOpacity style={styles.filterCloseBtn} onPress={() => setAssignModal(false)}>
                                <Text style={styles.filterCloseText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.bulkApplyBtn, { backgroundColor: '#0284C7', borderColor: '#0369A1' }, assignSaving && { opacity: 0.6 }]}
                                onPress={handleAssignSave}
                                disabled={assignSaving || assignStatusCols.size === 0 || ((assignAllAssets ? (allAssetIds || []).length : assignAssetIds.length) === 0)}
                            >
                                {assignSaving ? <ActivityIndicator size="small" color="#FFF" /> : <><Ionicons name="send" size={16} color="#FFF" /><Text style={styles.bulkApplyBtnText}>Assign</Text></>}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>
        </>
    );
}
