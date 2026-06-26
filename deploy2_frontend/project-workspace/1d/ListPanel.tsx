// ─────────────────────────────────────────────
//  ListPanel — 1D module: tabular data grid with KPIs, filters, bulk-update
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
    Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Asset, ColumnMapping, ProjectMemberDetail, StageTask } from '@/types/index';
import { styles } from '../styles';
import { lStyles } from './styles';
import { projectApi } from '@/services/api';
import DateTimePicker from '@react-native-community/datetimepicker';
import { usePlatformLayout } from '@/hooks/usePlatformLayout';
import { BulkModalTabBar, BulkSelectedAssetsList, type BulkModalTab } from '../BulkSelectedAssetsList';
import { mobileBulkModalBodyHeight } from '../utils';

const LIST_PAGE_SIZE = 50;

type AssetStageInfo = {
    displayName: string;
    stageLabel: string;
    statusColor: string;
};

/** Shared stage label logic for grid (web) and cards (mobile). Based on filled status columns only. */
function getAssetStageInfo(
    a: Asset,
    mapping: ColumnMapping | null,
    SC: string[],
    statusColors: Record<string, string>,
    getAssetStatusLabel: (a: Asset) => string,
): AssetStageInfo {
    const label = getAssetStatusLabel(a);
    const isComplete = label === 'complete';
    const data = a.data || {};
    const filledCount = SC.reduce((acc, col) => {
        const v = data?.[col];
        const filled = v != null && String(v).trim() !== '';
        return acc + (filled ? 1 : 0);
    }, 0);
    const stageLabel = (() => {
        if (!SC.length) return isComplete ? 'Complete' : 'Pending';
        if (filledCount <= 0) return 'Not started';
        if (filledCount >= SC.length) return 'Complete';
        return SC[filledCount - 1];
    })();
    const statusColor = isComplete || stageLabel === 'Complete'
        ? '#22C55E'
        : stageLabel === 'Not started'
          ? '#EF4444'
          : SC.includes(stageLabel)
            ? (statusColors[stageLabel] || '#F97316')
            : '#EF4444';
    const displayName = mapping?.label_column
        ? (a.data?.[mapping.label_column] || a.unique_id)
        : a.unique_id;
    return { displayName: String(displayName), stageLabel, statusColor };
}

/** How many progress dots to fill through the current stage (e.g. 3 for "3rd Fix"). */
function getProgressFilledCount(stageLabel: string, SC: string[]): number {
    if (!SC.length) return 0;
    const norm = stageLabel.trim().toLowerCase();
    if (norm === 'complete' || norm === 'completed') return SC.length;
    if (norm === 'not started' || norm === 'pending') return 0;
    const idx = SC.findIndex((col) => col === stageLabel || col.trim().toLowerCase() === norm);
    return idx >= 0 ? idx + 1 : 0;
}

function AssetStatusRow({
    SC,
    statusColors,
    stageLabel,
    statusColor,
    progressFilledCount,
}: {
    SC: string[];
    statusColors: Record<string, string>;
    stageLabel: string;
    statusColor: string;
    progressFilledCount: number;
}) {
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            {SC.length > 0 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    {SC.map((col, i) => {
                        const filled = i < progressFilledCount;
                        const colColor = statusColors[col] || '#22C55E';
                        return (
                            <View
                                key={col}
                                style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: 4,
                                    backgroundColor: filled ? colColor : '#E2E8F0',
                                    borderWidth: filled ? 0 : 1,
                                    borderColor: '#CBD5E1',
                                }}
                            />
                        );
                    })}
                </View>
            )}
            <View style={[lStyles.statusPill, { backgroundColor: `${statusColor}18` }]}>
                <View style={[lStyles.statusDot, { backgroundColor: statusColor }]} />
                <Text style={[lStyles.statusPillText, { color: statusColor, fontSize: 11 }]}>{stageLabel}</Text>
            </View>
        </View>
    );
}

export interface ListPanelProps {
    // data
    assetList: Asset[];
    filteredAssets: Asset[];
    mapping: ColumnMapping | null;
    stats?: { total_assets: number; status_counts: { complete: number; pending: number } } | null;
    listDisplayCols: string[];
    // search / filter state
    assetSearch: string;
    setAssetSearch: (v: string) => void;
    assetStatusFilter: string;
    setAssetStatusFilter: (v: string) => void;
    columnFilters: Record<string, string[] | null>;
    setColumnFilters: React.Dispatch<React.SetStateAction<Record<string, string[] | null>>>;
    activeColumnFilterKeys: string[];
    isFiltered: boolean;
    clearAllFilters: () => void;
    // pagination
    listPage: number;
    setListPage: React.Dispatch<React.SetStateAction<number>>;
    LIST_PAGE_SIZE: number;
    // column filter modal
    filterModal: { visible: boolean; columnKey: string | null; label: string; options: string[] };
    setFilterModal: React.Dispatch<React.SetStateAction<{ visible: boolean; columnKey: string | null; label: string; options: string[] }>>;
    openFilterModal: (columnKey: string, label: string) => void;
    applyColumnFilter: (values: string[] | null) => void;
    // bulk modal
    bulkModal: boolean;
    setBulkModal: React.Dispatch<React.SetStateAction<boolean>>;
    bulkSelections: Record<string, string>;
    setBulkSelections: React.Dispatch<React.SetStateAction<Record<string, string>>>;
    bulkApplying: boolean;
    handleBulkApply: (
        ids?: string[],
        assignedOnlyByCol?: Record<string, string[]>,
        perColCompletion?: Record<string, { completedByEmail: string; completedAt: string }>,
    ) => void;
    myEmail?: string;
    bulkMembers?: ProjectMemberDetail[];
    // row select
    handleSelectAsset: (id: string) => void;
    getAssetStatusLabel: (a: Asset) => string;
    // stage tasks assignment
    projectId: string;
    assetApi: any;
    canAssignTasks?: boolean;
    // Assignment visibility / focus (member: self, admins: selectable)
    assigneeEmail?: string | null;
    setAssigneeEmail?: (email: string | null) => void;
    assigneeOptions?: { email: string; label: string }[];
    assigneeDueByAssetId?: Map<string, string | undefined>;
    canViewAllAssignments?: boolean;
    // Assigned stage task completion filter (for assignee focus)
    assigneeTaskStatus?: 'unfinished' | 'finished' | 'all';
    setAssigneeTaskStatus?: (v: 'unfinished' | 'finished' | 'all') => void;
    assigneeStageColsByAssetId?: Map<string, Set<string>>;
}

export function ListPanel({
    assetList,
    filteredAssets,
    mapping,
    listDisplayCols,
    assetSearch,
    setAssetSearch,
    assetStatusFilter,
    setAssetStatusFilter,
    columnFilters,
    setColumnFilters,
    activeColumnFilterKeys,
    isFiltered,
    clearAllFilters,
    listPage,
    setListPage,
    filterModal,
    setFilterModal,
    openFilterModal,
    applyColumnFilter,
    bulkModal,
    setBulkModal,
    bulkSelections,
    setBulkSelections,
    bulkApplying,
    handleBulkApply,
    myEmail = '',
    bulkMembers = [],
    handleSelectAsset,
    getAssetStatusLabel,
    projectId,
    assetApi,
    canAssignTasks = false,
    assigneeEmail,
    setAssigneeEmail,
    assigneeOptions,
    assigneeDueByAssetId,
    canViewAllAssignments = false,
    assigneeTaskStatus = 'unfinished',
    setAssigneeTaskStatus,
    assigneeStageColsByAssetId,
}: ListPanelProps) {
    const SC = mapping?.status_columns || [];
    const statusColors = mapping?.status_colors || {};
    const statusW = Math.max(130, 70 + SC.length * 14);
    const nameW = 220;
    const midW = 150;
    const totalW = nameW + listDisplayCols.length * midW + statusW;
    const { isMobile, height: screenHeight } = usePlatformLayout();
    const mobileBulkBodyHeight = mobileBulkModalBodyHeight(screenHeight);
    const isNative = Platform.OS !== 'web';
    const useStickyGrid = Platform.OS === 'web';
    const stickyHdr: any = useStickyGrid ? { position: 'sticky', top: 0, zIndex: 2, backgroundColor: '#F1F5F9' } : {};
    const stickyL: any = useStickyGrid ? { position: 'sticky', left: 0, zIndex: 3 } : {};
    const stickyR: any = useStickyGrid ? { position: 'sticky', right: 0, zIndex: 3 } : {};

    const [filterQuery, setFilterQuery] = useState('');
    const [pendingFilter, setPendingFilter] = useState<string[]>([]);
    useEffect(() => {
        if (filterModal.visible) {
            setFilterQuery('');
            setPendingFilter(columnFilters[filterModal.columnKey!] || []);
        }
    }, [filterModal.visible, filterModal.columnKey]);

    const filteredFilterOptions = useMemo(() => {
        const q = filterQuery.trim().toLowerCase();
        if (!q) return filterModal.options;
        return filterModal.options.filter((opt) => String(opt).toLowerCase().includes(q));
    }, [filterModal.options, filterQuery]);

    const closeFilterModal = () => {
        setFilterQuery('');
        setFilterModal((p) => ({ ...p, visible: false }));
    };

    // ── "Add filter" column picker (STATUS header dropdown) ──
    const [colPickerOpen, setColPickerOpen] = useState(false);
    const [mobileFilterSheetOpen, setMobileFilterSheetOpen] = useState(false);
    const columnPickList = useMemo(() => {
        const statusCols = (mapping?.status_columns || []).slice().sort((a, b) => a.localeCompare(b));
        return [
            { key: '__task_due__', label: 'Due Date (Assigned)' },
            ...statusCols.map((c) => ({ key: c, label: c })),
        ];
    }, [mapping?.status_columns]);

    /** All filterable fields for mobile sheet (Name, hierarchy cols, tasks, stages). */
    const mobileFieldFilters = useMemo(() => {
        const seen = new Set<string>();
        const out: { key: string; label: string }[] = [];
        const add = (key: string, label: string) => {
            if (!key || seen.has(key)) return;
            seen.add(key);
            out.push({ key, label });
        };
        const nameKey = mapping?.label_column || mapping?.unique_id_column || 'unique_id';
        add(nameKey, 'Name');
        for (const c of listDisplayCols) add(c, c);
        add('__task_due__', 'Due Date (Assigned)');
        for (const c of mapping?.status_columns || []) add(c, c);
        return out;
    }, [mapping?.label_column, mapping?.unique_id_column, mapping?.status_columns, listDisplayCols]);

    // ── Stage task assignment (bulk) ──
    const [assignModal, setAssignModal] = useState(false);
    const [members, setMembers] = useState<ProjectMemberDetail[]>([]);
    const [membersLoading, setMembersLoading] = useState(false);
    const [assignStatusCols, setAssignStatusCols] = useState<Set<string>>(new Set());
    const [assignAssignee, setAssignAssignee] = useState<string>('');
    const [assignAssignDate, setAssignAssignDate] = useState<string>('');
    const [assignDueDate, setAssignDueDate] = useState<string>('');
    const [assignNote, setAssignNote] = useState<string>('');
    const [assignSaving, setAssignSaving] = useState(false);
    const [showDuePicker, setShowDuePicker] = useState(false);
    const [assignAllAssets, setAssignAllAssets] = useState(false);
    const webDateRef = useRef<any>(null);
    const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);
    const [showAssignedOnly, setShowAssignedOnly] = useState<boolean>(() => {
        // Members are locked to self (assigneeEmail set) and typically want "assigned" view.
        // Admins default to all assets unless they explicitly filter by assignee.
        return !!assigneeEmail && !canViewAllAssignments;
    });

    useEffect(() => {
        // Members: always assigned-only (cannot switch to all assets).
        if (!canViewAllAssignments) {
            setShowAssignedOnly(true);
            return;
        }
        // Admins: picking an assignee does not hide the full asset list — use "Assigned only" toggle explicitly.
        if (!assigneeEmail) setShowAssignedOnly(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [assigneeEmail, canViewAllAssignments]);

    const mobileFilterCount = useMemo(() => {
        let n = activeColumnFilterKeys.length;
        if (assetStatusFilter !== 'all') n += 1;
        if (assetSearch.trim()) n += 1;
        if (assigneeEmail) n += 1;
        if (showAssignedOnly) n += 1;
        if (assigneeEmail && showAssignedOnly && assigneeTaskStatus && assigneeTaskStatus !== 'all') n += 1;
        return n;
    }, [
        activeColumnFilterKeys.length,
        assetStatusFilter,
        assetSearch,
        assigneeEmail,
        showAssignedOnly,
        assigneeTaskStatus,
    ]);

    // Tasks assigned to current user (for quick visibility in list)
    const [myStageTasks, setMyStageTasks] = useState<StageTask[]>([]);
    useEffect(() => {
        let active = true;
        assetApi.listMyStageTasks(projectId)
            .then((res: any) => { if (active) setMyStageTasks(res.data || []); })
            .catch(() => { if (active) setMyStageTasks([]); });
        return () => { active = false; };
    }, [projectId]);

    // All stage tasks for admin (to show assigned counts in bulk modal)
    const [allStageTasks, setAllStageTasks] = useState<StageTask[]>([]);
    useEffect(() => {
        if (!canAssignTasks) return;
        let active = true;
        assetApi.listStageTasks(projectId)
            .then((res: any) => { if (active) setAllStageTasks(res.data || []); })
            .catch(() => { if (active) setAllStageTasks([]); });
        return () => { active = false; };
    }, [projectId, canAssignTasks]);

    const assignedByCol = useMemo(() => {
        const m = new Map<string, Set<string>>();
        for (const t of allStageTasks) {
            if (!t.status_column) continue;
            if (!m.has(t.status_column)) m.set(t.status_column, new Set());
            for (const aid of (t.asset_ids || [])) m.get(t.status_column)!.add(aid);
        }
        return m;
    }, [allStageTasks]);

    const [listBulkTab, setListBulkTab] = useState<BulkModalTab>('update');
    const [listPerColCompletion, setListPerColCompletion] = useState<Record<string, { completedBy: string; completedAt: string }>>({});
    const [bulkExcludedIds, setBulkExcludedIds] = useState<Set<string>>(new Set());

    const myTaskByAssetId = useMemo(() => {
        const m = new Map<string, { due?: string; count: number }>();
        for (const t of myStageTasks) {
            const due = t.due_date ? String(t.due_date).slice(0, 10) : undefined;
            for (const aid of (t.asset_ids || [])) {
                const prev = m.get(aid);
                if (!prev) m.set(aid, { due, count: 1 });
                else m.set(aid, { due: prev.due && due ? (prev.due < due ? prev.due : due) : (prev.due || due), count: prev.count + 1 });
            }
        }
        return m;
    }, [myStageTasks]);

    const myTaskColsByAssetId = useMemo(() => {
        const m = new Map<string, Set<string>>();
        for (const t of myStageTasks) {
            const col = t.status_column;
            if (!col) continue;
            for (const aid of (t.asset_ids || [])) {
                const prev = m.get(aid);
                if (prev) prev.add(col);
                else m.set(aid, new Set([col]));
            }
        }
        return m;
    }, [myStageTasks]);

    // When an assignee is selected, show only assets assigned to them.
    // For members, parent locks assigneeEmail to self; for admins, they can switch assignee.
    const assignmentFilteredAssets = useMemo(() => {
        if (!showAssignedOnly) return filteredAssets;
        if (!assigneeEmail) return filteredAssets;
        // Map still loading — show list until assignee tasks are fetched.
        if (!assigneeDueByAssetId) return filteredAssets;
        const base = filteredAssets.filter((a) => assigneeDueByAssetId.has(a.id));
        if (assigneeTaskStatus === 'all') return base;
        const colsMap = assigneeStageColsByAssetId || myTaskColsByAssetId;
        const isFilled = (val: any) => val != null && String(val).trim() !== '';
        return base.filter((a) => {
            const cols = colsMap.get(a.id);
            if (!cols || cols.size === 0) return true;
            const data: any = (a as any).data || {};
            const allDone = Array.from(cols).every((c) => isFilled(data?.[c]));
            if (assigneeTaskStatus === 'unfinished') return !allDone;
            if (assigneeTaskStatus === 'finished') return allDone;
            return true;
        });
    }, [
        filteredAssets,
        assigneeEmail,
        assigneeDueByAssetId,
        showAssignedOnly,
        assigneeTaskStatus,
        assigneeStageColsByAssetId,
        myTaskColsByAssetId,
    ]);

    /** Assets shown in the list/cards (fallback when assignee filter matches nothing). */
    const displayAssets = useMemo(() => {
        if (assignmentFilteredAssets.length > 0) return assignmentFilteredAssets;
        // Admins can intentionally widen back to the current filtered scope.
        // Members must remain restricted to assigned assets only.
        if (canViewAllAssignments && showAssignedOnly && assigneeEmail && filteredAssets.length > 0) return filteredAssets;
        return assignmentFilteredAssets;
    }, [assignmentFilteredAssets, showAssignedOnly, assigneeEmail, filteredAssets, canViewAllAssignments]);

    const bulkTargetAssets = useMemo(
        () => displayAssets.filter((a) => !bulkExcludedIds.has(a.id)),
        [displayAssets, bulkExcludedIds],
    );

    const removeFromBulk = (id: string) => {
        setBulkExcludedIds((prev) => {
            const next = new Set(prev);
            next.add(id);
            const remaining = displayAssets.filter((a) => !next.has(a.id)).length;
            if (remaining === 0) setBulkModal(false);
            return next;
        });
    };

    const getAssetLabel = (a: Asset) => {
        const key = mapping?.label_column || mapping?.unique_id_column || 'unique_id';
        const data = a.data || {};
        return String(data[key] ?? a.id);
    };

    const getAssetLocation = (a: Asset) => {
        const hier = mapping?.hierarchy_columns || [];
        const data = a.data || {};
        const parts = hier
            .map((c) => {
                const v = data[c];
                return v != null && String(v).trim() !== '' ? String(v) : null;
            })
            .filter(Boolean) as string[];
        return parts.length ? parts.join(' > ') : '—';
    };

    const listBulkAssetItems = useMemo(
        () =>
            bulkTargetAssets.map((a) => ({
                id: a.id,
                label: getAssetLabel(a),
                subtitle: getAssetLocation(a),
                dotColor: getAssetStatusLabel(a) === 'complete' ? '#22C55E' : getAssetStatusLabel(a) === 'pending' ? '#EF4444' : '#94A3B8',
            })),
        [bulkTargetAssets, mapping, getAssetStatusLabel],
    );

    const assigneeFilterHidesAll =
        canViewAllAssignments &&
        showAssignedOnly &&
        !!assigneeEmail &&
        assignmentFilteredAssets.length === 0 &&
        filteredAssets.length > 0;

    const pagedAssets = useMemo(
        () =>
            displayAssets.slice(
                listPage * LIST_PAGE_SIZE,
                (listPage + 1) * LIST_PAGE_SIZE,
            ),
        [displayAssets, listPage],
    );

    const openBulkModal = () => {
        const statusCols = mapping?.status_columns || [];
        const today = new Date().toISOString().slice(0, 10);
        const initial: Record<string, string> = {};
        for (const col of statusCols) {
            const allFilled =
                displayAssets.length > 0
                    ? displayAssets.every((a) => {
                          const v = (a as any)?.data?.[col] ?? (a as any)?.[col];
                          return v != null && String(v).trim() !== '';
                      })
                    : false;
            initial[col] = allFilled ? today : '__keep__';
        }
        setBulkSelections(initial);

        // Open immediately with today's date as placeholder.
        const initPer: Record<string, { completedBy: string; completedAt: string }> = {};
        for (const col of statusCols) initPer[col] = { completedBy: myEmail || '', completedAt: today };
        setListPerColCompletion(initPer);
        setListBulkTab('update');
        setBulkExcludedIds(new Set());
        setBulkModal(true);
        setMobileFilterSheetOpen(false);

        // Async: replace placeholder values with real StageTask data once loaded.
        if (!canAssignTasks) return;
        const displayedAssetIds = new Set(displayAssets.map((a) => a.id));
        assetApi.listStageTasks(projectId)
            .then((res: any) => {
                const tasks: StageTask[] = res.data || [];
                setAllStageTasks(tasks);
                setListPerColCompletion((prev) => {
                    const next = { ...prev };
                    for (const col of statusCols) {
                        const colTasks = tasks.filter(
                            (t) =>
                                t.status_column === col &&
                                t.completed_at &&
                                t.completed_by_email &&
                                (t.asset_ids || []).some((id) => displayedAssetIds.has(id)),
                        );
                        if (colTasks.length === 0) continue;
                        const counts = new Map<string, { completedBy: string; completedAt: string; count: number }>();
                        for (const t of colTasks) {
                            const matchCount = (t.asset_ids || []).filter((id) => displayedAssetIds.has(id)).length;
                            const dateStr = String(t.completed_at).slice(0, 10);
                            const key = `${t.completed_by_email}|${dateStr}`;
                            const existing = counts.get(key);
                            if (existing) existing.count += matchCount;
                            else counts.set(key, { completedBy: t.completed_by_email!, completedAt: dateStr, count: matchCount });
                        }
                        let best = { completedBy: '', completedAt: '', count: -1 };
                        for (const v of counts.values()) {
                            if (v.count > best.count) best = v;
                        }
                        next[col] = { completedBy: best.completedBy, completedAt: best.completedAt };
                    }
                    return next;
                });
            })
            .catch(() => { /* keep placeholder values on error */ });
    };

    useEffect(() => {
        if (!canAssignTasks) return;
        if (!assignModal) return;
        let active = true;
        setMembersLoading(true);
        projectApi.members(projectId)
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

    const openAssignModal = () => {
        const sc0 = (mapping?.status_columns || [])[0] || '';
        setAssignStatusCols(sc0 ? new Set([sc0]) : new Set());
        setAssignAssignee('');
        setAssignAssignDate('');
        setAssignDueDate('');
        setAssignNote('');
        setAssignAllAssets(false);
        setAssignModal(true);
    };

    const handleAssignSave = async () => {
        if (!assignStatusCols || assignStatusCols.size === 0) return;
        setAssignSaving(true);
        try {
            const targetAssetIds = (assignAllAssets ? assetList : assignmentFilteredAssets).map((a) => a.id);
            if (targetAssetIds.length === 0) return;
            const base: any = {
                asset_ids: targetAssetIds,
                assigned_to_email: assignAssignee || undefined,
                assign_date: assignAssignDate ? new Date(assignAssignDate).toISOString() : undefined,
                due_date: assignDueDate ? new Date(assignDueDate).toISOString() : undefined,
                note: assignNote?.trim() ? assignNote.trim() : undefined,
            };
            for (const col of Array.from(assignStatusCols)) {
                await assetApi.createStageTask(projectId, { ...base, status_column: col });
            }
            setAssignModal(false);
        } finally {
            setAssignSaving(false);
        }
    };

    const kpiItems = [
        { label: 'Total', value: displayAssets.length, color: '#6366F1' },
        { label: 'Complete', value: displayAssets.filter(a => getAssetStatusLabel(a) === 'complete').length, color: '#22C55E' },
        { label: 'Pending', value: displayAssets.filter(a => getAssetStatusLabel(a) === 'pending').length, color: '#EF4444' },
        ...SC.map(col => ({
            label: col,
            value: displayAssets.filter(a => a.data?.[col] != null && String(a.data[col]).trim() !== '').length,
            color: statusColors[col] || '#0EA5E9',
        })),
    ];

    const renderPagination = () =>
        displayAssets.length > LIST_PAGE_SIZE ? (
            <View style={isMobile ? lStyles.cardPagination : { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 16, borderTopWidth: 1, borderTopColor: '#E2E8F0', gap: 8, backgroundColor: '#F8FAFC', minWidth: isMobile ? undefined : totalW }}>
                <TouchableOpacity
                    disabled={listPage === 0}
                    onPress={() => setListPage(p => p - 1)}
                    style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: listPage === 0 ? '#E2E8F0' : '#CBD5E1', backgroundColor: listPage === 0 ? '#F1F5F9' : '#FFFFFF', opacity: listPage === 0 ? 0.4 : 1 }}
                >
                    <Text style={{ fontSize: 12, color: '#475569', fontWeight: '600' }}>← Prev</Text>
                </TouchableOpacity>
                <Text style={{ fontSize: 12, color: '#64748B' }}>
                    <Text style={{ fontWeight: '700', color: '#334155' }}>{listPage * LIST_PAGE_SIZE + 1}–{Math.min((listPage + 1) * LIST_PAGE_SIZE, displayAssets.length)}</Text>
                    {' of '}
                    <Text style={{ fontWeight: '700', color: '#334155' }}>{displayAssets.length}</Text>
                </Text>
                <TouchableOpacity
                    disabled={(listPage + 1) * LIST_PAGE_SIZE >= displayAssets.length}
                    onPress={() => setListPage(p => p + 1)}
                    style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: (listPage + 1) * LIST_PAGE_SIZE >= displayAssets.length ? '#E2E8F0' : '#CBD5E1', backgroundColor: (listPage + 1) * LIST_PAGE_SIZE >= displayAssets.length ? '#F1F5F9' : '#FFFFFF', opacity: (listPage + 1) * LIST_PAGE_SIZE >= displayAssets.length ? 0.4 : 1 }}
                >
                    <Text style={{ fontSize: 12, color: '#475569', fontWeight: '600' }}>Next →</Text>
                </TouchableOpacity>
            </View>
        ) : null;

    return (
        <View style={[lStyles.listPanel, isNative && { flex: 0, flexGrow: 0 }]}>
            {/* ── KPI Cards ── */}
            {isMobile ? (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                    contentContainerStyle={lStyles.kpiRowScroll}
                >
                    {kpiItems.map((kpi, i) => (
                        <View key={i} style={[lStyles.kpiCardMobile, { borderTopColor: kpi.color }]}>
                            <Text style={lStyles.kpiLabel} numberOfLines={2}>{kpi.label}</Text>
                            <Text style={[lStyles.kpiValue, { color: kpi.color, fontSize: 20 }]}>{kpi.value}</Text>
                        </View>
                    ))}
                </ScrollView>
            ) : (
                <View style={lStyles.kpiRow}>
                    {kpiItems.map((kpi, i) => (
                        <View key={i} style={[lStyles.kpiCard, { borderTopColor: kpi.color }]}>
                            <Text style={lStyles.kpiLabel} numberOfLines={2}>{kpi.label}</Text>
                            <Text style={[lStyles.kpiValue, { color: kpi.color }]}>{kpi.value}</Text>
                        </View>
                    ))}
                </View>
            )}

            {/* ── Search + filters (mobile: sheet + bulk bar; web: inline chips) ── */}
            <View style={[lStyles.filterBar, isMobile && { flexDirection: 'column', alignItems: 'stretch', gap: 8, paddingVertical: 10 }]}>
                <View style={[lStyles.searchBox, isMobile && { minWidth: undefined, width: '100%' }]}>
                    <Ionicons name="search" size={14} color="#9CA3AF" />
                    <TextInput
                        style={lStyles.searchInput}
                        placeholder="Search assets..."
                        placeholderTextColor="#9CA3AF"
                        value={assetSearch}
                        onChangeText={v => { setAssetSearch(v); setListPage(0); }}
                    />
                    {!!assetSearch.trim() && (
                        <TouchableOpacity onPress={() => setAssetSearch('')}>
                            <Ionicons name="close-circle" size={14} color="#9CA3AF" />
                        </TouchableOpacity>
                    )}
                </View>

                {isMobile ? (
                    <View style={lStyles.mobileActionRow}>
                        <TouchableOpacity
                            style={[lStyles.mobileFilterBtn, mobileFilterCount > 0 && lStyles.mobileFilterBtnActive]}
                            onPress={() => setMobileFilterSheetOpen(true)}
                        >
                            <Ionicons name="options-outline" size={18} color={mobileFilterCount > 0 ? '#0696D7' : '#64748B'} />
                            <Text style={{ fontSize: 14, fontWeight: '700', color: mobileFilterCount > 0 ? '#0696D7' : '#334155' }}>
                                Filters
                            </Text>
                            {mobileFilterCount > 0 && (
                                <View style={lStyles.mobileFilterBadge}>
                                    <Text style={{ fontSize: 10, fontWeight: '800', color: '#FFF' }}>{mobileFilterCount}</Text>
                                </View>
                            )}
                        </TouchableOpacity>
                        {SC.length > 0 && displayAssets.length > 0 && (
                            <TouchableOpacity style={lStyles.mobileBulkBtn} onPress={openBulkModal}>
                                <Ionicons name="checkmark-done-outline" size={18} color="#FFF" />
                                <Text style={{ fontSize: 14, fontWeight: '800', color: '#FFF' }}>Bulk ({displayAssets.length})</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                ) : (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 5, paddingLeft: 8 }}
                >
                    {[
                        { key: 'all', label: 'All' },
                        { key: 'pending', label: 'Pending' },
                        { key: 'complete', label: 'Complete' },
                        ...SC.map(col => ({ key: `${col}:filled`, label: `${col} ✓` })),
                    ].map(opt => (
                        <TouchableOpacity
                            key={opt.key}
                            style={[lStyles.filterChip, assetStatusFilter === opt.key && lStyles.filterChipActive]}
                            onPress={() => { setAssetStatusFilter(opt.key); setListPage(0); }}
                        >
                            <Text style={[lStyles.filterChipText, assetStatusFilter === opt.key && lStyles.filterChipTextActive]}>{opt.label}</Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
                )}

                {/* Assignment focus (admins can switch assignee) — web/tablet inline */}
                {!isMobile && assigneeOptions && assigneeOptions.length > 0 && setAssigneeEmail && (
                    <TouchableOpacity
                        onPress={() => { if (canViewAllAssignments) setAssigneePickerOpen(true); }}
                        activeOpacity={canViewAllAssignments ? 0.85 : 1}
                        style={{
                            marginLeft: isMobile ? 0 : 10,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            paddingHorizontal: 10,
                            paddingVertical: 8,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: assigneeEmail ? '#FDBA74' : '#E2E8F0',
                            backgroundColor: '#FFFFFF',
                            opacity: canViewAllAssignments ? 1 : 0.85,
                        }}
                        {...(Platform.OS === 'web' ? ({ title: canViewAllAssignments ? 'Filter assignments by assignee' : 'Showing your assignments' } as any) : {})}
                    >
                        <Ionicons name="people-outline" size={14} color={assigneeEmail ? '#C2410C' : '#94A3B8'} />
                        <Text style={{ fontSize: 12, fontWeight: '800', color: assigneeEmail ? '#7C2D12' : '#64748B' }} numberOfLines={1}>
                            {assigneeEmail ? (assigneeOptions.find((o) => o.email === assigneeEmail)?.label || assigneeEmail) : 'All assignees'}
                        </Text>
                        {canViewAllAssignments && <Ionicons name="chevron-down" size={14} color="#94A3B8" />}
                    </TouchableOpacity>
                )}

                {/* Toggle: Assigned only vs All assets — web/tablet */}
                {!isMobile && !!assigneeEmail && canViewAllAssignments && (
                    <TouchableOpacity
                        onPress={() => setShowAssignedOnly((v) => !v)}
                        style={{
                            marginLeft: 8,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            paddingHorizontal: 10,
                            paddingVertical: 8,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: showAssignedOnly ? '#FDBA74' : '#E2E8F0',
                            backgroundColor: showAssignedOnly ? '#FFF7ED' : '#FFFFFF',
                        }}
                        {...(Platform.OS === 'web' ? ({ title: showAssignedOnly ? 'Showing assigned assets only' : 'Showing all assets' } as any) : {})}
                    >
                        <Ionicons name={showAssignedOnly ? 'filter' : 'list'} size={14} color={showAssignedOnly ? '#C2410C' : '#64748B'} />
                        <Text style={{ fontSize: 12, fontWeight: '900', color: showAssignedOnly ? '#7C2D12' : '#64748B' }}>
                            {showAssignedOnly ? 'Assigned only' : 'All assets'}
                        </Text>
                    </TouchableOpacity>
                )}

                {/* Assigned task status: unfinished vs finished — web/tablet */}
                {!isMobile && !!assigneeEmail && showAssignedOnly && setAssigneeTaskStatus && (
                    <View style={{ marginLeft: 8, flexDirection: 'row', borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: '#E2E8F0' }}>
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
                                        paddingHorizontal: 10,
                                        paddingVertical: 8,
                                        backgroundColor: active ? '#EFF6FF' : '#FFFFFF',
                                        borderRightWidth: opt.key === 'all' ? 0 : 1,
                                        borderRightColor: '#E2E8F0',
                                    }}
                                >
                                    <Text style={{ fontSize: 12, fontWeight: '900', color: active ? '#1D4ED8' : '#64748B' }}>
                                        {opt.label}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                )}

                {!isMobile && SC.length > 0 && displayAssets.length > 0 && (
                    <TouchableOpacity style={lStyles.bulkActionBtn} onPress={openBulkModal}>
                        <Ionicons name="checkmark-done-outline" size={13} color="#FFF" />
                        <Text style={lStyles.bulkActionText}>Bulk ({displayAssets.length})</Text>
                    </TouchableOpacity>
                )}
            </View>

            {/* ── Active Filters Bar ── */}
            {isFiltered && (
                <View style={lStyles.activeBar}>
                    <Ionicons name="funnel" size={11} color="#0696D7" />
                    <Text style={lStyles.activeBarCount}>{displayAssets.length} of {assetList.length}</Text>
                    {activeColumnFilterKeys.map(k => {
                        const vals = columnFilters[k] || [];
                        const label = k === '__task_due__' ? 'Due Date' : k;
                        const displayVals = vals.map(v => {
                            if (k === '__task_due__' && v === '__none__') return '(No due date)';
                            return v;
                        });
                        const displayText = displayVals.length > 2
                            ? `${displayVals.length} selected`
                            : displayVals.join(', ');
                        return (
                            <View key={k} style={lStyles.activeChip}>
                                <Text style={lStyles.activeChipText} numberOfLines={1}>
                                    {label}: {displayText}
                                </Text>
                                <TouchableOpacity onPress={() => setColumnFilters(p => ({ ...p, [k]: null }))}>
                                    <Ionicons name="close" size={10} color="#0570AB" />
                                </TouchableOpacity>
                            </View>
                        );
                    })}
                    {assetStatusFilter !== 'all' && (
                        <View style={lStyles.activeChip}>
                            <Text style={lStyles.activeChipText}>{assetStatusFilter}</Text>
                            <TouchableOpacity onPress={() => setAssetStatusFilter('all')}>
                                <Ionicons name="close" size={10} color="#0570AB" />
                            </TouchableOpacity>
                        </View>
                    )}
                    <TouchableOpacity onPress={clearAllFilters} style={{ marginLeft: 4 }}>
                        <Text style={{ fontSize: 10, color: '#0570AB', fontWeight: '700', textDecorationLine: 'underline' }}>Clear all</Text>
                    </TouchableOpacity>
                </View>
            )}

            {/* ── Mobile filter sheet (status + column filters + assignee) ── */}
            <Modal
                visible={isMobile && mobileFilterSheetOpen}
                transparent
                animationType="slide"
                onRequestClose={() => setMobileFilterSheetOpen(false)}
            >
                <View style={lStyles.mobileSheetOverlay}>
                    <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={() => setMobileFilterSheetOpen(false)} />
                    <View style={lStyles.mobileSheet}>
                        <View style={lStyles.mobileSheetHeader}>
                            <Ionicons name="options-outline" size={20} color="#0696D7" />
                            <Text style={{ flex: 1, marginLeft: 10, fontSize: 17, fontWeight: '800', color: '#0F172A' }}>
                                Filters
                            </Text>
                            <Text style={{ fontSize: 12, color: '#64748B', fontWeight: '600', marginRight: 10 }}>
                                {displayAssets.length} shown
                            </Text>
                            <TouchableOpacity onPress={() => setMobileFilterSheetOpen(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                                <Ionicons name="close" size={24} color="#64748B" />
                            </TouchableOpacity>
                        </View>
                        <ScrollView bounces={false} style={{ maxHeight: 520 }}>
                            <View style={lStyles.mobileSheetSection}>
                                <Text style={lStyles.mobileSheetSectionTitle}>Status</Text>
                                <View style={lStyles.mobileSheetRow}>
                                    {[
                                        { key: 'all', label: 'All' },
                                        { key: 'pending', label: 'Pending' },
                                        { key: 'complete', label: 'Complete' },
                                        ...SC.map(col => ({ key: `${col}:filled`, label: `${col} ✓` })),
                                    ].map(opt => (
                                        <TouchableOpacity
                                            key={opt.key}
                                            style={[lStyles.filterChip, assetStatusFilter === opt.key && lStyles.filterChipActive]}
                                            onPress={() => { setAssetStatusFilter(opt.key); setListPage(0); }}
                                        >
                                            <Text style={[lStyles.filterChipText, assetStatusFilter === opt.key && lStyles.filterChipTextActive]}>
                                                {opt.label}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                            </View>

                            <View style={lStyles.mobileSheetSection}>
                                <Text style={lStyles.mobileSheetSectionTitle}>Filter by field</Text>
                                <Text style={{ fontSize: 12, color: '#64748B', marginBottom: 8 }}>
                                    Same as web column filters — pick a field, then choose values.
                                </Text>
                                {mobileFieldFilters.map((c) => {
                                    const active = !!columnFilters[c.key];
                                    return (
                                        <TouchableOpacity
                                            key={c.key}
                                            style={[lStyles.mobileSheetField, active && { borderColor: '#0696D7', backgroundColor: '#EFF6FF' }]}
                                            onPress={() => {
                                                setMobileFilterSheetOpen(false);
                                                openFilterModal(c.key, c.label);
                                            }}
                                        >
                                            <Text style={{ fontSize: 14, fontWeight: '700', color: active ? '#0696D7' : '#334155', flex: 1 }} numberOfLines={1}>
                                                {c.label}
                                            </Text>
                                            {active ? (
                                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#0696D7' }}>Active</Text>
                                                    <Ionicons name="chevron-forward" size={16} color="#0696D7" />
                                                </View>
                                            ) : (
                                                <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
                                            )}
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>

                            {assigneeOptions && assigneeOptions.length > 0 && setAssigneeEmail && (
                                <View style={lStyles.mobileSheetSection}>
                                    <Text style={lStyles.mobileSheetSectionTitle}>Assignee</Text>
                                    <TouchableOpacity
                                        style={lStyles.mobileSheetField}
                                        onPress={() => {
                                            if (canViewAllAssignments) {
                                                setMobileFilterSheetOpen(false);
                                                setAssigneePickerOpen(true);
                                            }
                                        }}
                                    >
                                        <Ionicons name="people-outline" size={16} color="#64748B" />
                                        <Text style={{ flex: 1, marginLeft: 8, fontSize: 14, fontWeight: '600', color: '#334155' }} numberOfLines={1}>
                                            {assigneeEmail
                                                ? (assigneeOptions.find((o) => o.email === assigneeEmail)?.label || assigneeEmail)
                                                : 'All assignees'}
                                        </Text>
                                        {canViewAllAssignments && <Ionicons name="chevron-forward" size={16} color="#94A3B8" />}
                                    </TouchableOpacity>
                                    {!!assigneeEmail && canViewAllAssignments && (
                                        <TouchableOpacity
                                            style={[lStyles.mobileSheetField, showAssignedOnly && { borderColor: '#FDBA74', backgroundColor: '#FFF7ED' }]}
                                            onPress={() => setShowAssignedOnly((v) => !v)}
                                        >
                                            <Text style={{ fontSize: 14, fontWeight: '700', color: '#334155' }}>
                                                {showAssignedOnly ? 'Showing assigned only' : 'Showing all assets'}
                                            </Text>
                                            <Ionicons name={showAssignedOnly ? 'checkbox' : 'square-outline'} size={20} color={showAssignedOnly ? '#C2410C' : '#94A3B8'} />
                                        </TouchableOpacity>
                                    )}
                                    {!!assigneeEmail && showAssignedOnly && setAssigneeTaskStatus && (
                                        <View style={[lStyles.mobileSheetRow, { marginTop: 4 }]}>
                                            {([
                                                { key: 'unfinished', label: 'Unfinished' },
                                                { key: 'finished', label: 'Finished' },
                                                { key: 'all', label: 'All' },
                                            ] as const).map((opt) => (
                                                <TouchableOpacity
                                                    key={opt.key}
                                                    style={[lStyles.filterChip, assigneeTaskStatus === opt.key && lStyles.filterChipActive]}
                                                    onPress={() => setAssigneeTaskStatus(opt.key)}
                                                >
                                                    <Text style={[lStyles.filterChipText, assigneeTaskStatus === opt.key && lStyles.filterChipTextActive]}>
                                                        {opt.label}
                                                    </Text>
                                                </TouchableOpacity>
                                            ))}
                                        </View>
                                    )}
                                </View>
                            )}
                        </ScrollView>
                        <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 8, borderTopWidth: 1, borderTopColor: '#E2E8F0' }}>
                            {SC.length > 0 && displayAssets.length > 0 && (
                                <TouchableOpacity style={[lStyles.mobileBulkBtn, { width: '100%' }]} onPress={openBulkModal}>
                                    <Ionicons name="checkmark-done-outline" size={18} color="#FFF" />
                                    <Text style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>
                                        Bulk update ({displayAssets.length} assets)
                                    </Text>
                                </TouchableOpacity>
                            )}
                            {isFiltered && (
                                <TouchableOpacity
                                    onPress={() => { clearAllFilters(); setShowAssignedOnly(false); if (canViewAllAssignments && setAssigneeEmail) setAssigneeEmail(null); }}
                                    style={{ paddingVertical: 12, alignItems: 'center', borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0' }}
                                >
                                    <Text style={{ fontSize: 14, fontWeight: '700', color: '#64748B' }}>Clear all filters</Text>
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity
                                onPress={() => setMobileFilterSheetOpen(false)}
                                style={{ paddingVertical: 12, alignItems: 'center', borderRadius: 8, backgroundColor: '#0696D7' }}
                            >
                                <Text style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>Done</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ── Column Filter Modal ── */}
            <Modal visible={filterModal.visible} transparent animationType="fade" onRequestClose={closeFilterModal}>
                <View style={[styles.filterModalOverlay, isMobile && styles.filterModalOverlayMobile]}>
                    <View style={[styles.filterModalContent, isMobile && styles.filterModalContentMobile]}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="funnel" size={15} color="#0696D7" />
                            <Text style={[styles.filterModalTitle, { flex: 1 }]} numberOfLines={1}>
                                Filter: {filterModal.label}
                            </Text>
                            {pendingFilter.length > 0 && (
                                <Text style={{ fontSize: 11, color: '#0696D7', fontWeight: '700', marginRight: 8 }}>
                                    {pendingFilter.length} selected
                                </Text>
                            )}
                            <TouchableOpacity
                                onPress={closeFilterModal}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                style={styles.filterModalHeaderClose}
                            >
                                <Ionicons name="close" size={20} color="#64748B" />
                            </TouchableOpacity>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#D4D4D4', borderRadius: 3, backgroundColor: '#FFFFFF', paddingHorizontal: 10, paddingVertical: 8, marginBottom: 10 }}>
                            <Ionicons name="search" size={14} color="#9CA3AF" />
                            <TextInput
                                value={filterQuery}
                                onChangeText={setFilterQuery}
                                placeholder="Search values..."
                                placeholderTextColor="#9CA3AF"
                                style={{ flex: 1, fontSize: 13, color: '#1A1A1A' }}
                                autoCapitalize="none"
                                autoCorrect={false}
                            />
                            {!!filterQuery.trim() && (
                                <TouchableOpacity onPress={() => setFilterQuery('')}>
                                    <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                                </TouchableOpacity>
                            )}
                        </View>
                        <ScrollView style={{ maxHeight: 280, marginBottom: 12 }}>
                            <TouchableOpacity
                                style={[styles.filterOption, pendingFilter.length === 0 && styles.filterOptionActive]}
                                onPress={() => setPendingFilter([])}
                            >
                                <Text style={[styles.filterOptionText, pendingFilter.length === 0 && { color: '#0696D7', fontWeight: '700' }]}>(Show all)</Text>
                                {pendingFilter.length === 0 && <Ionicons name="checkmark" size={14} color="#0696D7" />}
                            </TouchableOpacity>
                            {filteredFilterOptions.map(opt => {
                                const isActive = pendingFilter.includes(opt);
                                const display =
                                    filterModal.columnKey === '__task_due__'
                                        ? (opt === '__none__' ? '(No due date)' : opt)
                                        : opt;
                                return (
                                    <TouchableOpacity
                                        key={opt}
                                        style={[styles.filterOption, isActive && styles.filterOptionActive]}
                                        onPress={() => {
                                            setPendingFilter(prev =>
                                                prev.includes(opt) ? prev.filter(v => v !== opt) : [...prev, opt]
                                            );
                                        }}
                                    >
                                        <Text style={[styles.filterOptionText, isActive && { color: '#0696D7', fontWeight: '700' }]}>{display}</Text>
                                        {isActive && <Ionicons name="checkbox" size={14} color="#0696D7" />}
                                    </TouchableOpacity>
                                );
                            })}
                            {filteredFilterOptions.length === 0 && (
                                <View style={{ paddingVertical: 18, alignItems: 'center' }}>
                                    <Text style={{ color: '#999999', fontSize: 12, fontWeight: '600' }}>No matches</Text>
                                </View>
                            )}
                        </ScrollView>
                        <View style={[styles.bulkModalFooter, isMobile && styles.bulkModalFooterMobile, !isMobile && { marginTop: 4 }]}>
                            <TouchableOpacity
                                style={[styles.filterCloseBtn, !isMobile && styles.modalFooterBtnWeb, isMobile && styles.modalFooterBtnMobile, { marginTop: 0, alignSelf: 'stretch' }]}
                                onPress={closeFilterModal}
                            >
                                <Text style={[styles.filterCloseText, isMobile && { textAlign: 'center' }]}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[
                                    styles.bulkApplyBtn,
                                    !isMobile && styles.modalFooterBtnWeb,
                                    isMobile && styles.bulkApplyBtnMobile,
                                    { marginTop: 0, alignSelf: 'stretch' },
                                ]}
                                onPress={() => applyColumnFilter(pendingFilter.length > 0 ? pendingFilter : null)}
                            >
                                <Text style={[styles.bulkApplyBtnText, isMobile && { textAlign: 'center' }]}>
                                    Apply{pendingFilter.length > 0 ? ` (${pendingFilter.length})` : ''}
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ── Assignment assignee picker (admins/project-admins) ── */}
            {assigneePickerOpen && assigneeOptions && setAssigneeEmail && (
                <Modal visible transparent animationType="fade" onRequestClose={() => setAssigneePickerOpen(false)}>
                    <TouchableOpacity
                        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center', padding: 20 }}
                        activeOpacity={1}
                        onPress={() => setAssigneePickerOpen(false)}
                    >
                        <View style={{ width: 440, backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', overflow: 'hidden', maxHeight: 520 }}>
                            <View style={{ padding: 14, borderBottomWidth: 1, borderBottomColor: '#E2E8F0', flexDirection: 'row', alignItems: 'center' }}>
                                <Ionicons name="people-outline" size={16} color="#0284C7" />
                                <Text style={{ fontSize: 14, fontWeight: '800', color: '#0F172A', flex: 1, marginLeft: 8 }}>Select assignee</Text>
                                <TouchableOpacity onPress={() => setAssigneePickerOpen(false)} style={{ padding: 6 }}>
                                    <Ionicons name="close" size={18} color="#64748B" />
                                </TouchableOpacity>
                            </View>
                            <ScrollView bounces={false}>
                                <TouchableOpacity
                                    style={{ paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F1F5F9', flexDirection: 'row', alignItems: 'center', gap: 10 }}
                                    onPress={() => { setAssigneeEmail(null); setAssigneePickerOpen(false); }}
                                >
                                    <Ionicons name="layers-outline" size={15} color="#94A3B8" />
                                    <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '700', fontStyle: 'italic' }}>All</Text>
                                    {!assigneeEmail && <Ionicons name="checkmark" size={16} color="#0284C7" style={{ marginLeft: 'auto' as any }} />}
                                </TouchableOpacity>
                                {assigneeOptions.map((opt) => {
                                    const active = assigneeEmail === opt.email;
                                    return (
                                        <TouchableOpacity
                                            key={opt.email}
                                            style={{ paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F1F5F9', flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: active ? '#E0F2FE' : '#FFFFFF' }}
                                            onPress={() => { setAssigneeEmail(opt.email); setAssigneePickerOpen(false); }}
                                        >
                                            <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={16} color={active ? '#0284C7' : '#94A3B8'} />
                                            <Text style={{ fontSize: 13, color: active ? '#0369A1' : '#0F172A', fontWeight: active ? '800' : '600', flex: 1 }} numberOfLines={1}>
                                                {opt.label}
                                            </Text>
                                            {active && <Ionicons name="checkmark" size={16} color="#0284C7" />}
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                        </View>
                    </TouchableOpacity>
                </Modal>
            )}

            {/* ── Pick a column to filter (STATUS header dropdown) ── */}
            <Modal visible={colPickerOpen} transparent animationType="fade" onRequestClose={() => setColPickerOpen(false)}>
                <View style={[styles.filterModalOverlay, isMobile && styles.filterModalOverlayMobile]}>
                    <View style={[styles.filterModalContent, !isMobile && { maxWidth: 420 }, isMobile && styles.filterModalContentMobile]}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="options-outline" size={16} color="#0696D7" />
                            <Text style={styles.filterModalTitle}>Add filter</Text>
                        </View>
                        <Text style={{ fontSize: 12, color: '#666666', marginBottom: 10 }}>
                            Choose a column, then pick a value.
                        </Text>
                        <ScrollView style={{ maxHeight: 320, marginBottom: 12 }}>
                            {columnPickList.map((c) => (
                                <TouchableOpacity
                                    key={c.key}
                                    style={styles.filterOption}
                                    onPress={() => {
                                        setColPickerOpen(false);
                                        openFilterModal(c.key, c.label);
                                    }}
                                >
                                    <Text style={styles.filterOptionText} numberOfLines={1}>{c.label}</Text>
                                    <Ionicons name="chevron-forward" size={14} color="#94A3B8" />
                                </TouchableOpacity>
                            ))}
                        </ScrollView>
                        <TouchableOpacity
                            style={[styles.filterCloseBtn, isMobile && styles.modalFooterBtnMobile]}
                            onPress={() => setColPickerOpen(false)}
                        >
                            <Text style={[styles.filterCloseText, isMobile && { textAlign: 'center' }]}>Close</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </Modal>

            {/* ── Bulk Status Modal ── */}
            <Modal visible={bulkModal} transparent animationType="fade" onRequestClose={() => setBulkModal(false)}>
                <View style={[styles.filterModalOverlay, isMobile && styles.filterModalOverlayMobile]}>
                    <View style={[styles.filterModalContent, !isMobile && styles.filterModalContentBulkWeb, isMobile && styles.filterModalContentMobile]}>
                        <View style={{ flexShrink: 0 }}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="checkmark-done-outline" size={15} color="#0696D7" />
                            <Text style={[styles.filterModalTitle, { flex: 1 }]} numberOfLines={2}>
                                Bulk Update — {bulkTargetAssets.length} assets
                            </Text>
                        </View>
                        <Text style={styles.bulkModalHint}>Set status fields for all filtered assets.</Text>
                        </View>

                        <BulkModalTabBar
                            tab={listBulkTab}
                            setTab={setListBulkTab}
                            accent="#0696D7"
                            canEdit={!!canAssignTasks}
                            variant="light"
                        />

                        <View style={isMobile ? [styles.bulkModalBodyMobile, { height: mobileBulkBodyHeight }] : undefined}>
                        {listBulkTab === 'update' && (
                        <ScrollView style={{ maxHeight: isMobile ? mobileBulkBodyHeight : 320, height: isMobile ? mobileBulkBodyHeight : undefined, marginBottom: isMobile ? 0 : 14 }} bounces={false}>
                            {SC.map(col => {
                                const sel = bulkSelections[col] ?? '__keep__';
                                const total = bulkTargetAssets.length;
                                const doneCount = bulkTargetAssets.filter(a => { const v = (a as any)?.data?.[col] ?? (a as any)?.[col]; return v != null && String(v).trim() !== ''; }).length;
                                const allDone = doneCount === total;
                                const noneDone = doneCount === 0;
                                const pillColor = allDone ? '#16A34A' : noneDone ? '#94A3B8' : '#D97706';
                                return (
                                    <View key={col} style={styles.bulkFieldRow}>
                                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 6 }}>
                                            <Text style={[styles.bulkFieldLabel, { flexShrink: 1, maxWidth: '100%' }]} numberOfLines={2}>{col}</Text>
                                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, justifyContent: 'flex-end', flex: 1, minWidth: 120 }}>
                                                <View style={{ backgroundColor: pillColor + '22', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, borderWidth: 1, borderColor: pillColor + '66' }}>
                                                    <Text style={{ fontSize: 10, fontWeight: '700', color: pillColor }}>{doneCount}/{total} done</Text>
                                                </View>
                                            </View>
                                        </View>
                                        <View style={styles.bulkFieldBtns}>
                                            {[
                                                { v: new Date().toISOString().slice(0, 10), label: '✓ Done' },
                                                { v: '', label: 'Due' },
                                            ].map(opt => (
                                                <TouchableOpacity
                                                    key={opt.label}
                                                    style={[styles.bulkOptionBtn, sel === opt.v && styles.bulkOptionBtnActive]}
                                                    onPress={() => setBulkSelections(p => ({ ...p, [col]: p[col] === opt.v ? '__keep__' : opt.v }))}
                                                >
                                                    <Text style={[styles.bulkOptionText, sel === opt.v && styles.bulkOptionTextActive]}>{opt.label}</Text>
                                                </TouchableOpacity>
                                            ))}
                                        </View>
                                    </View>
                                );
                            })}
                        </ScrollView>
                        )}

                        {listBulkTab === 'edit' && canAssignTasks && (
                            <ScrollView style={{ maxHeight: isMobile ? mobileBulkBodyHeight : 320, height: isMobile ? mobileBulkBodyHeight : undefined, marginBottom: isMobile ? 0 : 14 }} bounces={false}>
                                {SC.map(col => {
                                    const total = bulkTargetAssets.length;
                                    const doneCount = bulkTargetAssets.filter(a => { const v = (a as any)?.data?.[col] ?? (a as any)?.[col]; return v != null && String(v).trim() !== ''; }).length;
                                    const allDone = doneCount === total;
                                    const noneDone = doneCount === 0;
                                    const dotColor = allDone ? '#16A34A' : noneDone ? '#475569' : '#D97706';
                                    const row = listPerColCompletion[col] || { completedBy: myEmail || '', completedAt: '' };
                                    const opts = [{ email: myEmail || '', label: 'Me' }, ...(bulkMembers || []).filter(m => m.email !== myEmail).map(m => ({ email: m.email, label: m.full_name || m.email }))];
                                    return (
                                        <View key={col} style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 12, marginBottom: 10 }}>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                                                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dotColor }} />
                                                <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A', flex: 1 }} numberOfLines={1}>{col}</Text>
                                                <Text style={{ fontSize: 10, color: '#0696D7', fontWeight: '700' }}>{doneCount}/{total} done</Text>
                                            </View>
                                            <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', marginBottom: 4 }}>COMPLETED BY</Text>
                                            <View style={{ marginBottom: 8 }}>
                                                {Platform.OS === 'web' ? (
                                                    React.createElement('select', { value: row.completedBy, onChange: (e: any) => setListPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedBy: e.target.value } })), style: { width: '100%', fontSize: 12, border: '1px solid #E2E8F0', borderRadius: 6, padding: '5px 8px', background: '#FFFFFF', color: '#0F172A', outline: 'none' } }, opts.map(o => React.createElement('option', { key: o.email, value: o.email }, o.label)))
                                                ) : (
                                                    <TextInput value={row.completedBy} onChangeText={v => setListPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedBy: v } }))} placeholder="Email" style={{ fontSize: 12, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5, color: '#0F172A', backgroundColor: '#FFFFFF' }} />
                                                )}
                                            </View>
                                            <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700', marginBottom: 4 }}>COMPLETED ON</Text>
                                            {Platform.OS === 'web' ? (
                                                React.createElement('input', { type: 'date', value: row.completedAt, onChange: (e: any) => setListPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedAt: e.target.value } })), style: { width: '100%', fontSize: 12, border: '1px solid #E2E8F0', borderRadius: 6, padding: '5px 8px', background: '#FFFFFF', color: '#0F172A', outline: 'none', boxSizing: 'border-box' } })
                                            ) : (
                                                <TextInput value={row.completedAt} onChangeText={v => setListPerColCompletion(p => ({ ...p, [col]: { ...p[col], completedAt: v } }))} placeholder="YYYY-MM-DD" style={{ fontSize: 12, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5, color: '#0F172A', backgroundColor: '#FFFFFF' }} />
                                            )}
                                        </View>
                                    );
                                })}
                            </ScrollView>
                        )}

                        {listBulkTab === 'assets' && (
                            <BulkSelectedAssetsList
                                items={listBulkAssetItems}
                                variant="light"
                                maxHeight={320}
                                bodyHeight={isMobile ? mobileBulkBodyHeight : undefined}
                                onRemove={removeFromBulk}
                            />
                        )}
                        </View>

                        <View style={[styles.bulkModalFooter, isMobile && styles.bulkModalFooterMobile]}>
                            <TouchableOpacity
                                style={[styles.filterCloseBtn, !isMobile && styles.modalFooterBtnWeb, isMobile && styles.modalFooterBtnMobile]}
                                onPress={() => setBulkModal(false)}
                            >
                                <Text style={styles.filterCloseText}>Cancel</Text>
                            </TouchableOpacity>
                            {canAssignTasks && (
                            <TouchableOpacity
                                style={[
                                    styles.filterCloseBtn,
                                    { borderWidth: 1, borderColor: '#38BDF8', backgroundColor: '#E0F2FE' },
                                    !isMobile && styles.modalFooterBtnWeb,
                                    isMobile && styles.modalFooterBtnMobile,
                                ]}
                                onPress={openAssignModal}
                                disabled={bulkTargetAssets.length === 0 || (mapping?.status_columns || []).length === 0}
                            >
                                <Text style={[styles.filterCloseText, { color: '#0369A1', fontWeight: '800' }, isMobile && { textAlign: 'center' }]} numberOfLines={isMobile ? 2 : 1}>
                                    Assign due/owner
                                </Text>
                            </TouchableOpacity>
                            )}
                            <TouchableOpacity
                                style={[
                                    styles.bulkApplyBtn,
                                    !isMobile && styles.modalFooterBtnWeb,
                                    isMobile && styles.bulkApplyBtnMobile,
                                    bulkApplying && { opacity: 0.6 },
                                ]}
                                onPress={() => {
                                    // Only pass per-col completion override when the user
                                    // explicitly configured it on the Edit Completion tab.
                                    // On the Update tab the backend writes audit fields automatically.
                                    const lPcMap: Record<string, { completedByEmail: string; completedAt: string }> | undefined =
                                        listBulkTab === 'edit'
                                            ? Object.fromEntries(
                                                  Object.entries(listPerColCompletion).map(([col, r]) => [
                                                      col,
                                                      { completedByEmail: r.completedBy || myEmail || '', completedAt: r.completedAt },
                                                  ]),
                                              )
                                            : undefined;
                                    handleBulkApply(bulkTargetAssets.map(a => a.id), {}, lPcMap);
                                }}
                                disabled={bulkApplying}
                            >
                                {bulkApplying
                                    ? <ActivityIndicator size="small" color="#FFF" />
                                    : (
                                        <>
                                            <Ionicons name="checkmark-circle" size={16} color="#FFF" />
                                            <Text style={[styles.bulkApplyBtnText, isMobile && { textAlign: 'center' }]} numberOfLines={1}>
                                                {isMobile ? `Apply (${bulkTargetAssets.length})` : `Apply to ${bulkTargetAssets.length} assets`}
                                            </Text>
                                        </>
                                    )}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ── Assign Stage Task Modal (admin-only UI) ── */}
            <Modal visible={canAssignTasks && assignModal} transparent animationType="fade" onRequestClose={() => setAssignModal(false)}>
                <View style={[styles.filterModalOverlay, isMobile && styles.filterModalOverlayMobile]}>
                    <View style={[styles.filterModalContent, !isMobile && { maxWidth: 520 }, isMobile && styles.filterModalContentMobile]}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="calendar-outline" size={15} color="#0284C7" />
                            <Text style={[styles.filterModalTitle, { flex: 1 }]} numberOfLines={2}>
                                Assign stage task — {(assignAllAssets ? assetList.length : displayAssets.length)} assets
                            </Text>
                        </View>
                        <Text style={styles.bulkModalHint}>Assign an owner and due date for a specific status column.</Text>

                        {/* Asset scope */}
                        <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '800', marginBottom: 6, marginTop: 2 }}>SCOPE</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                            <TouchableOpacity
                                onPress={() => setAssignAllAssets(false)}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: !assignAllAssets ? '#38BDF8' : '#E2E8F0', backgroundColor: !assignAllAssets ? '#E0F2FE' : '#FFFFFF' }}
                            >
                                <Ionicons name={!assignAllAssets ? 'radio-button-on' : 'radio-button-off'} size={14} color={!assignAllAssets ? '#0284C7' : '#94A3B8'} />
                                <Text style={{ fontSize: 12, fontWeight: '900', color: !assignAllAssets ? '#0369A1' : '#64748B' }}>
                                    Current ({assignmentFilteredAssets.length})
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => setAssignAllAssets(true)}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: assignAllAssets ? '#38BDF8' : '#E2E8F0', backgroundColor: assignAllAssets ? '#E0F2FE' : '#FFFFFF' }}
                            >
                                <Ionicons name={assignAllAssets ? 'radio-button-on' : 'radio-button-off'} size={14} color={assignAllAssets ? '#0284C7' : '#94A3B8'} />
                                <Text style={{ fontSize: 12, fontWeight: '900', color: assignAllAssets ? '#0369A1' : '#64748B' }}>
                                    All assets ({assetList.length})
                                </Text>
                            </TouchableOpacity>
                        </View>

                        {/* Status column */}
                        <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '800', marginBottom: 6, marginTop: 2 }}>STATUS COLUMN</Text>
                        <View style={{ borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, overflow: 'hidden', marginBottom: 10 }}>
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
                                            style={{ paddingHorizontal: 12, paddingVertical: 10, backgroundColor: active ? '#E0F2FE' : '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' }}
                                        >
                                            <Ionicons name={active ? 'checkbox' : 'square-outline'} size={14} color={active ? '#0284C7' : '#94A3B8'} />
                                            <Text style={{ fontSize: 13, color: active ? '#0369A1' : '#0F172A', fontWeight: active ? '800' : '600' }}>{col}</Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                        </View>

                        {/* Assignee */}
                        <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '800', marginBottom: 6 }}>ASSIGNEE</Text>
                        <View style={{ borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, overflow: 'hidden', marginBottom: 10 }}>
                            <ScrollView style={{ maxHeight: 160 }}>
                                <TouchableOpacity
                                    onPress={() => setAssignAssignee('')}
                                    style={{ paddingHorizontal: 12, paddingVertical: 10, backgroundColor: !assignAssignee ? '#F8FAFC' : '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' }}
                                >
                                    <Ionicons name={!assignAssignee ? 'radio-button-on' : 'radio-button-off'} size={14} color={!assignAssignee ? '#0284C7' : '#94A3B8'} />
                                    <Text style={{ fontSize: 13, color: '#0F172A', fontWeight: !assignAssignee ? '800' : '600' }}>Unassigned</Text>
                                </TouchableOpacity>
                                {membersLoading ? (
                                    <View style={{ padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                        <ActivityIndicator size="small" color="#0284C7" />
                                        <Text style={{ color: '#64748B', fontWeight: '700' }}>Loading members…</Text>
                                    </View>
                                ) : members.map((m) => {
                                    const active = assignAssignee === m.email;
                                    return (
                                        <TouchableOpacity
                                            key={m.email}
                                            onPress={() => setAssignAssignee(m.email)}
                                            style={{ paddingHorizontal: 12, paddingVertical: 10, backgroundColor: active ? '#E0F2FE' : '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' }}
                                        >
                                            <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={14} color={active ? '#0284C7' : '#94A3B8'} />
                                            <View style={{ flex: 1 }}>
                                                <Text style={{ fontSize: 13, color: active ? '#0369A1' : '#0F172A', fontWeight: active ? '800' : '700' }} numberOfLines={1}>{m.full_name || m.email}</Text>
                                                <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '600' }} numberOfLines={1}>{m.email} · {m.role}</Text>
                                            </View>
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                        </View>

                        {/* Due date + Note */}
                        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '800', marginBottom: 6 }}>ASSIGN DATE (YYYY-MM-DD)</Text>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, backgroundColor: '#FFFFFF', paddingHorizontal: 12, paddingVertical: 10 }}>
                                    <Ionicons name="calendar-outline" size={14} color="#94A3B8" />
                                    {Platform.OS === 'web' ? (
                                        <View style={{ flex: 1 }}>
                                            {React.createElement('input', {
                                                type: 'date',
                                                value: assignAssignDate || '',
                                                onChange: (e: any) => setAssignAssignDate(e?.target?.value || ''),
                                                style: { width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 13, color: '#0F172A' },
                                            })}
                                        </View>
                                    ) : (
                                        <TextInput value={assignAssignDate} onChangeText={setAssignAssignDate} placeholder="Pick date" placeholderTextColor="#94A3B8" style={{ flex: 1, fontSize: 13, color: '#0F172A' }} />
                                    )}
                                </View>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '800', marginBottom: 6 }}>DUE DATE (YYYY-MM-DD)</Text>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, backgroundColor: '#FFFFFF', paddingHorizontal: 12, paddingVertical: 10 }}>
                                    <TouchableOpacity
                                        onPress={() => {
                                            if (Platform.OS !== 'web') { setShowDuePicker(true); return; }
                                            try { webDateRef.current?.showPicker?.(); } catch { }
                                            try { webDateRef.current?.focus?.(); } catch { }
                                        }}
                                        style={{ padding: 2 }}
                                    >
                                        <Ionicons name="calendar" size={14} color="#94A3B8" />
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
                                                    color: '#0F172A',
                                                },
                                            })}
                                        </View>
                                    ) : (
                                        <TouchableOpacity style={{ flex: 1 }} onPress={() => setShowDuePicker(true)}>
                                            <Text style={{ fontSize: 13, color: assignDueDate ? '#0F172A' : '#94A3B8' }}>
                                                {assignDueDate || 'Pick date'}
                                            </Text>
                                        </TouchableOpacity>
                                    )}
                                </View>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '800', marginBottom: 6 }}>NOTE (OPTIONAL)</Text>
                                <View style={{ borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, backgroundColor: '#FFFFFF', paddingHorizontal: 12, paddingVertical: 10 }}>
                                    <TextInput
                                        value={assignNote}
                                        onChangeText={setAssignNote}
                                        placeholder="Add a short note…"
                                        placeholderTextColor="#94A3B8"
                                        style={{ fontSize: 13, color: '#0F172A' }}
                                    />
                                </View>
                            </View>
                        </View>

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

                        <View style={[styles.bulkModalFooter, isMobile && styles.bulkModalFooterMobile]}>
                            <TouchableOpacity
                                style={[styles.filterCloseBtn, !isMobile && styles.modalFooterBtnWeb, isMobile && styles.modalFooterBtnMobile]}
                                onPress={() => setAssignModal(false)}
                            >
                                <Text style={[styles.filterCloseText, isMobile && { textAlign: 'center' }]}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[
                                    styles.bulkApplyBtn,
                                    { backgroundColor: '#0284C7', borderColor: '#0369A1' },
                                    !isMobile && styles.modalFooterBtnWeb,
                                    isMobile && styles.bulkApplyBtnMobile,
                                    assignSaving && { opacity: 0.6 },
                                ]}
                                onPress={handleAssignSave}
                                disabled={assignSaving || assignStatusCols.size === 0 || ((assignAllAssets ? assetList.length : displayAssets.length) === 0)}
                            >
                                {assignSaving ? <ActivityIndicator size="small" color="#FFF" /> : <><Ionicons name="send" size={16} color="#FFF" /><Text style={styles.bulkApplyBtnText}>Assign</Text></>}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ── Asset list: mobile cards / web+tablet data grid ── */}
            {assigneeFilterHidesAll && (
                <View style={{ marginHorizontal: 12, marginTop: 8, padding: 12, backgroundColor: '#FFF7ED', borderRadius: 8, borderWidth: 1, borderColor: '#FDBA74', gap: 8 }}>
                    <Text style={{ fontSize: 12, color: '#7C2D12', fontWeight: '600' }}>
                        No assets assigned to this person with the current filters. Showing all {filteredAssets.length} matching assets.
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        <TouchableOpacity
                            onPress={() => setShowAssignedOnly(false)}
                            style={{ paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#FFFFFF', borderRadius: 6, borderWidth: 1, borderColor: '#FDBA74' }}
                        >
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#C2410C' }}>Show all assets</Text>
                        </TouchableOpacity>
                        {canViewAllAssignments && setAssigneeEmail && (
                            <TouchableOpacity
                                onPress={() => { setAssigneeEmail(null); setShowAssignedOnly(false); }}
                                style={{ paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#FFFFFF', borderRadius: 6, borderWidth: 1, borderColor: '#E2E8F0' }}
                            >
                                <Text style={{ fontSize: 12, fontWeight: '700', color: '#64748B' }}>Clear assignee</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                </View>
            )}

            {isMobile ? (
                <View style={lStyles.cardList}>
                    {displayAssets.length === 0 ? (
                        <View style={{ padding: 40, alignItems: 'center', gap: 12 }}>
                            <Ionicons name="document-text-outline" size={36} color="#94A3B8" />
                            <Text style={{ color: '#94A3B8', fontSize: 13, textAlign: 'center' }}>No assets match your filters</Text>
                            {(!!assigneeEmail || showAssignedOnly || isFiltered) && (
                                <TouchableOpacity
                                    onPress={() => {
                                        clearAllFilters();
                                        setShowAssignedOnly(false);
                                        if (canViewAllAssignments && setAssigneeEmail) setAssigneeEmail(null);
                                    }}
                                    style={{ paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#2563EB', borderRadius: 8 }}
                                >
                                    <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '700' }}>Reset filters</Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    ) : (
                        pagedAssets.map((a) => {
                            const { displayName, stageLabel, statusColor } = getAssetStageInfo(
                                a,
                                mapping,
                                SC,
                                statusColors,
                                getAssetStatusLabel,
                            );
                            const progressFilledCount = getProgressFilledCount(stageLabel, SC);
                            return (
                                <TouchableOpacity
                                    key={a.id}
                                    style={lStyles.assetCard}
                                    activeOpacity={0.85}
                                    onPress={() => handleSelectAsset(a.id)}
                                >
                                    <View style={lStyles.assetCardHeader}>
                                        <Text style={lStyles.assetCardTitle} numberOfLines={2}>
                                            {displayName}
                                        </Text>
                                        <Ionicons name="chevron-forward" size={20} color="#94A3B8" />
                                    </View>
                                    <View style={lStyles.assetCardStatusRow}>
                                        <AssetStatusRow
                                            SC={SC}
                                            statusColors={statusColors}
                                            stageLabel={stageLabel}
                                            statusColor={statusColor}
                                            progressFilledCount={progressFilledCount}
                                        />
                                    </View>
                                    {listDisplayCols.length > 0 && (
                                        <View style={lStyles.assetCardDetails}>
                                            {listDisplayCols.map((col) => {
                                                const raw = a.data?.[col];
                                                const value =
                                                    raw != null && String(raw).trim() !== ''
                                                        ? String(raw)
                                                        : '—';
                                                return (
                                                    <View key={col} style={lStyles.assetCardDetailItem}>
                                                        <Text style={lStyles.assetCardDetailLabel} numberOfLines={1}>
                                                            {col}
                                                        </Text>
                                                        <Text style={lStyles.assetCardDetailValue} numberOfLines={3}>
                                                            {value}
                                                        </Text>
                                                    </View>
                                                );
                                            })}
                                        </View>
                                    )}
                                </TouchableOpacity>
                            );
                        })
                    )}
                    {renderPagination()}
                </View>
            ) : (
            <View style={isNative ? { width: '100%' } : ({ flex: 1, overflow: 'scroll' } as any)}>
                {/* Sticky header row */}
                <View style={[lStyles.gridHeaderRow, stickyHdr, { minWidth: totalW, width: '100%' }]}>
                    <TouchableOpacity
                        style={[lStyles.gridHeaderCell, { width: nameW, ...stickyL, backgroundColor: '#F1F5F9' }]}
                        onPress={() => openFilterModal(mapping?.label_column || mapping?.unique_id_column || 'unique_id', 'Name')}
                    >
                        <Text style={lStyles.gridHeaderText}>NAME</Text>
                        <Ionicons name="filter" size={11} color={columnFilters[mapping?.label_column || ''] ? '#0696D7' : '#94A3B8'} />
                    </TouchableOpacity>
                    {listDisplayCols.map(col => (
                        <TouchableOpacity
                            key={col}
                            style={[lStyles.gridHeaderCell, { flex: 1, minWidth: midW }]}
                            onPress={() => openFilterModal(col, col)}
                        >
                            <Text style={[lStyles.gridHeaderText, !!columnFilters[col] && { color: '#0696D7' }]} numberOfLines={1}>{col.toUpperCase()}</Text>
                            <Ionicons name="filter" size={11} color={!!columnFilters[col] ? '#0696D7' : '#94A3B8'} />
                        </TouchableOpacity>
                    ))}
                    <View style={[lStyles.gridHeaderCell, { width: statusW, ...stickyR, backgroundColor: '#F1F5F9' }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <Text style={lStyles.gridHeaderText}>STATUS</Text>
                                {SC.length > 0 && <Text style={{ fontSize: 9, color: '#94A3B8', marginLeft: 3 }}>·{SC.length}</Text>}
                            </View>
                            <TouchableOpacity
                                onPress={() => setColPickerOpen(true)}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4, paddingVertical: 2 }}
                            >
                                <Ionicons name="options-outline" size={14} color="#94A3B8" />
                                <Ionicons
                                    name="filter"
                                    size={11}
                                    color={Object.values(columnFilters).some((v) => !!v) ? '#0696D7' : '#94A3B8'}
                                />
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>

                {/* Body rows */}
                {displayAssets.length === 0 ? (
                    <View style={{ padding: 40, alignItems: 'center', minWidth: totalW, width: '100%' }}>
                        <Ionicons name="document-text-outline" size={36} color="#94A3B8" />
                        <Text style={{ color: '#94A3B8', fontSize: 13, marginTop: 8 }}>No assets match</Text>
                    </View>
                ) : pagedAssets.map((a, rowIdx) => {
                    const { displayName, stageLabel, statusColor: sc } = getAssetStageInfo(
                        a,
                        mapping,
                        SC,
                        statusColors,
                        getAssetStatusLabel,
                    );
                    const progressFilledCount = getProgressFilledCount(stageLabel, SC);
                    const bg = rowIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
                    return (
                        <TouchableOpacity
                            key={a.id}
                            style={[lStyles.gridRow, { backgroundColor: bg, minWidth: totalW, width: '100%' }]}
                            onPress={() => handleSelectAsset(a.id)}
                        >
                            {/* Frozen left: NAME */}
                            <View style={{ width: nameW, paddingHorizontal: 12, justifyContent: 'center', height: 38, ...stickyL, backgroundColor: bg }}>
                                <Text style={lStyles.gridCellPrimary} numberOfLines={1}>{String(displayName)}</Text>
                            </View>
                            {/* Scrollable middle cols */}
                            {listDisplayCols.map(col => (
                                <View key={col} style={{ flex: 1, minWidth: midW, paddingHorizontal: 12, justifyContent: 'center', height: 38 }}>
                                    <Text style={lStyles.gridCellSecondary} numberOfLines={1}>
                                        {a.data?.[col] != null ? String(a.data[col]) : '—'}
                                    </Text>
                                </View>
                            ))}
                            {/* Frozen right: STATUS */}
                            <View style={{ width: statusW, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', flexWrap: 'nowrap', gap: 3, height: 38, ...stickyR, backgroundColor: bg }}>
                                {SC.map((col, i) => {
                                    const filled = i < progressFilledCount;
                                    const colColor = statusColors[col] || '#22C55E';
                                    return (
                                        <View
                                            key={col}
                                            style={{
                                                width: 7,
                                                height: 7,
                                                borderRadius: 4,
                                                backgroundColor: filled ? colColor : '#E2E8F0',
                                                borderWidth: filled ? 0 : 1,
                                                borderColor: '#CBD5E1',
                                                flexShrink: 0,
                                            }}
                                        />
                                    );
                                })}
                                <View style={[lStyles.statusPill, { backgroundColor: `${sc}15`, marginLeft: SC.length > 0 ? 3 : 0, flexShrink: 0 }]}>
                                    <View style={[lStyles.statusDot, { backgroundColor: sc }]} />
                                    <Text style={[lStyles.statusPillText, { color: sc }]}>
                                        {stageLabel}
                                    </Text>
                                </View>
                            </View>
                        </TouchableOpacity>
                    );
                })}

                {renderPagination()}
            </View>
            )}
        </View>
    );
}
