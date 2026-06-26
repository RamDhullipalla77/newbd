/**
 * ProjectWorkspace — thin orchestrator.
 * All sub-components live in ./_workspace/ following SOLID/SRP principles.
 *
 * 1D (List) mode  → _workspace/1d/index.tsx   (ListPanel)
 * 2D (Draw) mode  → _workspace/2d/index.tsx   (DrawingPanel)
 */
import React, { useEffect, useState, useCallback, useRef, useMemo, useLayoutEffect, startTransition } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    ActivityIndicator,
    Platform,
    Dimensions,
    Animated,
    PanResponder,
    Alert,
    Modal,
    ScrollView,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { projectApi, uploadApi, assetApi } from '../../../services/api';
import { adminApi } from '../../../services/api';
import {
    Project,
    Asset,
    TreeNode,
    Drawing,
    MappedPoint,
    ProjectStats,
    ColumnMapping,
    PreviewData,
    StageTask,
    ProjectMemberDetail,
} from '../../../types/index';

// ── _workspace module imports ──────────────────────────────────────────────
import { ListPanel } from '@/project-workspace/1d';
import { DrawingPanel } from '@/project-workspace/2d';
import { ColumnMappingWizard } from '@/project-workspace/wizard/ColumnMappingWizard';
import { ProjectSettingsModal } from '@/project-workspace/settings/ProjectSettingsModal';
import { StatusPanel } from '@/project-workspace/StatusPanel';
import { TreeItem } from '@/project-workspace/TreeItem';
import { BulkProgressModal } from '@/project-workspace/BulkProgressModal';
import { styles } from '@/project-workspace/styles';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { usePlatformLayout } from '../../../hooks/usePlatformLayout';
import { lStyles } from '@/project-workspace/1d/styles';
import {
    findAncestorKeys,
    getDrawingOrigin,
    screenToCanvas,
    getMappedPointDisplayColor,
    patchMappedPoint,
    patchAssetsInList,
    patchMappedPointsBulk,
    patchTreeNodesBulk,
    buildTreePatchesFromAssets,
    applyStatusCascadeToData,
} from '@/project-workspace/utils';
import type { RegionShape } from '@/project-workspace/types';
import {
    loadWorkspaceUi,
    patchWorkspaceUi,
} from '@/project-workspace/workspaceUiPersistence';
import { WorkspaceLoadingScreen } from '@/project-workspace/WorkspaceLoadingScreen';
import { shadow } from '@/utils/shadow';

// ──────────────────────────────────────────────────────────────────────────
const { width: SCREEN_WIDTH } = Dimensions.get('window');

const DrawingPanelAny = DrawingPanel as any;

type WorkspaceMode = 'list' | 'drawing';
type MobileSheet = 'none' | 'hierarchy' | 'filter' | 'details';

// ─────────────── MAIN COMPONENT ───────────────

export default function ProjectWorkspace() {
    const { id: projectId, mode: initialMode } = useLocalSearchParams<{ id: string; mode?: string }>();
    const savedUi = useMemo(
        () => (projectId ? loadWorkspaceUi(projectId) : null),
        [projectId],
    );
    const fittedDrawingsRef = useRef<Set<string>>(new Set());
    const skipNextMappedPointsLoadRef = useRef<string | null>(null);
    const mappedPointsCacheRef = useRef<Map<string, MappedPoint[]>>(new Map());
    const selectedDrawingIdRef = useRef<string | null>(null);
    const bp = useBreakpoint();
    const platform = usePlatformLayout();
    const { isWeb, isMobile, isTablet, isNative } = platform;
    // Reactive replacement for the legacy `IS_WIDE` (which only ran at module load).
    // Side-by-side panels at tablet (≥768px) and above; stacked on mobile.
    const isWide = bp.isAtLeastTablet;
    const router = useRouter();
    const [mode, setMode] = useState<WorkspaceMode>(() => savedUi?.mode ?? 'drawing');
    const [project, setProject] = useState<Project | null>(null);
    const [tree, setTree] = useState<TreeNode[]>([]);
    const [drawings, setDrawings] = useState<Drawing[]>([]);
    const [selectedDrawing, setSelectedDrawing] = useState<Drawing | null>(null);
    const [mappedPoints, setMappedPoints] = useState<MappedPoint[]>([]);
    const [selectedMapPoint, setSelectedMapPoint] = useState<MappedPoint | null>(null);
    const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
    const [stats, setStats] = useState<ProjectStats | null>(null);
    const [assetList, setAssetList] = useState<Asset[]>([]);
    const [assetSearch, setAssetSearch] = useState(() => savedUi?.assetSearch ?? '');
    const [assetStatusFilter, setAssetStatusFilter] = useState<string>(() => savedUi?.assetStatusFilter ?? 'all');
    const [showCompletedAssets, setShowCompletedAssets] = useState(true);
    const [columnFilters, setColumnFilters] = useState<Record<string, string[] | null>>({});
    const [filterModal, setFilterModal] = useState<{
        visible: boolean; columnKey: string | null; label: string; options: string[];
    }>({ visible: false, columnKey: null, label: '', options: [] });
    const [mobileSheet, setMobileSheet] = useState<MobileSheet>('none');
    const [canAssignTasks, setCanAssignTasks] = useState(false);
    const [canViewAllAssignments, setCanViewAllAssignments] = useState(false);
    const [assignmentPermissionResolved, setAssignmentPermissionResolved] = useState(false);
    const [myEmail, setMyEmail] = useState<string>('');

    // Assignment focus is intentionally independent between 1D and 2D.
    // - Members are locked to self in both.
    // - Admins can choose different assignees per view.
    const [members2d, setMembers2d] = useState<ProjectMemberDetail[]>([]);

    // 1D list assignment focus
    const [assigneeEmailList, setAssigneeEmailList] = useState<string | null>(null);
    const [assigneeTaskStatusList, setAssigneeTaskStatusList] = useState<'unfinished' | 'finished' | 'all'>('unfinished');
    const [assigneeDueByAssetIdList, setAssigneeDueByAssetIdList] = useState<Map<string, string | undefined>>(new Map());
    const [assigneeStageColsByAssetIdList, setAssigneeStageColsByAssetIdList] = useState<Map<string, Set<string>>>(new Map());

    // 2D drawing assignee highlight (pages list + dim others)
    const [assigneeEmail2d, setAssigneeEmail2d] = useState<string | null>(null);
    const [assigneeTaskStatus2d, setAssigneeTaskStatus2d] = useState<'unfinished' | 'finished' | 'all'>('unfinished');
    const [assigneePages, setAssigneePages] = useState<{ drawing_id: string; label: string; count: number; min_due?: string }[]>([]);
    const [assigneeAssetIds, setAssigneeAssetIds] = useState<Set<string>>(new Set());
    const [assigneeAssetDrawingId, setAssigneeAssetDrawingId] = useState<Map<string, string>>(new Map());
    const [assigneeDueByAssetId2d, setAssigneeDueByAssetId2d] = useState<Map<string, string | undefined>>(new Map());
    const [assigneeStageColsByAssetId2d, setAssigneeStageColsByAssetId2d] = useState<Map<string, Set<string>>>(new Map());

    // Bulk status
    const [bulkModal, setBulkModal] = useState(false);
    const [bulkSelections, setBulkSelections] = useState<Record<string, string>>({});
    const [bulkApplying, setBulkApplying] = useState(false);
    // List pagination
    const [listPage, setListPage] = useState(() => savedUi?.listPage ?? 0);
    const LIST_PAGE_SIZE = 100;
    // Drawing mode: hierarchy filter + bulk update
    const [drawingLeftTab, setDrawingLeftTab] = useState<'hierarchy' | 'filter'>(() => savedUi?.drawingLeftTab ?? 'hierarchy');
    const [drawingFilter, setDrawingFilter] = useState<Record<string, string[]>>(() => savedUi?.drawingFilter ?? {});
    const [drawingFilterViewMode, setDrawingFilterViewMode] = useState<'filter-only' | 'zoom-to-area'>(() => savedUi?.drawingFilterViewMode ?? 'filter-only');
    const [drawingFilterDropdown, setDrawingFilterDropdown] = useState<{ levelKey: string; options: string[]; label: string } | null>(null);
    const [drawingBulkModal, setDrawingBulkModal] = useState(false);
    const [drawingBulkSelections, setDrawingBulkSelections] = useState<Record<string, string>>({});
    const [drawingBulkApplying, setDrawingBulkApplying] = useState(false);
    // Region select tool
    const [regionTool, setRegionTool] = useState<'pan' | 'rect' | 'circle' | 'lasso'>('pan');
    const [regionDraft, setRegionDraft] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
    const [regionDrawingActive, setRegionDrawingActive] = useState(false);
    const [regionSelectedIds, setRegionSelectedIds] = useState<Set<string>>(new Set());
    const [regionShapes, setRegionShapes] = useState<RegionShape[]>([]);
    const [lassoPoints, setLassoPoints] = useState<{ x: number; y: number }[]>([]);
    const [spacePanHeld, setSpacePanHeld] = useState(false);
    const spacePanHeldRef = useRef(false);
    const lassoPointsRef = useRef<{ x: number; y: number }[]>([]);
    const [regionBulkModal, setRegionBulkModal] = useState(false);
    const [regionBulkSelections, setRegionBulkSelections] = useState<Record<string, string>>({});
    const [regionBulkApplying, setRegionBulkApplying] = useState(false);
    // Shared bulk-progress modal (covers all 3 bulk-apply flows)
    const [bulkProgress, setBulkProgress] = useState<{
        done: number; total: number; complete: boolean;
    } | null>(null);
    // Hierarchy ancestor expansion
    const [hierarchyAncestorKeys, setHierarchyAncestorKeys] = useState<Set<string>>(new Set());
    const [loading, setLoading] = useState(true);
    const [loadingMessage, setLoadingMessage] = useState('Syncing workspace…');
    const [mappedPointsLoading, setMappedPointsLoading] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [showRightPanel, setShowRightPanel] = useState(false);
    const [drawingAreaLayout, setDrawingAreaLayout] = useState<{ width: number; height: number } | null>(null);
    const [popupPos, setPopupPos] = useState<{ x: number; y: number } | null>(null);

    // Column mapping wizard
    const [mapping, setMapping] = useState<ColumnMapping | null>(null);
    const [previewData, setPreviewData] = useState<PreviewData | null>(null);
    const [showWizard, setShowWizard] = useState(false);

    // Settings modal
    const [showHierarchySettings, setShowHierarchySettings] = useState(false);

    // Non-intrusive toast for cross-page asset selection
    const [crossPageMsg, setCrossPageMsg] = useState<string | null>(null);

    // Single-asset focus: when set, only this asset's dot is visible on the canvas
    const [focusedAssetId, setFocusedAssetId] = useState<string | null>(null);

    // Pan and Zoom
    const scale = useRef(new Animated.Value(0.12)).current;
    const pan = useRef(new Animated.ValueXY()).current;
    const [scaleValue, setScaleValue] = useState(0.12);

    // Stable region-drag bookkeeping for web (offsetX/offsetY can be inconsistent while dragging)
    const regionDraftRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
    const regionDragRectRef = useRef<DOMRect | null>(null);

    const setRegionDraftBoth = useCallback((next: { x1: number; y1: number; x2: number; y2: number } | null) => {
        regionDraftRef.current = next;
        setRegionDraft(next);
    }, []);

    const getEventXYInCurrentTarget = useCallback((e: any) => {
        // Prefer robust clientX/clientY + boundingClientRect on web
        if (Platform.OS === 'web') {
            const ne = e?.nativeEvent ?? e;
            const rect: DOMRect | null =
                regionDragRectRef.current
                ?? e?.currentTarget?.getBoundingClientRect?.()
                ?? ne?.currentTarget?.getBoundingClientRect?.()
                ?? ne?.target?.getBoundingClientRect?.()
                ?? null;

            const clientX = ne?.clientX ?? null;
            const clientY = ne?.clientY ?? null;

            if (rect && clientX != null && clientY != null) {
                return { x: clientX - rect.left, y: clientY - rect.top };
            }

            // Fallback for cases where only pageX/pageY is present
            const pageX = ne?.pageX ?? null;
            const pageY = ne?.pageY ?? null;
            if (rect && pageX != null && pageY != null) {
                const sx = (typeof window !== 'undefined' ? window.scrollX : 0) || 0;
                const sy = (typeof window !== 'undefined' ? window.scrollY : 0) || 0;
                return { x: pageX - (rect.left + sx), y: pageY - (rect.top + sy) };
            }
        }

        // Native / fallback: RN provides locationX/locationY; web sometimes provides offsetX/offsetY
        const x = e?.nativeEvent?.locationX ?? e?.nativeEvent?.offsetX ?? 0;
        const y = e?.nativeEvent?.locationY ?? e?.nativeEvent?.offsetY ?? 0;
        return { x, y };
    }, []);

    useEffect(() => {
        scale.addListener(({ value }) => setScaleValue(value));
        return () => scale.removeAllListeners();
    }, [scale]);

    // Allow deep-linking into a specific workspace mode (does not change defaults).
    useEffect(() => {
        if (isMobile) {
            setMode('list');
            return;
        }
        // On refresh, prefer saved workspace mode over URL mode query.
        if (savedUi?.mode) {
            setMode(savedUi.mode);
            return;
        }
        if (initialMode === 'list' || initialMode === 'drawing') {
            setMode(initialMode as WorkspaceMode);
        }
    }, [initialMode, isMobile, savedUi?.mode]);

    const persistViewport = useCallback(() => {
        if (!projectId || !selectedDrawing?.id) return;
        patchWorkspaceUi(projectId, {
            selectedDrawingId: selectedDrawing.id,
            viewports: {
                [selectedDrawing.id]: {
                    scale: (scale as any)._value ?? scaleValue,
                    panX: (pan.x as any)._value ?? 0,
                    panY: (pan.y as any)._value ?? 0,
                },
            },
        });
    }, [projectId, selectedDrawing?.id, scaleValue, scale, pan]);

    const persistViewportRef = useRef(persistViewport);
    persistViewportRef.current = persistViewport;

    const panResponder = useRef(PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
            pan.setOffset({ x: (pan.x as any)._value, y: (pan.y as any)._value });
            pan.setValue({ x: 0, y: 0 });
        },
        onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false }),
        onPanResponderRelease: () => {
            pan.flattenOffset();
            persistViewportRef.current();
        },
    })).current;

    const handleZoomIn = () => {
        Animated.spring(scale, { toValue: Math.min(scaleValue * 1.5, 10), useNativeDriver: false }).start(() => persistViewportRef.current());
    };
    const handleZoomOut = () => {
        Animated.spring(scale, { toValue: Math.max(scaleValue * 0.6, 0.02), useNativeDriver: false }).start(() => persistViewportRef.current());
    };
    const handleResetZoom = () => {
        Animated.parallel([
            Animated.spring(scale, { toValue: 1, useNativeDriver: false }),
            Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false }),
        ]).start(() => persistViewportRef.current());
    };

    // ── Data loading ──────────────────────────────────────────────────────

    const loadAssets = useCallback(async () => {
        if (!projectId) return;
        try {
            const res = await assetApi.list(projectId);
            setAssetList(res.data);
        } catch (err) { console.error('Failed to load assets:', err); }
    }, [projectId]);

    const refreshStatsInBackground = useCallback(() => {
        if (!projectId) return;
        assetApi.getStats(projectId).then((res) => setStats(res.data)).catch(() => {});
    }, [projectId]);

    const cacheMappedPoints = useCallback((drawingId: string, points: MappedPoint[]) => {
        mappedPointsCacheRef.current.set(drawingId, points);
    }, []);

    const applyLocalAssetStatus = useCallback((updatedAsset: Asset) => {
        const statusCols = mapping?.status_columns || [];
        const statusColors = mapping?.status_colors || {};
        const { status, color } = getMappedPointDisplayColor(updatedAsset.data || {}, statusCols, statusColors);

        setAssetList((prev) => prev.map((a) => (a.id === updatedAsset.id ? updatedAsset : a)));
        setTree((prev) => patchTreeNodesBulk(prev, new Map([[updatedAsset.id, { status, color }]])));

        setMappedPoints((prev) => {
            const next = prev.map((pt) =>
                pt.id === updatedAsset.id
                    ? patchMappedPoint(pt, updatedAsset.data || {}, statusCols, statusColors)
                    : pt,
            );
            if (selectedDrawing?.id) cacheMappedPoints(selectedDrawing.id, next);
            return next;
        });

        setSelectedMapPoint((prev) =>
            prev?.id === updatedAsset.id
                ? patchMappedPoint(prev, updatedAsset.data || {}, statusCols, statusColors)
                : prev,
        );
    }, [mapping?.status_columns, mapping?.status_colors, selectedDrawing?.id, cacheMappedPoints]);

    const applyLocalBulkStatus = useCallback((
        assetIds: string[],
        updates: Record<string, string>,
    ) => {
        if (!assetIds.length || !Object.keys(updates).length) return;

        const statusCols = mapping?.status_columns || [];
        const statusColors = mapping?.status_colors || {};
        const idSet = new Set(assetIds);

        setAssetList((prev) => {
            const next = patchAssetsInList(prev, idSet, updates, statusCols);
            const treePatches = buildTreePatchesFromAssets(next, idSet, statusCols, statusColors);

            startTransition(() => {
                setTree((treePrev) => patchTreeNodesBulk(treePrev, treePatches));
                setMappedPoints((mpPrev) => {
                    const mpNext = patchMappedPointsBulk(mpPrev, idSet, updates, statusCols, statusColors);
                    if (selectedDrawing?.id) cacheMappedPoints(selectedDrawing.id, mpNext);
                    return mpNext;
                });
                setSelectedMapPoint((prev) => {
                    if (!prev || !idSet.has(prev.id)) return prev;
                    let data: Record<string, unknown> = { ...(prev.data || {}) };
                    for (const [field, value] of Object.entries(updates)) {
                        data = applyStatusCascadeToData(data, field, value, statusCols);
                    }
                    return patchMappedPoint(prev, data, statusCols, statusColors);
                });
                setSelectedAsset((prev) => {
                    if (!prev || !idSet.has(prev.id)) return prev;
                    let data: Record<string, unknown> = { ...(prev.data || {}) };
                    for (const [field, value] of Object.entries(updates)) {
                        data = applyStatusCascadeToData(data, field, value, statusCols);
                    }
                    return { ...prev, data: data as Record<string, any> };
                });
            });

            return next;
        });
    }, [mapping?.status_columns, mapping?.status_colors, selectedDrawing?.id, cacheMappedPoints]);

    const refreshWorkspaceData = useCallback(async () => {
        if (!projectId) return;
        try {
            const [projRes, bootstrapRes] = await Promise.all([
                projectApi.get(projectId),
                assetApi.bootstrap(projectId).catch(() => ({ data: { tree: [], stats: null, mapping: null, drawings: [] } })),
            ]);

            const { tree: treeData, stats, mapping, drawings } = bootstrapRes.data;
            const drawList = drawings || [];

            setProject(projRes.data);
            setTree(Array.isArray(treeData) ? treeData : []);
            setStats(stats);
            if (mapping) setMapping(mapping);
            setDrawings(drawList);
            patchWorkspaceUi(projectId, { projectName: projRes.data?.name });

            if (drawList.length > 0) {
                const savedId = loadWorkspaceUi(projectId)?.selectedDrawingId;
                const match = savedId ? drawList.find((d: Drawing) => d.id === savedId) : null;
                setSelectedDrawing((prev) => {
                    if (prev && drawList.some((d: Drawing) => d.id === prev.id)) return prev;
                    return match ?? drawList[0];
                });
            }
        } catch (err: any) {
            const status = err?.response?.status;
            if (status === 404 || status === 403) {
                console.warn(`Project ${projectId} not accessible (${status}), redirecting to dashboard`);
                router.replace('/');
                return;
            }
            console.error('Failed to refresh project:', err);
        }
    }, [projectId, router]);

    const bootstrapWorkspace = useCallback(async () => {
        if (!projectId) return;
        setLoading(true);
        setLoadingMessage('Loading project…');
        try {
            const [projRes, bootstrapRes, assetsRes] = await Promise.all([
                projectApi.get(projectId),
                assetApi.bootstrap(projectId).catch(() => ({ data: { tree: [], stats: null, mapping: null, drawings: [] } })),
                assetApi.list(projectId).catch(() => ({ data: [] })),
            ]);

            const { tree: treeData, stats, mapping, drawings } = bootstrapRes.data;
            const drawList = drawings || [];

            setProject(projRes.data);
            setTree(Array.isArray(treeData) ? treeData : []);
            setStats(stats);
            if (mapping) setMapping(mapping);
            setDrawings(drawList);
            patchWorkspaceUi(projectId, { projectName: projRes.data?.name });

            setLoadingMessage('Loading assets…');
            const nextAssets = assetsRes.data ?? [];
            setAssetList(nextAssets);

            const persistedSelectedAssetId = String(savedUi?.selectedAssetId || '');
            if (persistedSelectedAssetId) {
                const persistedAsset = nextAssets.find((a: Asset) => a.id === persistedSelectedAssetId) || null;
                setSelectedAsset(persistedAsset);
            }

            if (drawList.length > 0) {
                const savedId = loadWorkspaceUi(projectId)?.selectedDrawingId;
                const match = savedId ? drawList.find((d: Drawing) => d.id === savedId) : null;
                const targetDrawing = match ?? drawList[0];
                setSelectedDrawing(targetDrawing);

                if (targetDrawing?.id) {
                    setLoadingMessage('Preparing drawing…');
                    skipNextMappedPointsLoadRef.current = targetDrawing.id;
                    await assetApi.pixelMap(projectId, targetDrawing.id).catch(() => { });
                    const ptRes = await assetApi.getMappedPoints(projectId, targetDrawing.id).catch(() => ({ data: [] }));
                    const points = ptRes.data ?? [];
                    cacheMappedPoints(targetDrawing.id, points);
                    setMappedPoints(points);
                }
            }
        } catch (err: any) {
            const status = err?.response?.status;
            if (status === 404 || status === 403) {
                console.warn(`Project ${projectId} not accessible (${status}), redirecting to dashboard`);
                router.replace('/');
                return;
            }
            console.error('Failed to load project:', err);
        } finally {
            setLoading(false);
        }
    }, [projectId, router]);

    useEffect(() => { bootstrapWorkspace(); }, [bootstrapWorkspace]);

    // Restore saved pan/zoom when the active drawing page changes (incl. after refresh).
    useLayoutEffect(() => {
        if (!projectId || !selectedDrawing?.id) return;
        const vp = loadWorkspaceUi(projectId)?.viewports?.[selectedDrawing.id];
        if (!vp) return;
        scale.setValue(vp.scale);
        pan.setOffset({ x: 0, y: 0 });
        pan.setValue({ x: vp.panX, y: vp.panY });
        setScaleValue(vp.scale);
    }, [projectId, selectedDrawing?.id, scale, pan]);

    // Persist non-viewport UI (filters, mode, list state) across refresh.
    useEffect(() => {
        if (!projectId) return;
        const t = setTimeout(() => {
            patchWorkspaceUi(projectId, {
                mode,
                drawingFilter,
                drawingFilterViewMode,
                drawingLeftTab,
                selectedDrawingId: selectedDrawing?.id ?? null,
                selectedAssetId: selectedAsset?.id ?? null,
                assetSearch,
                assetStatusFilter,
                listPage,
            });
        }, 400);
        return () => clearTimeout(t);
    }, [
        projectId,
        mode,
        drawingFilter,
        drawingFilterViewMode,
        drawingLeftTab,
        selectedDrawing?.id,
        selectedAsset?.id,
        assetSearch,
        assetStatusFilter,
        listPage,
    ]);

    // Debounced viewport persistence when scale changes (e.g. zoom buttons / wheel).
    useEffect(() => {
        if (!projectId || !selectedDrawing?.id) return;
        const t = setTimeout(() => persistViewport(), 300);
        return () => clearTimeout(t);
    }, [projectId, selectedDrawing?.id, scaleValue, persistViewport]);

    // Load project members for assignee picker (2D)
    useEffect(() => {
        if (!projectId) return;
        let active = true;
        projectApi.members(projectId as string)
            .then((res) => { if (active) setMembers2d(res.data || []); })
            .catch(() => { if (active) setMembers2d([]); });
        return () => { active = false; };
    }, [projectId]);

    // Permissions: can assign tasks + can view all assignments + current user email.
    // Fetches getMe() and project members in parallel (single effect, two API calls
    // instead of the previous four from two separate effects).
    useEffect(() => {
        if (!projectId) return;
        let active = true;
        setAssignmentPermissionResolved(false);
        (async () => {
            try {
                const [me, memRes] = await Promise.all([
                    adminApi.getMe().then((r) => r.data).catch(() => null),
                    projectApi.members(projectId as string).catch(() => ({ data: [] })),
                ]);
                if (!me) {
                    if (active) {
                        setCanAssignTasks(false);
                        setCanViewAllAssignments(false);
                    }
                    return;
                }
                if (active) setMyEmail(String(me.email || '').toLowerCase());
                if (me.is_global_admin) {
                    if (active) {
                        setCanAssignTasks(true);
                        setCanViewAllAssignments(true);
                    }
                    return;
                }
                const list = (memRes as any)?.data || [];
                const my = list.find(
                    (m: any) => String(m.email || '').toLowerCase() === String(me.email || '').toLowerCase(),
                );
                const isProjectAdmin = String(my?.role || '').toLowerCase() === 'admin';
                if (active) {
                    setCanAssignTasks(isProjectAdmin);
                    setCanViewAllAssignments(isProjectAdmin);
                }
            } catch {
                if (active) {
                    setCanAssignTasks(false);
                    setCanViewAllAssignments(false);
                }
            } finally {
                if (active) setAssignmentPermissionResolved(true);
            }
        })();
        return () => { active = false; };
    }, [projectId]);

    // Default assignee focus:
    // - members: lock to self (shows due dates + pages for their own assignments)
    // - admins: allow choose anyone (null means no highlight)
    useEffect(() => {
        if (!assignmentPermissionResolved) return;
        if (!myEmail) return;
        if (canViewAllAssignments) return;
        setAssigneeEmailList(myEmail);
        setAssigneeEmail2d(myEmail);
    }, [myEmail, canViewAllAssignments, assignmentPermissionResolved]);

    // 2D: when assignee changes, fetch assigned stage tasks and derive pages list
    useEffect(() => {
        if (!projectId) return;
        if (!assigneeEmail2d) {
            setAssigneePages([]);
            setAssigneeAssetIds(new Set());
            setAssigneeAssetDrawingId(new Map());
            setAssigneeDueByAssetId2d(new Map());
            setAssigneeStageColsByAssetId2d(new Map());
            return;
        }
        let active = true;
        (async () => {
            try {
                // Admin-only endpoint; if unauthorized, fall back to empty (still keeps UI usable)
                const tRes = await assetApi.listStageTasks(projectId as string, { assigned_to_email: assigneeEmail2d }).catch(() => ({ data: [] }));
                const tasks = (tRes as any)?.data || [];
                const ids = new Set<string>();
                const dueByAsset = new Map<string, string | undefined>();
                const stageColsByAsset = new Map<string, Set<string>>();
                for (const t of tasks) for (const aid of (t.asset_ids || [])) ids.add(String(aid));
                for (const t of tasks) {
                    const due = t?.due_date ? String(t.due_date).slice(0, 10) : undefined;
                    const statusCol = t?.status_column ? String(t.status_column) : '';
                    for (const aid of (t.asset_ids || [])) {
                        const key = String(aid);
                        const prev = dueByAsset.get(key);
                        // store earliest due date (string compare works for YYYY-MM-DD)
                        if (!prev) dueByAsset.set(key, due);
                        else if (due && prev && due < prev) dueByAsset.set(key, due);
                        else if (due && !prev) dueByAsset.set(key, due);

                        if (statusCol) {
                            const s = stageColsByAsset.get(key) || new Set<string>();
                            s.add(statusCol);
                            stageColsByAsset.set(key, s);
                        }
                    }
                }
                const idList = Array.from(ids);
                if (!idList.length) {
                    if (!active) return;
                    setAssigneePages([]);
                    setAssigneeAssetIds(new Set());
                    setAssigneeAssetDrawingId(new Map());
                    setAssigneeDueByAssetId2d(new Map());
                    setAssigneeStageColsByAssetId2d(new Map());
                    return;
                }

                const mapRes = await assetApi.assetDrawings(projectId as string, idList).catch(() => ({ data: [] }));
                const rows = (mapRes as any)?.data || [];
                const byAsset = new Map<string, string>();
                const byDrawing = new Map<string, number>();
                const minDueByDrawing = new Map<string, string>();
                for (const r of rows) {
                    const aid = String(r.asset_id);
                    const did = r.drawing_id ? String(r.drawing_id) : '';
                    if (!did) continue;
                    byAsset.set(aid, did);
                    byDrawing.set(did, (byDrawing.get(did) || 0) + 1);
                    const due = dueByAsset.get(aid);
                    if (due) {
                        const prev = minDueByDrawing.get(did);
                        if (!prev || due < prev) minDueByDrawing.set(did, due);
                    }
                }

                const pages = Array.from(byDrawing.entries())
                    .map(([did, count]) => {
                        const d = drawings.find((x) => x.id === did);
                        const label = d?.original_filename || `Page ${did}`;
                        const min_due = minDueByDrawing.get(did);
                        return { drawing_id: did, label, count, min_due };
                    })
                    .sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label));

                if (!active) return;
                setAssigneePages(pages);
                setAssigneeAssetIds(ids);
                setAssigneeAssetDrawingId(byAsset);
                setAssigneeDueByAssetId2d(dueByAsset);
                setAssigneeStageColsByAssetId2d(stageColsByAsset);
            } catch {
                if (!active) return;
                setAssigneePages([]);
                setAssigneeAssetIds(new Set());
                setAssigneeAssetDrawingId(new Map());
                setAssigneeDueByAssetId2d(new Map());
                setAssigneeStageColsByAssetId2d(new Map());
            }
        })();
    }, [projectId, assigneeEmail2d, drawings]);

    // If user switches assignee, default to unfinished tasks (most common).
    useEffect(() => {
        if (!assigneeEmail2d) return;
        setAssigneeTaskStatus2d('unfinished');
    }, [assigneeEmail2d]);

    useEffect(() => {
        if (!selectedAsset) return;
        const next = assetList.find((a) => a.id === selectedAsset.id);
        if (next) setSelectedAsset(next);
    }, [assetList, selectedAsset]);

    const assetById = useMemo(() => {
        const m = new Map<string, Asset>();
        for (const a of assetList) m.set(a.id, a);
        return m;
    }, [assetList]);

    const assigneeHighlightIdsForPage = useMemo(() => {
        if (!assigneeEmail2d || !selectedDrawing?.id) return new Set<string>();
        const did = selectedDrawing.id;
        const s = new Set<string>();
        const isFilled = (val: any) => val != null && String(val).trim() !== '';
        for (const aid of assigneeAssetIds) {
            if (assigneeAssetDrawingId.get(aid) !== did) continue;

            if (assigneeTaskStatus2d === 'all') {
                s.add(aid);
                continue;
            }

            const a = assetById.get(aid);
            const cols = assigneeStageColsByAssetId2d.get(aid);
            if (!a || !cols || cols.size === 0) {
                // If we cannot evaluate, keep it visible to avoid hiding unexpectedly.
                s.add(aid);
                continue;
            }
            const data: any = (a as any).data || {};
            const allDone = Array.from(cols).every((c) => isFilled(data?.[c]));
            if (assigneeTaskStatus2d === 'unfinished' && !allDone) s.add(aid);
            if (assigneeTaskStatus2d === 'finished' && allDone) s.add(aid);
        }
        return s;
    }, [
        assigneeEmail2d,
        selectedDrawing?.id,
        assigneeAssetIds,
        assigneeAssetDrawingId,
        assigneeTaskStatus2d,
        assigneeStageColsByAssetId2d,
        assetById,
    ]);

    // Page counts filtered by the current status tab (Unfinished / Finished / All)
    const filteredAssigneePages = useMemo(() => {
        if (!assigneePages.length) return assigneePages;
        if (assigneeTaskStatus2d === 'all') return assigneePages;
        const isFilled = (val: any) => val != null && String(val).trim() !== '';
        return assigneePages.map((page) => {
            let count = 0;
            for (const aid of assigneeAssetIds) {
                if (assigneeAssetDrawingId.get(aid) !== page.drawing_id) continue;
                const a = assetById.get(aid);
                const cols = assigneeStageColsByAssetId2d.get(aid);
                if (!a || !cols || cols.size === 0) {
                    // cannot evaluate — include in unfinished bucket only
                    if (assigneeTaskStatus2d === 'unfinished') count++;
                    continue;
                }
                const data: any = (a as any).data || {};
                const allDone = Array.from(cols).every((c) => isFilled(data?.[c]));
                if (assigneeTaskStatus2d === 'unfinished' && !allDone) count++;
                if (assigneeTaskStatus2d === 'finished' && allDone) count++;
            }
            return { ...page, count };
        });
    }, [
        assigneePages,
        assigneeTaskStatus2d,
        assigneeAssetIds,
        assigneeAssetDrawingId,
        assigneeStageColsByAssetId2d,
        assetById,
    ]);

    // Per-page asset detail rows (label + due date), matching the current status filter.
    const assigneePageAssets = useMemo(() => {
        const labelById = new Map<string, string>();
        for (const pt of mappedPoints) labelById.set(pt.id, pt.label || pt.id);
        const isFilled = (val: any) => val != null && String(val).trim() !== '';
        const m = new Map<string, { id: string; label: string; due?: string }[]>();
        for (const aid of assigneeAssetIds) {
            const did = assigneeAssetDrawingId.get(aid);
            if (!did) continue;
            // Apply same status filter as filteredAssigneePages
            if (assigneeTaskStatus2d !== 'all') {
                const a = assetById.get(aid);
                const cols = assigneeStageColsByAssetId2d.get(aid);
                if (a && cols && cols.size > 0) {
                    const data: any = (a as any).data || {};
                    const allDone = Array.from(cols).every((c) => isFilled(data?.[c]));
                    if (assigneeTaskStatus2d === 'unfinished' && allDone) continue;
                    if (assigneeTaskStatus2d === 'finished' && !allDone) continue;
                }
            }
            const due = assigneeDueByAssetId2d.get(aid);
            const a = assetById.get(aid);
            const label = labelById.get(aid) || a?.unique_id || aid;
            const arr = m.get(did) || [];
            arr.push({ id: aid, label, due });
            m.set(did, arr);
        }
        // Sort each page's list by due date then label
        m.forEach(arr => arr.sort((a, b) => {
            if (a.due && b.due) return a.due.localeCompare(b.due);
            if (a.due) return -1;
            if (b.due) return 1;
            return (a.label || '').localeCompare(b.label || '');
        }));
        return m;
    }, [
        assigneeAssetIds,
        assigneeAssetDrawingId,
        assigneeDueByAssetId2d,
        assigneeTaskStatus2d,
        assetById,
        assigneeStageColsByAssetId2d,
        mappedPoints,
    ]);

    const assigneeOptions = useMemo(() => {
        const opts = (members2d || [])
            .map((m) => ({ email: String(m.email || '').toLowerCase(), label: m.full_name ? `${m.full_name} (${m.email})` : String(m.email) }))
            .filter((o) => !!o.email);
        // remove dupes
        const seen = new Set<string>();
        const out: { email: string; label: string }[] = [];
        for (const o of opts) { if (!seen.has(o.email)) { seen.add(o.email); out.push(o); } }
        out.sort((a, b) => a.label.localeCompare(b.label));
        // members should only see themselves
        if (!canViewAllAssignments && myEmail) {
            const me = out.find((o) => o.email === myEmail);
            return me ? [me] : out.slice(0, 1);
        }
        return out;
    }, [members2d, canViewAllAssignments, myEmail]);

    // 1D list: fetch assignment map for selected assignee (admins can pick anyone).
    useEffect(() => {
        if (!projectId) return;
        if (!assigneeEmailList) {
            setAssigneeDueByAssetIdList(new Map());
            setAssigneeStageColsByAssetIdList(new Map());
            return;
        }
        let active = true;
        (async () => {
            try {
                const tRes = await assetApi.listStageTasks(projectId as string, { assigned_to_email: assigneeEmailList }).catch(() => ({ data: [] }));
                const tasks = (tRes as any)?.data || [];
                const dueByAsset = new Map<string, string | undefined>();
                const stageColsByAsset = new Map<string, Set<string>>();
                for (const t of tasks) {
                    const due = t?.due_date ? String(t.due_date).slice(0, 10) : undefined;
                    const statusCol = t?.status_column ? String(t.status_column) : '';
                    for (const aid of (t.asset_ids || [])) {
                        const key = String(aid);
                        const prev = dueByAsset.get(key);
                        if (!prev) dueByAsset.set(key, due);
                        else if (due && prev && due < prev) dueByAsset.set(key, due);
                        else if (due && !prev) dueByAsset.set(key, due);

                        if (statusCol) {
                            const s = stageColsByAsset.get(key) || new Set<string>();
                            s.add(statusCol);
                            stageColsByAsset.set(key, s);
                        }
                    }
                }
                if (!active) return;
                setAssigneeDueByAssetIdList(dueByAsset);
                setAssigneeStageColsByAssetIdList(stageColsByAsset);
            } catch {
                if (!active) return;
                setAssigneeDueByAssetIdList(new Map());
                setAssigneeStageColsByAssetIdList(new Map());
            }
        })();
        return () => { active = false; };
    }, [projectId, assigneeEmailList]);

    // If user switches list assignee, default to all task states (unfinished-only often hides every asset).
    useEffect(() => {
        if (!assigneeEmailList) return;
        setAssigneeTaskStatusList('all');
    }, [assigneeEmailList]);

    const handleAssigneePagePress = useCallback(async (drawingId: string) => {
        const target = drawings.find((d) => d.id === drawingId);
        if (!target) return;
        setSelectedDrawing(target);
        selectedDrawingIdRef.current = target.id;
        setSelectedMapPoint(null);
        setPopupPos(null);
        if (!projectId) return;

        const cached = mappedPointsCacheRef.current.get(target.id);
        if (cached) {
            setMappedPoints(cached);
            setMappedPointsLoading(false);
            assetApi.getMappedPoints(projectId as string, target.id)
                .then((ptRes) => {
                    const points = ptRes.data ?? [];
                    cacheMappedPoints(target.id, points);
                    if (selectedDrawingIdRef.current === target.id) setMappedPoints(points);
                })
                .catch(() => {});
            return;
        }

        setMappedPoints([]);
        setMappedPointsLoading(true);
        try {
            const ptRes = await assetApi.getMappedPoints(projectId as string, target.id).catch(() => ({ data: [] }));
            const points = ptRes.data ?? [];
            cacheMappedPoints(target.id, points);
            setMappedPoints(points);
        } finally {
            setMappedPointsLoading(false);
        }
    }, [drawings, projectId, cacheMappedPoints]);

    // Load mapped points when the user switches drawing pages (initial page loaded in bootstrap).
    useEffect(() => {
        if (!projectId || !selectedDrawing?.id) {
            setMappedPointsLoading(false);
            return;
        }
        if (skipNextMappedPointsLoadRef.current === selectedDrawing.id) {
            skipNextMappedPointsLoadRef.current = null;
            setMappedPointsLoading(false);
            return;
        }

        const drawingId = selectedDrawing.id;
        const cached = mappedPointsCacheRef.current.get(drawingId);
        if (cached) {
            setMappedPoints(cached);
            setMappedPointsLoading(false);
            let cancelled = false;
            (async () => {
                try {
                    const res = await assetApi.getMappedPoints(projectId, drawingId);
                    if (cancelled) return;
                    const points = res.data ?? [];
                    cacheMappedPoints(drawingId, points);
                    setMappedPoints(points);
                } catch {
                    if (!cancelled && !mappedPointsCacheRef.current.has(drawingId)) setMappedPoints([]);
                }
            })();
            return () => { cancelled = true; };
        }

        let cancelled = false;
        setMappedPointsLoading(true);
        (async () => {
            try {
                await assetApi.pixelMap(projectId, drawingId).catch(() => { });
                const res = await assetApi.getMappedPoints(projectId, drawingId);
                if (cancelled) return;
                const points = res.data ?? [];
                cacheMappedPoints(drawingId, points);
                setMappedPoints(points);
            } catch {
                if (!cancelled) setMappedPoints([]);
            } finally {
                if (!cancelled) setMappedPointsLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [projectId, selectedDrawing?.id, cacheMappedPoints]);

    useEffect(() => {
        selectedDrawingIdRef.current = selectedDrawing?.id ?? null;
    }, [selectedDrawing?.id]);

    useEffect(() => {
        if (!selectedDrawing?.id || !drawingAreaLayout || !selectedDrawing.width_px || !selectedDrawing.height_px) return;
        if (!projectId) return;

        const savedVp = loadWorkspaceUi(projectId)?.viewports?.[selectedDrawing.id];
        if (savedVp || fittedDrawingsRef.current.has(selectedDrawing.id)) return;

        fittedDrawingsRef.current.add(selectedDrawing.id);
        const s = Math.min(
            drawingAreaLayout.width / selectedDrawing.width_px,
            drawingAreaLayout.height / selectedDrawing.height_px,
        ) * 0.92;
        const fitted = Math.max(0.005, s);
        Animated.spring(scale, { toValue: fitted, useNativeDriver: false }).start(() => {
            setScaleValue(fitted);
            persistViewportRef.current();
        });
        Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
    }, [selectedDrawing?.id, selectedDrawing?.width_px, selectedDrawing?.height_px, drawingAreaLayout, projectId]);

    // ── File upload handlers ──────────────────────────────────────────────

    const handleExcelUpload = async (file: any) => {
        if (!projectId) return;
        try {
            setUploading(true);
            const res = await uploadApi.preview(projectId, file);
            setPreviewData(res.data);
            setShowWizard(true);
        } catch (err: any) {
            const msg = err?.response?.data?.detail || 'Upload failed';
            if (Platform.OS === 'web') window.alert(msg);
        } finally { setUploading(false); }
    };

    const handleWizardConfirm = async (wizardMapping: any) => {
        if (!projectId || !previewData) return;
        setUploading(true);
        setShowWizard(false);

        let jobId = '';
        let totalRows = 0;
        try {
            const prepRes = await uploadApi.confirmPrepare(projectId, {
                file_id: previewData.file_id,
                ...wizardMapping,
            });
            jobId = prepRes.data.job_id;
            totalRows = prepRes.data.total_rows ?? 0;
        } catch (err: any) {
            setUploading(false);
            const msg = err?.response?.data?.detail || err?.message || 'Prepare failed';
            if (Platform.OS === 'web') window.alert(String(msg));
            return;
        }

        const CHUNK = 200;
        let inserted = 0;
        setBulkProgress({ done: 0, total: totalRows, complete: false });
        try {
            let offset = 0;
            while (offset < totalRows) {
                const chunkRes = await uploadApi.confirmChunk(projectId, jobId, offset, CHUNK);
                inserted += chunkRes.data.inserted ?? 0;
                offset = chunkRes.data.offset ?? (offset + CHUNK);
                setBulkProgress({
                    done: inserted,
                    total: totalRows,
                    complete: false,
                });
                if (chunkRes.data.is_last) break;
            }
        } catch (err: any) {
            setBulkProgress(null);
            setUploading(false);
            const msg = err?.response?.data?.detail || err?.message || 'Import failed';
            if (Platform.OS === 'web') window.alert(String(msg));
            return;
        }

        setPreviewData(null);
        mappedPointsCacheRef.current.clear();
        const pageMapping: Record<string, string> = wizardMapping.page_mapping || {};
        const mappedDrawingIds = Object.keys(pageMapping).length > 0
            ? [...new Set(Object.values(pageMapping))] as string[]
            : selectedDrawing ? [selectedDrawing.id] : [];

        try {
            await Promise.all([
                refreshWorkspaceData(),
                loadAssets(),
                ...mappedDrawingIds.map((drawingId) => assetApi.pixelMap(projectId, drawingId).catch(() => {})),
            ]);
            if (selectedDrawing) {
                const ptRes = await assetApi.getMappedPoints(projectId, selectedDrawing.id);
                const points = ptRes.data ?? [];
                cacheMappedPoints(selectedDrawing.id, points);
                setMappedPoints(points);
            }
            setBulkProgress({ done: inserted, total: totalRows, complete: true });
            if (Platform.OS === 'web') window.alert('Import complete!');
        } catch (err: any) {
            setBulkProgress(null);
            const msg = err?.response?.data?.detail || err?.message || 'Import failed';
            if (Platform.OS === 'web') window.alert(String(msg));
        } finally {
            setUploading(false);
        }
    };

    const handlePdfUpload = async (fileOrFiles: any) => {
        if (!projectId) return;
        try {
            setUploading(true);
            const filesArr = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
            const res = filesArr.length > 1
                ? await uploadApi.drawingMulti(projectId, filesArr)
                : await uploadApi.drawing(projectId, filesArr[0]);
            const pages: Drawing[] = Array.isArray(res.data) ? res.data : [res.data];
            setDrawings((prev) => [...prev, ...pages]);
            setSelectedDrawing(pages[0]);
            // Parallel: pixel-map all pages + reload project data at once
            await Promise.all([
                refreshWorkspaceData(),
                ...pages.map(page => assetApi.pixelMap(projectId, page.id).catch(() => {})),
            ]);
            const ptRes = await assetApi.getMappedPoints(projectId, pages[0].id).catch(() => ({ data: [] }));
            const points = ptRes.data ?? [];
            cacheMappedPoints(pages[0].id, points);
            setMappedPoints(points);
        } catch (err: any) {
            const msg = err?.response?.data?.detail || 'Upload failed';
            if (Platform.OS === 'web') window.alert(msg);
        } finally { setUploading(false); }
    };

    const triggerExcelUpload = () => {
        if (Platform.OS === 'web') {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.xlsx,.xls,.csv';
            input.onchange = (e: any) => { const file = e.target.files?.[0]; if (file) handleExcelUpload(file); };
            input.click();
        }
    };

    const triggerPdfUpload = () => {
        if (Platform.OS === 'web') {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.pdf';
            (input as any).multiple = true;
            input.onchange = (e: any) => {
                const fs = Array.from(e.target.files || []);
                if (fs.length === 1) handlePdfUpload(fs[0]);
                else if (fs.length > 1) handlePdfUpload(fs);
            };
            input.click();
        }
    };

    const handleExport = () => {
        if (!projectId) return;
        const url = uploadApi.exportExcel(projectId);
        if (Platform.OS === 'web') window.open(url, '_blank');
    };

    // ── Asset interaction ─────────────────────────────────────────────────

    const confirmOpenDifferentPage = (targetName: string) => {
        const msg = `Selected asset belongs to a different page (${targetName}). Open it now?`;
        if (Platform.OS === 'web') {
            return Promise.resolve(window.confirm(msg));
        }
        return new Promise<boolean>((resolve) => {
            Alert.alert(
                'Open different page?',
                msg,
                [
                    { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                    { text: 'Open', style: 'default', onPress: () => resolve(true) },
                ]
            );
        });
    };

    const handleSelectAsset = async (assetId: string) => {
        if (!projectId) return;
        try {
            // Open panel instantly using the locally-cached asset (no round-trip wait).
            // The GET below refreshes with fresh server data in the background.
            // A functional-update guard prevents a slow response for asset A from
            // overwriting a faster selection of asset B made while A was still loading.
            const cachedAsset = assetList.find((a) => a.id === assetId) ?? null;
            if (cachedAsset) {
                setSelectedAsset(cachedAsset);
                if (isWeb) setShowRightPanel(true);
                else if (isMobile) setMobileSheet('details');
            }

            const res = await assetApi.get(projectId, assetId);
            const asset = res.data as Asset;
            // Guard: discard this response if the user has already switched to another asset.
            setSelectedAsset((prev) => (prev?.id === assetId ? asset : prev));
            if (!cachedAsset) {
                if (isWeb) setShowRightPanel(true);
                else if (isMobile) setMobileSheet('details');
            }

            // In 2D mode, block selection of assets that belong to a different page.
            const assetDrawingId = (asset as any)?.drawing_id as string | null | undefined;
            if (mode === 'drawing' && assetDrawingId && selectedDrawing?.id && assetDrawingId !== selectedDrawing.id) {
                const target = drawings.find((d) => d.id === assetDrawingId);
                const pageName = target?.original_filename || `Page ${assetDrawingId}`;
                setCrossPageMsg(`This asset belongs to another page (${pageName}).`);
                return;
            }

            const ancestors = findAncestorKeys(tree, assetId);
            if (ancestors) {
                setHierarchyAncestorKeys(ancestors);
                setDrawingLeftTab('hierarchy');
            }
            const pt = mappedPoints.find((p: MappedPoint) => p.id === assetId);
            if (pt) {
                setSelectedMapPoint(pt);
                if (drawingAreaLayout && selectedDrawing) {
                    const areaW = drawingAreaLayout.width;
                    const areaH = drawingAreaLayout.height;
                    const dW = selectedDrawing.width_px ?? 1;
                    const dH = selectedDrawing.height_px ?? 1;
                    const panXV = (pan.x as any)._value ?? 0;
                    const panYV = (pan.y as any)._value ?? 0;
                    const originX = (areaW - dW * scaleValue) / 2 + panXV;
                    const originY = (areaH - dH * scaleValue) / 2 + panYV;
                    setPopupPos({ x: originX + pt.canvas_x * scaleValue, y: originY + pt.canvas_y * scaleValue });
                }
            }
        } catch (err) { console.error('Failed to load asset:', err); }
    };

    const handleUpdateStatus = async (field: string, value: string) => {
        if (!projectId || !selectedAsset) return;
        try {
            const res = await assetApi.updateStatus(projectId, selectedAsset.id, { [field]: value });
            setSelectedAsset(res.data);
            applyLocalAssetStatus(res.data);
            refreshStatsInBackground();
        } catch (err) { console.error('Failed to update status:', err); }
    };

    const handlePopupUpdateStatus = async (assetId: string, field: string, value: string) => {
        if (!projectId) return;
        try {
            const res = await assetApi.updateStatus(projectId, assetId, { [field]: value });
            applyLocalAssetStatus(res.data);
            if (selectedAsset?.id === assetId) setSelectedAsset(res.data);
            refreshStatsInBackground();
        } catch (err) { console.error('Popup status update failed:', err); }
    };

    // ── Hierarchy settings ────────────────────────────────────────────────

    const handleHierarchyReorder = async (newOrder: string[]) => {
        if (!projectId) return;
        try {
            await assetApi.updateHierarchy(projectId, newOrder);
            const [treeRes, mapRes] = await Promise.all([
                assetApi.getTree(projectId),
                assetApi.getMapping(projectId),
            ]);
            setTree(treeRes.data);
            if (mapRes.data) setMapping(mapRes.data);
        } catch (err) { console.error('Failed to update hierarchy:', err); }
    };

    // ── Status helpers ────────────────────────────────────────────────────

    const getAssetStatusLabel = (asset: Asset): 'pending' | 'complete' => {
        const statusCols = mapping?.status_columns || [];
        if (statusCols.length === 0) return 'pending';
        const data = asset.data || {};
        const filled = statusCols.filter(c => data[c] != null && String(data[c]).trim() !== '').length;
        return filled === statusCols.length ? 'complete' : 'pending';
    };

    // ── Stage tasks (assigned to current user) for 1D filters/indicators ──
    const [myStageTasks, setMyStageTasks] = useState<StageTask[]>([]);
    useEffect(() => {
        if (!projectId) return;
        let active = true;
        assetApi.listMyStageTasks(projectId as string)
            .then((res: any) => { if (active) setMyStageTasks(res.data || []); })
            .catch(() => { if (active) setMyStageTasks([]); });
        return () => { active = false; };
    }, [projectId]);

    // Auto-dismiss the cross-page toast after 3 seconds
    useEffect(() => {
        if (!crossPageMsg) return;
        const t = setTimeout(() => setCrossPageMsg(null), 3000);
        return () => clearTimeout(t);
    }, [crossPageMsg]);

    // Clear hierarchy focus whenever the user switches to a different drawing page
    useEffect(() => {
        setFocusedAssetId(null);
    }, [selectedDrawing?.id]);

    // Hold Space (web) for temporary pan while a draw tool is active
    useEffect(() => {
        if (Platform.OS !== 'web' || typeof window === 'undefined') return;
        const isTypingTarget = (target: EventTarget | null) => {
            const el = target as HTMLElement | null;
            if (!el) return false;
            const tag = el.tagName;
            return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
        };
        const releaseSpacePan = () => {
            spacePanHeldRef.current = false;
            setSpacePanHeld(false);
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.code !== 'Space' && e.key !== ' ') return;
            if (e.repeat || isTypingTarget(e.target)) return;
            e.preventDefault();
            spacePanHeldRef.current = true;
            setSpacePanHeld(true);
        };
        const onKeyUp = (e: KeyboardEvent) => {
            if (e.code !== 'Space' && e.key !== ' ') return;
            releaseSpacePan();
        };
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', releaseSpacePan);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('blur', releaseSpacePan);
        };
    }, []);

    // Region selections are page-local — clear when switching drawings
    useEffect(() => {
        setRegionShapes([]);
        setRegionSelectedIds(new Set());
        setRegionDraftBoth(null);
        setRegionDrawingActive(false);
        lassoPointsRef.current = [];
        setLassoPoints([]);
    }, [selectedDrawing?.id, setRegionDraftBoth]);

    const myTaskDueByAssetId = useMemo(() => {
        const m = new Map<string, string | null>();
        for (const t of myStageTasks) {
            const due = t.due_date ? String(t.due_date).slice(0, 10) : null;
            for (const aid of (t.asset_ids || [])) {
                const prev = m.get(aid);
                if (!prev) m.set(aid, due);
                else if (prev && due && due < prev) m.set(aid, due);
                else if (!prev && due) m.set(aid, due);
            }
        }
        return m;
    }, [myStageTasks]);

    const filteredAssets = useMemo(() => {
        if (mode !== 'list') return [];

        return assetList.filter((a) => {
            const status = getAssetStatusLabel(a);
            if (!showCompletedAssets && assetStatusFilter !== 'complete') {
                if (status === 'complete') return false;
            }
            if (assetStatusFilter !== 'all') {
                if (assetStatusFilter === 'pending' || assetStatusFilter === 'complete') {
                    if (status !== assetStatusFilter) return false;
                } else if (assetStatusFilter.includes(':')) {
                    const [col, state] = assetStatusFilter.split(':');
                    const val = a.data?.[col];
                    const isFilled = val != null && String(val).trim() !== '';
                    if (state === 'filled' && !isFilled) return false;
                    if (state === 'empty' && isFilled) return false;
                }
            }
            for (const [key, value] of Object.entries(columnFilters)) {
                if (!value || value.length === 0) continue;
                if (key === '__task_due__') {
                    const due = myTaskDueByAssetId.get(a.id) || '';
                    if (value.includes('__none__')) {
                        if (due) return false;
                    } else if (!value.includes(due)) {
                        return false;
                    }
                    continue;
                }
                if (key === '__task_any__') {
                    const has = myTaskDueByAssetId.has(a.id);
                    if (value.includes('yes') && !has) return false;
                    if (value.includes('no') && has) return false;
                    continue;
                }
                const cell = a.data?.[key] != null ? String(a.data[key]) : '';
                if (!value.includes(cell)) return false;
            }
            if (!assetSearch.trim()) return true;
            const q = assetSearch.toLowerCase();
            const fields = [a.unique_id, ...(mapping?.all_columns || []).map(c => a.data?.[c]).filter(Boolean)]
                .map(v => String(v).toLowerCase());
            return fields.some(f => f.includes(q));
        });
    }, [
        mode,
        assetList,
        showCompletedAssets,
        assetStatusFilter,
        columnFilters,
        myTaskDueByAssetId,
        assetSearch,
        mapping?.all_columns,
        mapping?.status_columns,
    ]);

    const assetMatchesListFilters = useCallback((
        a: Asset,
        filters: Record<string, string[] | null>,
        opts?: { skipKey?: string }
    ) => {
        const skipKey = opts?.skipKey;

        const status = getAssetStatusLabel(a);
        if (!showCompletedAssets && assetStatusFilter !== 'complete') {
            if (status === 'complete') return false;
        }
        if (assetStatusFilter !== 'all') {
            if (assetStatusFilter === 'pending' || assetStatusFilter === 'complete') {
                if (status !== assetStatusFilter) return false;
            } else if (assetStatusFilter.includes(':')) {
                const [col, state] = assetStatusFilter.split(':');
                const val = a.data?.[col];
                const isFilled = val != null && String(val).trim() !== '';
                if (state === 'filled' && !isFilled) return false;
                if (state === 'empty' && isFilled) return false;
            }
        }
        for (const [key, value] of Object.entries(filters)) {
            if (key === skipKey) continue;
            if (!value || value.length === 0) continue;
            if (key === '__task_due__') {
                const due = myTaskDueByAssetId.get(a.id) || '';
                if (value.includes('__none__')) {
                    if (due) return false;
                } else {
                    if (!value.includes(due)) return false;
                }
                continue;
            }
            if (key === '__task_any__') {
                const has = myTaskDueByAssetId.has(a.id);
                if (value.includes('yes') && !has) return false;
                if (value.includes('no') && has) return false;
                continue;
            }
            const cell = a.data?.[key] != null ? String(a.data[key]) : '';
            if (!value.includes(cell)) return false;
        }
        if (!assetSearch.trim()) return true;
        const q = assetSearch.toLowerCase();
        const fields = [a.unique_id, ...(mapping?.all_columns || []).map(c => a.data?.[c]).filter(Boolean)]
            .map(v => String(v).toLowerCase());
        return fields.some(f => f.includes(q));
    }, [
        assetSearch,
        assetStatusFilter,
        getAssetStatusLabel,
        mapping?.all_columns,
        myTaskDueByAssetId,
        showCompletedAssets,
    ]);

    const getColumnOptions = (columnKey: string): string[] => {
        // Dependent options: compute from assets that match all OTHER active filters.
        // When an assignee filter is active, restrict to only that assignee's assets.
        const scopedList = assigneeEmailList && assigneeDueByAssetIdList.size > 0
            ? assetList.filter((a) => assigneeDueByAssetIdList.has(a.id))
            : assetList;
        const base = scopedList.filter((a) => assetMatchesListFilters(a, columnFilters, { skipKey: columnKey }));

        if (columnKey === '__task_due__') {
            const values = base
                .map((a) => myTaskDueByAssetId.get(a.id) || '')
                .filter((v) => v !== '');
            const uniq = Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
            return ['__none__', ...uniq];
        }
        if (columnKey === '__task_any__') return ['yes', 'no'];

        const values = base
            .map((a) => (a.data?.[columnKey] != null ? String(a.data[columnKey]) : '').trim())
            .filter((v) => v !== '');
        return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
    };

    const openFilterModal = (columnKey: string, label: string) => {
        setFilterModal({ visible: true, columnKey, label, options: getColumnOptions(columnKey) });
    };

    const applyColumnFilter = (values: string[] | null) => {
        if (!filterModal.columnKey) return;
        const changedKey = filterModal.columnKey as string;
        setColumnFilters((prev) => {
            const next: Record<string, string[] | null> = { ...prev, [changedKey]: values && values.length > 0 ? values : null };
            return next;
        });
        setFilterModal(prev => ({ ...prev, visible: false }));
        setListPage(0);
    };

    const isFiltered = assetStatusFilter !== 'all' || !!assetSearch.trim() || Object.values(columnFilters).some(v => v && v.length > 0);
    const activeColumnFilterKeys = Object.entries(columnFilters).filter(([, v]) => v && v.length > 0).map(([k]) => k);

    // IDs of assets that pass the current list filters (search + status + column filters).
    // Kept for list-only features (e.g. paging counts). Drawing mode no longer mirrors list filters.
    const listFilteredAssetIds = useMemo(() => {
        if (!isFiltered) return null; // null = no filter active
        return new Set(assetList.filter(a => assetMatchesListFilters(a, columnFilters)).map(a => a.id));
    }, [isFiltered, assetList, columnFilters, assetMatchesListFilters]);

    const clearAllFilters = () => {
        setColumnFilters({});
        setAssetStatusFilter('all');
        setAssetSearch('');
        setListPage(0);
    };

    // ── Bulk-update helpers ───────────────────────────────────────────────

    /** Convert a (targetIds, updates, assignedOnlyByCol) triple into a flat
     *  list of {ids, updates} operations — one per logical call group. */
    const buildBulkOps = (
        targetIds: string[],
        updates: Record<string, string>,
        assignedOnlyByCol: Record<string, string[]>,
    ): Array<{ ids: string[]; updates: Record<string, string> }> => {
        const colsWithOverride = Object.keys(updates).filter(col => assignedOnlyByCol[col]);
        if (colsWithOverride.length === 0) return [{ ids: targetIds, updates }];
        const ops: Array<{ ids: string[]; updates: Record<string, string> }> = [];
        const colsAll = Object.keys(updates).filter(col => !assignedOnlyByCol[col]);
        if (colsAll.length > 0) {
            ops.push({ ids: targetIds, updates: Object.fromEntries(colsAll.map(c => [c, updates[c]])) });
        }
        for (const col of colsWithOverride) {
            const colIds = assignedOnlyByCol[col].filter(id => targetIds.includes(id));
            if (colIds.length > 0) ops.push({ ids: colIds, updates: { [col]: updates[col] } });
        }
        return ops;
    };

    /** Send operations in chunks of 200, driving the progress modal.
     *  Opens the modal, streams updates, then marks complete. */
    const runBulkWithProgress = async (
        ops: Array<{ ids: string[]; updates: Record<string, string> }>,
    ) => {
        const CHUNK = 200;
        const chunks: Array<{ ids: string[]; updates: Record<string, string> }> = [];
        for (const op of ops) {
            for (let i = 0; i < op.ids.length; i += CHUNK) {
                chunks.push({ ids: op.ids.slice(i, i + CHUNK), updates: op.updates });
            }
        }
        const total = ops.reduce((s, op) => s + op.ids.length, 0);
        setBulkProgress({ done: 0, total, complete: false });
        let done = 0;
        for (const chunk of chunks) {
            await assetApi.bulkUpdateStatus(projectId as string, chunk.ids, chunk.updates);
            done = Math.min(done + chunk.ids.length, total);
            setBulkProgress({ done, total, complete: false });
        }
        setBulkProgress({ done: total, total, complete: true });
    };

    /** After bulk status updates, record completion tracking in the background. */
    const fireCompletionTracking = useCallback((
        updates: Record<string, string>,
        targetIds: string[],
        assignedOnlyByCol: Record<string, string[]>,
        perColCompletion?: Record<string, { completedByEmail: string; completedAt: string }>,
    ) => {
        if (!myEmail || !projectId) return;

        const allCols = new Set([
            ...Object.keys(updates),
            ...(perColCompletion ? Object.keys(perColCompletion) : []),
        ]);

        const jobs: Promise<unknown>[] = [];
        const CHUNK = 500;

        for (const col of allCols) {
            const statusVal = updates[col];
            const hasExplicitOverride = perColCompletion?.[col] != null;

            // Skip if: no status update (or clearing) AND no explicit completion override.
            // Columns with an explicit override (Edit Completion tab) are always sent
            // regardless of whether the status changed in this batch.
            if (!statusVal && !hasExplicitOverride) continue;

            const colIds = assignedOnlyByCol[col]
                ? assignedOnlyByCol[col].filter(id => targetIds.includes(id))
                : targetIds;
            if (!colIds.length) continue;

            const colOverride = perColCompletion?.[col];
            const completedByEmail = colOverride?.completedByEmail || myEmail;
            const completedAt = colOverride?.completedAt
                ? new Date(colOverride.completedAt).toISOString()
                : new Date().toISOString();
            // force=true when user explicitly set values in Edit Completion tab;
            // this bypasses the backend's "don't overwrite existing" guard.
            const force = hasExplicitOverride;

            for (let i = 0; i < colIds.length; i += CHUNK) {
                const chunkIds = colIds.slice(i, i + CHUNK);
                jobs.push(
                    assetApi.bulkCompleteByAsset(projectId, {
                        asset_ids: chunkIds,
                        status_column: col,
                        completed_by_email: completedByEmail,
                        completed_at: completedAt,
                        force,
                    }).catch((e: any) => console.warn('[bulk completion] failed:', col, e?.message)),
                );
            }
        }

        if (jobs.length === 0) return;
        void Promise.allSettled(jobs);
    }, [myEmail, projectId]);

    const finishBulkApply = useCallback((
        targetIds: string[],
        updates: Record<string, string>,
        assignedOnlyByCol: Record<string, string[]>,
        perColCompletion?: Record<string, { completedByEmail: string; completedAt: string }>,
    ) => {
        if (Object.keys(updates).length > 0) {
            applyLocalBulkStatus(targetIds, updates);
        }
        refreshStatsInBackground();
        // Delay dismissal so the "complete" state set by runBulkWithProgress is
        // visible for a moment before the modal closes.
        setTimeout(() => setBulkProgress(null), 1500);
        fireCompletionTracking(updates, targetIds, assignedOnlyByCol, perColCompletion);
    }, [applyLocalBulkStatus, refreshStatsInBackground, fireCompletionTracking]);

    const handleBulkApply = async (ids?: string[], assignedOnlyByCol: Record<string, string[]> = {}, perColCompletion?: Record<string, { completedByEmail: string; completedAt: string }>) => {
        const targetIds = ids ?? filteredAssets.map(a => a.id);
        if (!projectId || targetIds.length === 0) return;
        const updates = Object.fromEntries(
            Object.entries(bulkSelections).filter(([, v]) => v !== '__keep__')
        );
        const hasCompletion = perColCompletion && Object.keys(perColCompletion).length > 0;
        if (Object.keys(updates).length === 0 && !hasCompletion) return;
        // Close selection modal immediately; progress modal takes over.
        setBulkModal(false);
        setBulkSelections({});
        setBulkApplying(true);
        try {
            if (Object.keys(updates).length > 0) {
                await runBulkWithProgress(buildBulkOps(targetIds, updates, assignedOnlyByCol));
            }
            finishBulkApply(targetIds, updates, assignedOnlyByCol, perColCompletion);
        } catch (err) {
            console.error('Bulk update failed:', err);
            setBulkProgress(null);
        } finally { setBulkApplying(false); }
    };

    // In 1D list, show all hierarchy columns so newly-added ones are visible.
    const listDisplayCols = mapping ? [...(mapping.hierarchy_columns || [])] : [];

    // ── Drawing filter helpers ────────────────────────────────────────────

    const visibleMappedPoints = useMemo(() => {
        if (showCompletedAssets) return mappedPoints;
        return mappedPoints.filter((pt) => String(pt.status || '').toLowerCase() !== 'complete');
    }, [mappedPoints, showCompletedAssets]);

    // Drawing filters are dependent (cascading both directions):
    // options for each dropdown respect all OTHER active selections.
    // When an assignee is filtered, only show values present in that assignee's assets.
    const getDrawingLevelOptions = (_levelIndex: number): string[] => {
        const hierCols = mapping?.hierarchy_columns || [];
        const col = hierCols[_levelIndex];
        if (!col) return [];

        const vals = roleScopedMappedPoints
            .filter((pt) => {
                for (const [k, v] of Object.entries(drawingFilter || {})) {
                    if (!v || v.length === 0) continue;
                    if (k === col) continue;
                    if (!v.includes(String(pt.data?.[k] ?? ''))) return false;
                }
                return true;
            })
            .map((pt) => String(pt.data?.[col] ?? '').trim())
            .filter((v) => v !== '');

        return Array.from(new Set(vals)).sort((a, b) => a.localeCompare(b));
    };

    const setDrawingFilterLevel = (col: string, value: string, _levelIndex: number) => {
        setDrawingFilter((prev) => {
            const next: Record<string, string[]> = { ...prev };
            if (!value) {
                delete next[col];
            } else {
                const existing = next[col] || [];
                if (existing.includes(value)) {
                    const filtered = existing.filter(v => v !== value);
                    if (filtered.length === 0) delete next[col];
                    else next[col] = filtered;
                } else {
                    next[col] = [...existing, value];
                }
            }
            return next;
        });
    };

    /** Right-click hierarchy branch → same filter as Filter tab (full path from root). */
    const applyHierarchyBranchFilter = useCallback((pathLabels: string[]) => {
        const cols = mapping?.hierarchy_columns || [];
        if (!pathLabels.length || !cols.length) return;
        setFocusedAssetId(null);
        setSelectedAsset(null);
        setSelectedMapPoint(null);
        const next: Record<string, string[]> = {};
        for (let i = 0; i < pathLabels.length && i < cols.length; i++) {
            next[cols[i]] = [pathLabels[i]];
        }
        setDrawingFilter(next);
    }, [mapping?.hierarchy_columns]);

    // Non-admins should only see assets assigned to themselves in 2D.
    const roleScopedMappedPoints = useMemo(() => {
        if (canViewAllAssignments) return visibleMappedPoints;
        if (!assigneeEmail2d) return [];
        // assigneeHighlightIdsForPage is per-selected drawing; for safety, also enforce drawing_id match via highlight set.
        return visibleMappedPoints.filter((pt) => assigneeHighlightIdsForPage.has(pt.id));
    }, [canViewAllAssignments, visibleMappedPoints, assigneeEmail2d, assigneeHighlightIdsForPage]);

    const filteredDrawingPoints = useMemo(() => {
        // Hierarchy focus: show ONLY the single selected asset dot; all other filters are bypassed.
        if (focusedAssetId) {
            return roleScopedMappedPoints.filter(pt => pt.id === focusedAssetId);
        }
        const hierFiltered = roleScopedMappedPoints.filter(pt => {
            const hierCols = mapping?.hierarchy_columns || [];
            return hierCols.every(col => {
                const selected = drawingFilter[col];
                if (!selected || selected.length === 0) return true;
                return selected.includes(String(pt.data?.[col] ?? ''));
            });
        });
        // When an assignee filter is active, only show that assignee's assets for the current status tab.
        // Do NOT check size > 0: if the set is empty (e.g. 0 unfinished) we want 0 dots shown.
        if (assigneeEmail2d) {
            return hierFiltered.filter(pt => assigneeHighlightIdsForPage.has(pt.id));
        }
        return hierFiltered;
    }, [roleScopedMappedPoints, mapping?.hierarchy_columns, drawingFilter, assigneeEmail2d, assigneeHighlightIdsForPage, focusedAssetId]);
    const hasDrawingFilter = Object.values(drawingFilter).some(v => v && v.length > 0);
    const filteredDrawingPointIds = new Set(filteredDrawingPoints.map(p => p.id));
    const canvasFilterActive = hasDrawingFilter || !!focusedAssetId || !!listFilteredAssetIds || !!assigneeEmail2d;

    // All assets (across all pages) that pass the drawing hierarchy filters.
    // Used for the KPI cards in drawing mode. List filters do not affect drawing mode.
    const drawingFilteredAssets = useMemo(() => {
        return assetList.filter((a) => {
            // Apply drawing hierarchy filter
            const hierCols = mapping?.hierarchy_columns || [];
            for (const col of hierCols) {
                const selected = drawingFilter[col];
                if (!selected || selected.length === 0) continue;
                if (!selected.includes(String(a.data?.[col] ?? ''))) return false;
            }
            return true;
        });
    }, [assetList, mapping?.hierarchy_columns, drawingFilter]);

    // Current drawing page assets after all active drawing filters.
    const drawingPageFilteredAssets = useMemo(() => {
        const out: Asset[] = [];
        for (const pt of filteredDrawingPoints) {
            const a = assetById.get(pt.id);
            if (a) out.push(a);
        }
        return out;
    }, [filteredDrawingPoints, assetById]);

    const handleDrawingBulkApply = async (
        assignedOnlyByCol: Record<string, string[]> = {},
        perColCompletion?: Record<string, { completedByEmail: string; completedAt: string }>,
        targetIds?: string[],
    ) => {
        const allIds = targetIds ?? filteredDrawingPoints.map(pt => pt.id);
        if (!projectId || allIds.length === 0) return;
        const updates = Object.fromEntries(
            Object.entries(drawingBulkSelections).filter(([, v]) => v !== '__keep__')
        );
        const hasCompletion = perColCompletion && Object.keys(perColCompletion).length > 0;
        if (Object.keys(updates).length === 0 && !hasCompletion) return;
        setDrawingBulkModal(false);
        setDrawingBulkSelections({});
        setDrawingBulkApplying(true);
        try {
            if (Object.keys(updates).length > 0) {
                await runBulkWithProgress(buildBulkOps(allIds, updates, assignedOnlyByCol));
            }
            finishBulkApply(allIds, updates, assignedOnlyByCol, perColCompletion);
        } catch (err) {
            console.error('Drawing bulk update failed:', err);
            setBulkProgress(null);
        } finally { setDrawingBulkApplying(false); }
    };

    // ── Hierarchy tree filtered for non-admins ───────────────────────────
    const visibleTree = useMemo<TreeNode[]>(() => {
        if (canAssignTasks) return tree;
        const filterNodes = (nodes: TreeNode[]): TreeNode[] => {
            const result: TreeNode[] = [];
            for (const node of nodes) {
                if (node.type === 'asset') {
                    if (node.asset_id && assigneeAssetIds.has(node.asset_id)) result.push(node);
                } else {
                    const filteredChildren = filterNodes(node.children || []);
                    if (filteredChildren.length > 0) result.push({ ...node, children: filteredChildren });
                }
            }
            return result;
        };
        return filterNodes(tree);
    }, [tree, canAssignTasks, assigneeAssetIds]);

    // ── IDs of assets mapped to the currently-selected drawing page ───────
    const currentPageAssetIds = useMemo(
        () => new Set(mappedPoints.map((p) => p.id)),
        [mappedPoints],
    );

    // ── Drawing-mode hierarchy: only show assets placed on the current page ─
    const drawingPageTree = useMemo<TreeNode[]>(() => {
        const countLeaves = (nodes: TreeNode[]): number =>
            nodes.reduce((s, n) => s + (n.type === 'asset' ? 1 : countLeaves(n.children || [])), 0);

        const filterNodes = (nodes: TreeNode[]): TreeNode[] => {
            const result: TreeNode[] = [];
            for (const node of nodes) {
                if (node.type === 'asset') {
                    if (node.asset_id && currentPageAssetIds.has(node.asset_id)) result.push(node);
                } else {
                    const filteredChildren = filterNodes(node.children || []);
                    if (filteredChildren.length > 0) {
                        result.push({
                            ...node,
                            children: filteredChildren,
                            asset_count: countLeaves(filteredChildren),
                        });
                    }
                }
            }
            return result;
        };
        return filterNodes(visibleTree);
    }, [visibleTree, currentPageAssetIds]);

    // ── Region select ─────────────────────────────────────────────────────

    // Ray-casting point-in-polygon test
    const pointInPolygon = (px: number, py: number, poly: { x: number; y: number }[]): boolean => {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const xi = poly[i].x, yi = poly[i].y;
            const xj = poly[j].x, yj = poly[j].y;
            if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) {
                inside = !inside;
            }
        }
        return inside;
    };

    const computeRegionHitsLasso = (screenPoly: { x: number; y: number }[]): string[] => {
        if (!drawingAreaLayout || !selectedDrawing || screenPoly.length < 3) return [];
        const panXV = (pan.x as any)._value ?? 0;
        const panYV = (pan.y as any)._value ?? 0;
        const areaW = drawingAreaLayout.width;
        const areaH = drawingAreaLayout.height;
        const dW = selectedDrawing.width_px ?? 1;
        const dH = selectedDrawing.height_px ?? 1;
        const originX = (areaW - dW * scaleValue) / 2 + panXV;
        const originY = (areaH - dH * scaleValue) / 2 + panYV;
        // Convert screen polygon to canvas coordinates
        const canvasPoly = screenPoly.map(p => ({
            x: (p.x - originX) / scaleValue,
            y: (p.y - originY) / scaleValue,
        }));
        const assignedFilter = (pt: { id: string }) => canAssignTasks || assigneeAssetIds.has(pt.id);
        return mappedPoints.filter(pt => assignedFilter(pt) && pointInPolygon(pt.canvas_x, pt.canvas_y, canvasPoly)).map(pt => pt.id);
    };

    const computeRegionHits = (x1: number, y1: number, x2: number, y2: number, shape: 'rect' | 'circle'): string[] => {
        if (!drawingAreaLayout || !selectedDrawing) return [];
        const panXV = (pan.x as any)._value ?? 0;
        const panYV = (pan.y as any)._value ?? 0;
        const areaW = drawingAreaLayout.width;
        const areaH = drawingAreaLayout.height;
        const dW = selectedDrawing.width_px ?? 1;
        const dH = selectedDrawing.height_px ?? 1;
        const originX = (areaW - dW * scaleValue) / 2 + panXV;
        const originY = (areaH - dH * scaleValue) / 2 + panYV;
        const cx1 = (x1 - originX) / scaleValue;
        const cy1 = (y1 - originY) / scaleValue;
        const cx2 = (x2 - originX) / scaleValue;
        const cy2 = (y2 - originY) / scaleValue;
        const minX = Math.min(cx1, cx2), maxX = Math.max(cx1, cx2);
        const minY = Math.min(cy1, cy2), maxY = Math.max(cy1, cy2);
        // Non-admins can only select assets assigned to them
        const assignedFilter = (pt: { id: string }) => canAssignTasks || assigneeAssetIds.has(pt.id);
        if (shape === 'rect') {
            return mappedPoints.filter(pt => assignedFilter(pt) && pt.canvas_x >= minX && pt.canvas_x <= maxX && pt.canvas_y >= minY && pt.canvas_y <= maxY).map(pt => pt.id);
        } else {
            const cxC = (cx1 + cx2) / 2, cyC = (cy1 + cy2) / 2;
            const rx = (maxX - minX) / 2, ry = (maxY - minY) / 2;
            if (rx === 0 || ry === 0) return [];
            return mappedPoints.filter(pt => {
                if (!assignedFilter(pt)) return false;
                const dx = (pt.canvas_x - cxC) / rx;
                const dy = (pt.canvas_y - cyC) / ry;
                return dx * dx + dy * dy <= 1;
            }).map(pt => pt.id);
        }
    };

    const finalizeRegionSelection = useCallback((x: number, y: number) => {
        const draft = regionDraftRef.current;
        if (!draft || regionTool === 'pan' || spacePanHeldRef.current) return;
        setRegionDrawingActive(false);
        const nextShapeId = () => `region-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        const toCanvasPoint = (sx: number, sy: number) => {
            if (!drawingAreaLayout || !selectedDrawing) return { x: sx, y: sy };
            const panXV = (pan.x as any)._value ?? 0;
            const panYV = (pan.y as any)._value ?? 0;
            const origin = getDrawingOrigin(
                drawingAreaLayout.width,
                drawingAreaLayout.height,
                selectedDrawing.width_px ?? 1,
                selectedDrawing.height_px ?? 1,
                panXV,
                panYV,
                scaleValue,
            );
            return screenToCanvas(sx, sy, origin.x, origin.y, scaleValue);
        };

        if (regionTool === 'lasso') {
            const closedPoly = [...lassoPointsRef.current];
            if (closedPoly.length >= 3) {
                const hits = computeRegionHitsLasso(closedPoly);
                const canvasPoly = closedPoly.map(p => toCanvasPoint(p.x, p.y));
                setRegionShapes(prev => [...prev, { id: nextShapeId(), kind: 'lasso', points: canvasPoly }]);
                setRegionSelectedIds(prev => new Set([...prev, ...hits]));
            }
            setRegionDraftBoth(null);
        } else {
            const finalDraft = { ...draft, x2: x, y2: y };
            const hits = computeRegionHits(finalDraft.x1, finalDraft.y1, finalDraft.x2, finalDraft.y2, regionTool as 'rect' | 'circle');
            const c1 = toCanvasPoint(finalDraft.x1, finalDraft.y1);
            const c2 = toCanvasPoint(finalDraft.x2, finalDraft.y2);
            setRegionShapes(prev => [...prev, {
                id: nextShapeId(),
                kind: regionTool as 'rect' | 'circle',
                x1: c1.x,
                y1: c1.y,
                x2: c2.x,
                y2: c2.y,
            }]);
            setRegionSelectedIds(prev => new Set([...prev, ...hits]));
            setRegionDraftBoth(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [computeRegionHits, regionTool, setRegionDraftBoth]);

    const handleRegionMouseDown = (e: any) => {
        if (regionTool === 'pan' || spacePanHeldRef.current) return;
        if (Platform.OS === 'web') {
            try {
                regionDragRectRef.current = e?.currentTarget?.getBoundingClientRect?.() ?? null;
            } catch {
                regionDragRectRef.current = null;
            }
        }
        const { x, y } = getEventXYInCurrentTarget(e);
        setRegionDraftBoth({ x1: x, y1: y, x2: x, y2: y });
        setRegionDrawingActive(true);

        if (regionTool === 'lasso') {
            lassoPointsRef.current = [{ x, y }];
            setLassoPoints([{ x, y }]);
        }

        if (Platform.OS === 'web' && typeof window !== 'undefined') {
            const onMove = (ev: MouseEvent) => {
                if (!regionDraftRef.current) return;
                const rect = regionDragRectRef.current;
                if (!rect) return;
                const nx = ev.clientX - rect.left;
                const ny = ev.clientY - rect.top;
                const prev = regionDraftRef.current;
                if (!prev) return;
                const next = { ...prev, x2: nx, y2: ny };
                regionDraftRef.current = next;
                if (regionTool === 'lasso') {
                    const last = lassoPointsRef.current[lassoPointsRef.current.length - 1];
                    const dx = nx - (last?.x ?? nx);
                    const dy = ny - (last?.y ?? ny);
                    if (Math.sqrt(dx * dx + dy * dy) > 4) {
                        lassoPointsRef.current = [...lassoPointsRef.current, { x: nx, y: ny }];
                        setLassoPoints([...lassoPointsRef.current]);
                    }
                } else {
                    setRegionDraft(next);
                }
            };
            const onUp = (ev: MouseEvent) => {
                const rect = regionDragRectRef.current;
                const draft = regionDraftRef.current;
                try {
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                } catch { }
                regionDragRectRef.current = null;
                if (!rect || !draft) return;
                finalizeRegionSelection(ev.clientX - rect.left, ev.clientY - rect.top);
                if (regionTool === 'lasso') {
                    lassoPointsRef.current = [];
                    setLassoPoints([]);
                }
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
        }
    };

    const handleRegionMouseMove = (e: any) => {
        if (!regionDrawingActive || !regionDraft || spacePanHeldRef.current) return;
        // On web, prefer the window listeners for stability; this is still used for native and as a fallback.
        const { x, y } = getEventXYInCurrentTarget(e);
        setRegionDraftBoth(regionDraft ? { ...regionDraft, x2: x, y2: y } : null);
    };

    const handleRegionMouseUp = (e: any) => {
        if (!regionDrawingActive || !regionDraft || regionTool === 'pan' || spacePanHeldRef.current) return;
        // If web window listeners are active, they will handle the finalization.
        if (Platform.OS === 'web') return;
        const { x, y } = getEventXYInCurrentTarget(e);
        finalizeRegionSelection(x, y);
    };

    const handleRegionBulkApply = async (assignedOnlyByCol: Record<string, string[]> = {}, perColCompletion?: Record<string, { completedByEmail: string; completedAt: string }>) => {
        if (!projectId || regionSelectedIds.size === 0) return;
        const updates = Object.fromEntries(Object.entries(regionBulkSelections).filter(([, v]) => v !== '__keep__'));
        const hasCompletion = perColCompletion && Object.keys(perColCompletion).length > 0;
        if (Object.keys(updates).length === 0 && !hasCompletion) return;
        const regionTargetIds = (assigneeEmail2d && assigneeHighlightIdsForPage.size > 0)
            ? Array.from(regionSelectedIds).filter(id => assigneeHighlightIdsForPage.has(id))
            : Array.from(regionSelectedIds);
        setRegionBulkModal(false);
        setRegionBulkSelections({});
        setRegionSelectedIds(new Set());
        setRegionShapes([]);
        setRegionDraft(null);
        setRegionTool('pan');
        setRegionBulkApplying(true);
        try {
            if (Object.keys(updates).length > 0) {
                await runBulkWithProgress(buildBulkOps(regionTargetIds, updates, assignedOnlyByCol));
            }
            finishBulkApply(regionTargetIds, updates, assignedOnlyByCol, perColCompletion);
        } catch (err) {
            console.error('Region bulk update failed:', err);
            setBulkProgress(null);
        } finally { setRegionBulkApplying(false); }
    };

    // Called when the user clicks an asset node in the Hierarchy panel (2D mode).
    // Focuses only that asset on the canvas; all other dots are hidden.
    const handleHierarchySelectAsset = useCallback((id: string) => {
        setFocusedAssetId(id);
        handleSelectAsset(id);
    }, [handleSelectAsset]);

    // Restores full canvas visibility and clears the hierarchy selection.
    const clearHierarchyFocus = useCallback(() => {
        setFocusedAssetId(null);
        setSelectedAsset(null);
        setSelectedMapPoint(null);
        setShowRightPanel(false);
    }, []);

    /** Clear asset detail panel — used when switching List ↔ Drawing so stale selection does not persist. */
    const clearAssetPanelSelection = useCallback(() => {
        setSelectedAsset(null);
        setShowRightPanel(false);
        setSelectedMapPoint(null);
        setPopupPos(null);
        setFocusedAssetId(null);
        setCrossPageMsg(null);
        if (isMobile) setMobileSheet('none');
    }, [isMobile]);

    const switchWorkspaceMode = useCallback(
        (next: WorkspaceMode) => {
            if (mode === next) return;
            clearAssetPanelSelection();
            setMode(next);
        },
        [mode, clearAssetPanelSelection],
    );

    const clearRegionSelect = () => {
        setRegionTool('pan');
        setRegionDraftBoth(null);
        setRegionSelectedIds(new Set());
        setRegionShapes([]);
        setRegionDrawingActive(false);
        regionDragRectRef.current = null;
        lassoPointsRef.current = [];
        setLassoPoints([]);
    };

    const cancelRegionDraft = useCallback(() => {
        setRegionDraftBoth(null);
        setRegionDrawingActive(false);
        regionDragRectRef.current = null;
        lassoPointsRef.current = [];
        setLassoPoints([]);
    }, [setRegionDraftBoth]);

    // ── Loading screen ────────────────────────────────────────────────────

    if (loading) {
        return (
            <WorkspaceLoadingScreen
                projectName={savedUi?.projectName ?? project?.name}
                message={loadingMessage}
            />
        );
    }

    // ── Render ────────────────────────────────────────────────────────────

    const listPanelEl = (
        <ListPanel
            assetList={assetList}
            filteredAssets={filteredAssets}
            mapping={mapping}
            stats={stats as any}
            listDisplayCols={listDisplayCols}
            assetSearch={assetSearch}
            setAssetSearch={setAssetSearch}
            assetStatusFilter={assetStatusFilter}
            setAssetStatusFilter={setAssetStatusFilter}
            columnFilters={columnFilters}
            setColumnFilters={setColumnFilters}
            isFiltered={isFiltered}
            activeColumnFilterKeys={activeColumnFilterKeys}
            clearAllFilters={clearAllFilters}
            filterModal={filterModal}
            setFilterModal={setFilterModal}
            applyColumnFilter={applyColumnFilter}
            openFilterModal={openFilterModal}
            bulkModal={bulkModal}
            setBulkModal={setBulkModal}
            bulkSelections={bulkSelections}
            setBulkSelections={setBulkSelections}
            bulkApplying={bulkApplying}
            handleBulkApply={handleBulkApply}
            listPage={listPage}
            setListPage={setListPage}
            LIST_PAGE_SIZE={LIST_PAGE_SIZE}
            handleSelectAsset={handleSelectAsset}
            getAssetStatusLabel={getAssetStatusLabel}
            projectId={projectId as string}
            assetApi={assetApi}
            canAssignTasks={canAssignTasks}
            myEmail={myEmail}
            bulkMembers={members2d}
            assigneeEmail={assigneeEmailList}
            setAssigneeEmail={setAssigneeEmailList}
            assigneeOptions={assigneeOptions}
            assigneeDueByAssetId={assigneeDueByAssetIdList}
            canViewAllAssignments={canViewAllAssignments}
            assigneeTaskStatus={assigneeTaskStatusList}
            setAssigneeTaskStatus={setAssigneeTaskStatusList}
            assigneeStageColsByAssetId={assigneeStageColsByAssetIdList}
        />
    );

    const drawingPanelEl = (
        <DrawingPanelAny
            drawings={drawings}
            selectedDrawing={selectedDrawing}
            setSelectedDrawing={setSelectedDrawing}
            mappedPoints={roleScopedMappedPoints}
            setMappedPoints={setMappedPoints}
            filteredDrawingPoints={filteredDrawingPoints}
            filteredDrawingPointIds={filteredDrawingPointIds}
            selectedMapPoint={selectedMapPoint}
            setSelectedMapPoint={setSelectedMapPoint}
            popupPos={popupPos}
            setPopupPos={setPopupPos}
            drawingAreaLayout={drawingAreaLayout}
            setDrawingAreaLayout={setDrawingAreaLayout}
            scale={scale}
            pan={pan}
            scaleValue={scaleValue}
            panResponder={panResponder}
            handleZoomIn={handleZoomIn}
            handleZoomOut={handleZoomOut}
            handleResetZoom={handleResetZoom}
            tree={drawingPageTree}
            hierarchyLoading={loading || mappedPointsLoading}
            hierarchyHasData={visibleTree.length > 0}
            focusedAssetId={focusedAssetId}
            onHierarchySelectAsset={handleHierarchySelectAsset}
            onClearHierarchyFocus={clearHierarchyFocus}
            hasFocusFilter={!!focusedAssetId}
            canvasFilterActive={canvasFilterActive}
            drawingFilterViewMode={drawingFilterViewMode}
            setDrawingFilterViewMode={setDrawingFilterViewMode}
            onApplyHierarchyBranchFilter={applyHierarchyBranchFilter}
            mapping={mapping}
            selectedAsset={selectedAsset}
            hierarchyAncestorKeys={hierarchyAncestorKeys}
            drawingLeftTab={drawingLeftTab}
            setDrawingLeftTab={setDrawingLeftTab}
            drawingFilter={drawingFilter}
            setDrawingFilter={setDrawingFilter}
            drawingFilterDropdown={drawingFilterDropdown}
            setDrawingFilterDropdown={setDrawingFilterDropdown}
            setDrawingFilterLevel={setDrawingFilterLevel}
            getDrawingLevelOptions={getDrawingLevelOptions}
            hasDrawingFilter={hasDrawingFilter}
            assigneeEmail={assigneeEmail2d}
            setAssigneeEmail={setAssigneeEmail2d}
            assigneeOptions={assigneeOptions}
            assigneePages={filteredAssigneePages}
            onAssigneePagePress={handleAssigneePagePress}
            assigneeHighlightIds={assigneeHighlightIdsForPage}
            assigneePageAssets={assigneePageAssets}
            assigneeTaskStatus={assigneeTaskStatus2d}
            setAssigneeTaskStatus={setAssigneeTaskStatus2d}
            canViewAllAssignments={canViewAllAssignments}
            drawingBulkModal={drawingBulkModal}
            setDrawingBulkModal={setDrawingBulkModal}
            drawingBulkSelections={drawingBulkSelections}
            setDrawingBulkSelections={setDrawingBulkSelections}
            drawingBulkApplying={drawingBulkApplying}
            handleDrawingBulkApply={handleDrawingBulkApply}
            regionTool={regionTool}
            setRegionTool={setRegionTool}
            regionDraft={regionDraft}
            setRegionDraft={setRegionDraft}
            regionDrawingActive={regionDrawingActive}
            regionSelectedIds={regionSelectedIds}
            setRegionSelectedIds={setRegionSelectedIds}
            regionBulkModal={regionBulkModal}
            setRegionBulkModal={setRegionBulkModal}
            regionBulkSelections={regionBulkSelections}
            setRegionBulkSelections={setRegionBulkSelections}
            regionBulkApplying={regionBulkApplying}
            handleRegionBulkApply={handleRegionBulkApply}
            handleRegionMouseDown={handleRegionMouseDown}
            handleRegionMouseMove={handleRegionMouseMove}
            handleRegionMouseUp={handleRegionMouseUp}
            clearRegionSelect={clearRegionSelect}
            lassoPoints={lassoPoints}
            regionShapes={regionShapes}
            spacePanHeld={spacePanHeld}
            cancelRegionDraft={cancelRegionDraft}
            handleSelectAsset={handleSelectAsset}
            handlePopupUpdateStatus={handlePopupUpdateStatus}
            getAssetStatusLabel={getAssetStatusLabel}
            assetApi={assetApi}
            projectId={projectId as string}
            IS_WIDE={isTablet ? true : isWide}
            hideLeftPanel={isTablet}
            viewerOnly={isTablet}
            triggerPdfUpload={triggerPdfUpload}
            canAssignTasks={canAssignTasks}
            myEmail={myEmail}
            bulkMembers={members2d}
            allAssetIds={assetList.map((a) => a.id)}
        />
    );

    return (
        <View style={[styles.workspace, isNative && styles.workspaceMobile]}>
            {/* Bulk-update progress modal — shared by all 3 bulk-apply flows */}
            {bulkProgress && (
                <BulkProgressModal
                    visible
                    label={bulkProgress.complete ? 'Import complete' : 'Importing data…'}
                    done={bulkProgress.done}
                    total={bulkProgress.total}
                    complete={bulkProgress.complete}
                    onClose={() => setBulkProgress(null)}
                />
            )}

            {/* Column Mapping Wizard Modal */}
            {showWizard && previewData && (
                <ColumnMappingWizard
                    preview={previewData}
                    onConfirm={handleWizardConfirm}
                    onCancel={() => { setShowWizard(false); setPreviewData(null); }}
                    drawings={drawings}
                    projectId={projectId as string}
                />
            )}

            {/* Project Settings Modal */}
            {showHierarchySettings && (
                <ProjectSettingsModal
                    mapping={mapping}
                    projectId={projectId as string}
                    localAssets={assetList || []}
                    onSave={(newOrder) => { if (mapping) handleHierarchyReorder(newOrder); setShowHierarchySettings(false); }}
                    onClose={() => setShowHierarchySettings(false)}
                    onColorsUpdate={(colors) => { if (mapping) setMapping({ ...mapping, status_colors: colors }); }}
                    projectName={project?.name}
                    onProjectRenamed={(newName) => {
                        if (project) setProject({ ...project, name: newName });
                        patchWorkspaceUi(projectId as string, { projectName: newName });
                    }}
                />
            )}

            {/* Cross-page selection toast */}
            {crossPageMsg && (
                <View style={{
                    position: 'absolute', top: 16, left: '50%',
                    transform: [{ translateX: -160 }],
                    zIndex: 9999, width: 320,
                    backgroundColor: '#1E293B', borderRadius: 8,
                    paddingVertical: 10, paddingHorizontal: 16,
                    flexDirection: 'row', alignItems: 'center',
                    ...shadow('#000', { width: 0, height: 4 }, 0.25, 8, 4),
                }}>
                    <Ionicons name="information-circle-outline" size={18} color="#818CF8" style={{ marginRight: 8 }} />
                    <Text style={{ color: '#E2E8F0', fontSize: 13, flex: 1 }}>{crossPageMsg}</Text>
                    <TouchableOpacity onPress={() => setCrossPageMsg(null)} style={{ marginLeft: 8 }}>
                        <Ionicons name="close" size={16} color="#94A3B8" />
                    </TouchableOpacity>
                </View>
            )}

            {/* Left Ribbon — web desktop only */}
            {isWeb && (
                <View style={styles.ribbon}>
                    <View style={styles.ribbonLogo}>
                        <Ionicons name="cube" size={20} color="#818CF8" />
                    </View>
                    <View style={styles.ribbonDivider} />
                    <TouchableOpacity
                        style={[styles.ribbonButton, mode === 'list' && styles.ribbonButtonActiveLight]}
                        onPress={() => switchWorkspaceMode('list')}
                    >
                        <Ionicons name="list-outline" size={20} color={mode === 'list' ? '#FFFFFF' : '#94A3B8'} />
                        <Text style={[styles.ribbonButtonText, mode === 'list' && styles.ribbonButtonTextActiveLight]}>List</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.ribbonButton, mode === 'drawing' && styles.ribbonButtonActiveDark]}
                        onPress={() => switchWorkspaceMode('drawing')}
                    >
                        <Ionicons name="map-outline" size={20} color={mode === 'drawing' ? '#FFFFFF' : '#94A3B8'} />
                        <Text style={[styles.ribbonButtonText, mode === 'drawing' && styles.ribbonButtonTextActiveDark]}>Draw</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.ribbonButton, { opacity: 0.4 }]}
                        disabled
                    >
                        <Ionicons name="sparkles-outline" size={20} color="#94A3B8" />
                        <Text style={styles.ribbonButtonText}>AI</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.ribbonButton, { opacity: 0.4 }]}
                        disabled
                    >
                        <Ionicons name="cube-outline" size={20} color="#94A3B8" />
                        <Text style={styles.ribbonButtonText}>3D</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.ribbonButton, { opacity: 0.4 }]}
                        disabled
                    >
                        <Ionicons name="time-outline" size={20} color="#94A3B8" />
                        <Text style={styles.ribbonButtonText}>4D</Text>
                    </TouchableOpacity>
                    <View style={{ flex: 1 }} />
                    <TouchableOpacity style={styles.ribbonButton} onPress={() => setShowHierarchySettings(true)}>
                        <Ionicons name="settings-outline" size={20} color="#94A3B8" />
                        <Text style={styles.ribbonButtonText}>Settings</Text>
                    </TouchableOpacity>
                </View>
            )}

            {/* Main Area */}
            <View style={[styles.mainArea, mode === 'list' ? styles.mainAreaLight : styles.mainAreaDark]}>
                {/* Toolbar — web/tablet only; mobile toolbar scrolls inside ScrollView below */}
                {!isMobile && (
                <View style={styles.toolbar}>
                    <View style={styles.toolbarLeft}>
                        <TouchableOpacity
                            onPress={() => router.replace('/')}
                            style={{ marginRight: 10, padding: 4 }}
                        >
                            <Ionicons name="arrow-back" size={20} color="#64748B" />
                        </TouchableOpacity>
                        <Text style={styles.toolbarTitle}>{project?.name || 'Project'}</Text>
                        {stats && (
                            <View style={styles.toolbarStats}>
                                <Text style={styles.toolbarStat}>{stats.total_assets} assets</Text>
                                <Text style={[styles.toolbarStat, { color: '#22C55E' }]}>{stats.status_counts.complete} complete</Text>
                            </View>
                        )}
                    </View>
                    {isWeb && (
                        <View style={styles.toolbarBtns}>
                            <TouchableOpacity
                                style={[
                                    styles.uploadBtn,
                                    {
                                        backgroundColor: showCompletedAssets ? '#FFFFFF' : '#DCFCE7',
                                        borderColor: showCompletedAssets ? '#D4D4D4' : '#86EFAC',
                                    },
                                ]}
                                onPress={() => setShowCompletedAssets((v) => !v)}
                            >
                                <Ionicons
                                    name={showCompletedAssets ? 'eye-off-outline' : 'eye-outline'}
                                    size={18}
                                    color={showCompletedAssets ? '#64748B' : '#16A34A'}
                                />
                                <Text style={[styles.uploadBtnText, { color: showCompletedAssets ? '#333333' : '#166534' }]}>
                                    {showCompletedAssets ? 'Hide Completed' : 'Show Completed'}
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.exportBtn} onPress={handleExport}>
                                <Ionicons name="download-outline" size={18} color="#818CF8" />
                                <Text style={styles.exportBtnText}>Export</Text>
                            </TouchableOpacity>
                        </View>
                    )}
                    {uploading && (
                        <View style={styles.uploadingBar}>
                            <ActivityIndicator size="small" color="#818CF8" />
                            <Text style={styles.uploadingText}>Processing...</Text>
                        </View>
                    )}
                </View>
                )}

                {/* KPI Stats Bar — web 2D drawing only; 1D ListPanel renders its own */}
                {isWeb && mode === 'drawing' && assetList.length > 0 && (
                    <View style={lStyles.kpiRow}>
                        {[
                            { label: 'Total', value: drawingPageFilteredAssets.length, color: '#6366F1' },
                            { label: 'Complete', value: drawingPageFilteredAssets.filter((a: Asset) => getAssetStatusLabel(a) === 'complete').length, color: '#22C55E' },
                            { label: 'Pending', value: drawingPageFilteredAssets.filter((a: Asset) => getAssetStatusLabel(a) === 'pending').length, color: '#EF4444' },
                            ...(mapping?.status_columns || []).map((col: string) => ({
                                label: col,
                                value: drawingPageFilteredAssets.filter((a: Asset) => a.data?.[col] != null && String(a.data[col]).trim() !== '').length,
                                color: (mapping?.status_colors || {})[col] || '#0EA5E9',
                            })),
                        ].map((kpi, i) => (
                            <View key={i} style={[lStyles.kpiCard, { borderTopColor: kpi.color }]}>
                                <Text style={lStyles.kpiLabel} numberOfLines={2}>{kpi.label}</Text>
                                <Text style={[lStyles.kpiValue, { color: kpi.color }]}>{kpi.value}</Text>
                            </View>
                        ))}
                    </View>
                )}

                {/* Main Content — platform-specific layouts */}
                {isWeb && (
                    <View style={[styles.panels, !isWide && styles.panelsMobile]}>
                        {mode === 'list' ? listPanelEl : drawingPanelEl}
                    </View>
                )}

                {isTablet && (
                    <View style={[styles.panels, styles.panelsMobile, { flex: 1 }]}>
                        <View style={{ flex: 1.1, minHeight: 280 }}>{drawingPanelEl}</View>
                        <View style={{ flex: 0.9, minHeight: 240 }}>{listPanelEl}</View>
                    </View>
                )}

                {isMobile && (
                    <ScrollView
                        style={{ flex: 1 }}
                        contentContainerStyle={{ paddingBottom: 24 }}
                        nestedScrollEnabled
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator
                    >
                        <View style={styles.toolbar}>
                            <View style={styles.toolbarLeft}>
                                <TouchableOpacity
                                    onPress={() => router.replace('/')}
                                    style={{ marginRight: 10, padding: 4 }}
                                >
                                    <Ionicons name="arrow-back" size={20} color="#64748B" />
                                </TouchableOpacity>
                                <Text style={styles.toolbarTitle}>{project?.name || 'Project'}</Text>
                                {stats && (
                                    <View style={styles.toolbarStats}>
                                        <Text style={styles.toolbarStat}>{stats.total_assets} assets</Text>
                                        <Text style={[styles.toolbarStat, { color: '#22C55E' }]}>{stats.status_counts.complete} complete</Text>
                                    </View>
                                )}
                            </View>
                        </View>
                        {listPanelEl}
                    </ScrollView>
                )}

                {/* Right Panel — web desktop only */}
                {isWeb && showRightPanel && selectedAsset && (
                    <View style={[styles.rightPanelOverlay, bp.isMobile && styles.rightPanelOverlayMobile, { overflow: 'hidden' }]}>
                        <StatusPanel
                            asset={selectedAsset}
                            mapping={mapping}
                            onUpdateStatus={handleUpdateStatus}
                            onClose={() => setShowRightPanel(false)}
                            projectId={projectId as string}
                            assetApi={assetApi}
                            canAssignTasks={canAssignTasks}
                            myEmail={myEmail}
                            onDatesUpdated={(updated) => {
                                setSelectedAsset(updated);
                                setAssetList((prev) => prev.map((a) => (a.id === updated.id ? { ...a, assign_date: updated.assign_date, due_date: updated.due_date } : a)));
                            }}
                        />
                    </View>
                )}

                {/* Native mobile — full-screen asset detail */}
                {isMobile && mobileSheet === 'details' && selectedAsset && (
                    <Modal
                        visible
                        animationType="slide"
                        presentationStyle="fullScreen"
                        onRequestClose={() => {
                            setMobileSheet('none');
                            setSelectedAsset(null);
                        }}
                    >
                        <View style={{ flex: 1, backgroundColor: '#F5F5F5' }}>
                            <View style={[styles.toolbar, { flexWrap: 'nowrap' }]}>
                                <Text style={[styles.toolbarTitle, { flex: 1 }]} numberOfLines={1}>
                                    {selectedAsset.unique_id || selectedAsset.id}
                                </Text>
                                <TouchableOpacity
                                    onPress={() => {
                                        setMobileSheet('none');
                                        setSelectedAsset(null);
                                    }}
                                >
                                    <Ionicons name="close" size={22} color="#64748B" />
                                </TouchableOpacity>
                            </View>
                            <View style={{ flex: 1 }}>
                                <StatusPanel
                                    asset={selectedAsset}
                                    mapping={mapping}
                                    onUpdateStatus={handleUpdateStatus}
                                    onClose={() => {
                                        setMobileSheet('none');
                                        setSelectedAsset(null);
                                    }}
                                    projectId={projectId as string}
                                    assetApi={assetApi}
                                    canAssignTasks={canAssignTasks}
                                    myEmail={myEmail}
                                    onDatesUpdated={(updated) => {
                                        setSelectedAsset(updated);
                                        setAssetList((prev) => prev.map((a) => (a.id === updated.id ? { ...a, assign_date: updated.assign_date, due_date: updated.due_date } : a)));
                                    }}
                                />
                            </View>
                        </View>
                    </Modal>
                )}
            </View>
        </View>
    );
}
