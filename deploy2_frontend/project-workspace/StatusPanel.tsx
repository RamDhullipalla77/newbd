// ─────────────────────────────────────────────
//  StatusPanel — right-side asset detail + status ops
// ─────────────────────────────────────────────
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, Modal, ActivityIndicator, TextInput, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Asset, AssetMessage, ColumnMapping, ProjectMemberDetail, StageTask } from '@/types/index';
import { styles } from './styles';
import { projectApi } from '@/services/api';
import DateTimePicker from '@react-native-community/datetimepicker';

export function StatusPanel({
    asset,
    mapping,
    onUpdateStatus,
    onClose,
    projectId,
    assetApi,
    canAssignTasks = false,
    myEmail = '',
    onDatesUpdated,
}: {
    asset: Asset;
    mapping: ColumnMapping | null;
    onUpdateStatus: (field: string, value: string) => void;
    onClose: () => void;
    projectId: string;
    assetApi: any;
    canAssignTasks?: boolean;
    myEmail?: string;
    onDatesUpdated?: (updated: Asset) => void;
}) {
    const statusColumns = mapping?.status_columns || [];
    const statusColors = mapping?.status_colors || {};
    const hierarchyColumns = mapping?.hierarchy_columns || [];
    const infoColumns = mapping?.info_columns || [];
    const labelCol = mapping?.label_column;
    const data = asset.data || {};

    const displayName = labelCol ? (data[labelCol] || asset.unique_id) : asset.unique_id;

    // ── Stage task display + admin edit ──
    const [stageTasks, setStageTasks] = useState<StageTask[]>([]);
    const [loadingTasks, setLoadingTasks] = useState(false);
    const [canAdminStageTasks, setCanAdminStageTasks] = useState(false);

    const [members, setMembers] = useState<ProjectMemberDetail[]>([]);
    const [membersLoading, setMembersLoading] = useState(false);

    const [assignModal, setAssignModal] = useState(false);
    const [assignCol, setAssignCol] = useState<string>('');
    const [assignTaskId, setAssignTaskId] = useState<string | null>(null);
    const [assignAssignee, setAssignAssignee] = useState<string>('');
    const [assignAssignDate, setAssignAssignDate] = useState<string>('');
    const [assignDueDate, setAssignDueDate] = useState<string>('');
    const [assignNote, setAssignNote] = useState<string>('');
    const [assignSaving, setAssignSaving] = useState(false);
    const [showDuePicker, setShowDuePicker] = useState(false);
    const [showAssignPicker, setShowAssignPicker] = useState(false);
    const webDateRef = useRef<any>(null);
    const webAssignDateRef = useRef<any>(null);

    // ── Dependency warning modal ──
    const [depWarnOpen, setDepWarnOpen] = useState(false);
    const [depWarnCol, setDepWarnCol] = useState<string>('');
    const [depWarnMissing, setDepWarnMissing] = useState<string[]>([]);
    const [depWarnValue, setDepWarnValue] = useState<string>('');

    // ── Inline completion edit (admin) ──
    const [editCompletionCol, setEditCompletionCol] = useState<string | null>(null);
    const [editCompletedBy, setEditCompletedBy] = useState<string>('');
    const [editCompletedAt, setEditCompletedAt] = useState<string>('');
    const [savingCompletion, setSavingCompletion] = useState(false);

    // ── Asset-level assign date & due date ──
    const [assignDateVal, setAssignDateVal] = useState<string>(
        asset.assign_date ? String(asset.assign_date).slice(0, 10) : ''
    );
    const [dueDateVal, setDueDateVal] = useState<string>(
        asset.due_date ? String(asset.due_date).slice(0, 10) : ''
    );
    const [savingDates, setSavingDates] = useState(false);

    // ── Asset chat / discussion ──
    const [panelTab, setPanelTab] = useState<'details' | 'progress' | 'chat'>('details');
    const [chatMessages, setChatMessages] = useState<AssetMessage[]>([]);
    const [chatLoading, setChatLoading] = useState(false);
    const [chatText, setChatText] = useState('');
    const [chatSending, setChatSending] = useState(false);
    const chatScrollRef = useRef<any>(null);

    const loadMessages = async () => {
        setChatLoading(true);
        try {
            const res = await assetApi.listAssetMessages(projectId, asset.id);
            setChatMessages(res.data || []);
        } catch {
            setChatMessages([]);
        } finally {
            setChatLoading(false);
        }
    };

    const openChat = async () => {
        setPanelTab('chat');
        await loadMessages();
    };

    const sendMessage = async () => {
        const text = chatText.trim();
        if (!text) return;
        setChatSending(true);
        try {
            await assetApi.postAssetMessage(projectId, asset.id, text);
            setChatText('');
            await loadMessages();
            setTimeout(() => chatScrollRef.current?.scrollToEnd({ animated: true }), 100);
        } finally {
            setChatSending(false);
        }
    };

    const deleteMessage = async (msgId: string) => {
        try {
            await assetApi.deleteAssetMessage(projectId, asset.id, msgId);
            setChatMessages(prev => prev.filter(m => m.id !== msgId));
        } catch {}
    };

    const saveDates = async () => {
        setSavingDates(true);
        try {
            const res = await assetApi.updateAssetDates(projectId, asset.id, {
                assign_date: assignDateVal || null,
                due_date: dueDateVal || null,
            });
            onDatesUpdated?.(res.data);
        } finally {
            setSavingDates(false);
        }
    };

    const loadMembers = async () => {
        if (!canAssignTasks || members.length > 0) return;
        setMembersLoading(true);
        try {
            const res = await projectApi.members(projectId);
            setMembers(res.data || []);
        } catch {
            setMembers([]);
        } finally {
            setMembersLoading(false);
        }
    };

    const loadTasks = async () => {
        setLoadingTasks(true);
        try {
            const res = await assetApi.listStageTasks(projectId);
            setStageTasks(res.data || []);
            setCanAdminStageTasks(true);
        } catch (e: any) {
            // If user is not admin, fall back to "my tasks" endpoint.
            const status = e?.response?.status;
            if (status === 403) {
                try {
                    const res2 = await assetApi.listMyStageTasks(projectId);
                    setStageTasks(res2.data || []);
                    setCanAdminStageTasks(false);
                } catch {
                    setStageTasks([]);
                    setCanAdminStageTasks(false);
                }
            } else {
                setStageTasks([]);
            }
        } finally {
            setLoadingTasks(false);
        }
    };

    // Reload stage tasks when the asset changes OR when any status column value changes.
    // The second case covers bulk updates applied from the parent (asset prop gets new data).
    const statusSig = statusColumns.map(col => String(data?.[col] ?? '')).join('\0');
    useEffect(() => {
        loadTasks();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId, asset.id, statusSig]);

    // Reset + reload chat whenever the selected asset changes
    useEffect(() => {
        setChatMessages([]);
        if (panelTab === 'chat') {
            loadMessages();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [asset.id]);

    // Completion data fetched from Stage Overview (same source as Stage Calendar).
    // Used as fallback when a Done stage has no completed_by_email in any local StageTask.
    const [calendarCompletion, setCalendarCompletion] = useState<Record<string, { completedBy: string; completedAt: string }>>({});
    const [completionLoadingCols, setCompletionLoadingCols] = useState<Set<string>>(new Set());

    useEffect(() => {
        setCalendarCompletion({});
        setCompletionLoadingCols(new Set());
    }, [projectId, asset.id]);

    useEffect(() => {
        if (panelTab !== 'progress') return;
        const doneCols = statusColumns.filter(col => {
            const v = data?.[col];
            return v != null && String(v).trim() !== '';
        });
        if (doneCols.length === 0) return;

        // Only query columns that have no completion data in the local task list.
        const missingCols = doneCols.filter(col => {
            const candidates = stageTasks.filter(
                t => t.status_column === col && Array.isArray(t.asset_ids) && t.asset_ids.includes(asset.id),
            );
            return !candidates.some(t => !!(t.completed_by_email && t.completed_at));
        });
        if (missingCols.length === 0) return;

        setCompletionLoadingCols(prev => {
            const next = new Set(prev);
            for (const col of missingCols) next.add(col);
            return next;
        });

        let active = true;
        (async () => {
            const result: Record<string, { completedBy: string; completedAt: string }> = {};
            await Promise.allSettled(
                missingCols.map(async (col) => {
                    try {
                        const res = await assetApi.stageOverviewDetail(projectId, col, {
                            filter: 'finished',
                            search: asset.unique_id,
                        });
                        const items: any[] = res?.data?.items || [];
                        const row = items.find(
                            (r: any) => r.asset_id === asset.id || r.unique_id === asset.unique_id,
                        );
                        if (row?.finished_by_email) {
                            result[col] = {
                                completedBy: row.finished_by_email,
                                completedAt: row.finished_at || '',
                            };
                        }
                    } catch {}
                }),
            );
            if (active) {
                setCalendarCompletion(prev => ({ ...prev, ...result }));
                setCompletionLoadingCols(prev => {
                    const next = new Set(prev);
                    for (const col of missingCols) next.delete(col);
                    return next;
                });
            }
        })();
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [panelTab, projectId, asset.id, asset.unique_id, stageTasks, statusSig]);

    const taskForCol = useMemo(() => {
        const map = new Map<string, StageTask>();
        for (const t of stageTasks) {
            if (t.status_column && Array.isArray(t.asset_ids) && t.asset_ids.includes(asset.id)) {
                const existing = map.get(t.status_column);
                if (!existing) {
                    map.set(t.status_column, t);
                } else {
                    // Prefer the task that has explicit completion metadata
                    const tHasCompletion = !!(t.completed_by_email && t.completed_at);
                    const existingHasCompletion = !!(existing.completed_by_email && existing.completed_at);
                    if (tHasCompletion && !existingHasCompletion) {
                        map.set(t.status_column, t);
                    }
                }
            }
        }
        return map;
    }, [stageTasks, asset.id]);

    const openAssign = async (col: string) => {
        if (!canAssignTasks) return;
        const existing = taskForCol.get(col);
        setAssignCol(col);
        setAssignTaskId(existing?.id || null);
        setAssignAssignee((existing?.assigned_to_email as any) || '');
        setAssignAssignDate(existing?.assign_date ? String(existing.assign_date).slice(0, 10) : '');
        setAssignDueDate(existing?.due_date ? String(existing.due_date).slice(0, 10) : '');
        setAssignNote((existing?.note as any) || '');
        setAssignModal(true);
        if (!members.length) await loadMembers();
    };

    const saveAssign = async () => {
        if (!assignCol) return;
        setAssignSaving(true);
        try {
            const payload: any = {
                assigned_to_email: assignAssignee || '',
                assign_date: assignAssignDate ? new Date(assignAssignDate).toISOString() : undefined,
                due_date: assignDueDate ? new Date(assignDueDate).toISOString() : undefined,
                note: assignNote?.trim() ? assignNote.trim() : '',
            };
            if (assignTaskId) {
                await assetApi.updateStageTask(projectId, assignTaskId, payload);
            } else {
                await assetApi.createStageTask(projectId, {
                    status_column: assignCol,
                    asset_ids: [asset.id],
                    assigned_to_email: assignAssignee || undefined,
                    assign_date: assignAssignDate ? new Date(assignAssignDate).toISOString() : undefined,
                    due_date: assignDueDate ? new Date(assignDueDate).toISOString() : undefined,
                    note: assignNote?.trim() ? assignNote.trim() : undefined,
                });
            }
            setAssignModal(false);
            await loadTasks();
        } finally {
            setAssignSaving(false);
        }
    };

    const isFilled = (v: any) => v != null && String(v).trim() !== '';

    const getMissingDependencies = (col: string) => {
        const idx = statusColumns.indexOf(col);
        if (idx <= 0) return [];
        const missing: string[] = [];
        for (const c of statusColumns.slice(0, idx)) {
            if (!isFilled(data?.[c])) missing.push(c);
        }
        return missing;
    };

    // Upsert the StageTask completion fields after a stage is marked done
    // NOTE: upsertCompletion was removed.
    // The backend update_asset_status endpoint atomically creates/updates a StageTask
    // with completed_by_email = current_user.email inside the same DB transaction as
    // the status change. Running a second completion call from the frontend was causing
    // duplicate StageTasks (race condition: stale taskForCol + parallel PATCH).
    // loadTasks() is triggered automatically via the statusSig useEffect when the
    // parent receives the PATCH response and updates the selectedAsset prop.

    const handleMarkDone = (col: string) => {
        const today = new Date().toISOString().slice(0, 10);
        const missing = getMissingDependencies(col);
        if (missing.length > 0) {
            setDepWarnCol(col);
            setDepWarnMissing(missing);
            setDepWarnValue(today);
            setDepWarnOpen(true);
            return;
        }
        // Backend handles StageTask creation atomically — no extra API call needed.
        onUpdateStatus(col, today);
    };

    // Index of the last completed stage — only that stage's Due button is enabled
    const lastCompletedIdx = statusColumns.reduce((last, col, i) => {
        const v = data[col];
        return (v != null && String(v).trim() !== '') ? i : last;
    }, -1);

    return (
        <View style={[styles.statusPanel, { padding: 0 }]}>
            {/* ── Title row ── */}
            <View style={[styles.statusHeader, { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 0, borderBottomWidth: 0 }]}>
                <Text style={styles.statusAssetName}>{String(displayName)}</Text>
                <TouchableOpacity onPress={onClose} style={{ padding: 4 }}>
                    <Ionicons name="close" size={20} color="#94A3B8" />
                </TouchableOpacity>
            </View>

            {/* ── Details / Chat tab bar (like ACC) ── */}
            <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#E2E8F0', paddingHorizontal: 16, marginTop: 6 }}>
                {(['details', 'progress', 'chat'] as const).map((tab) => {
                    const active = panelTab === tab;
                    const label = tab === 'details' ? 'Details' : tab === 'progress' ? 'Progress' : `Chat${chatMessages.length > 0 ? ` (${chatMessages.length})` : ''}`;
                    return (
                        <TouchableOpacity
                            key={tab}
                            onPress={() => { if (tab === 'chat') openChat(); else { setPanelTab(tab); if (tab === 'progress') loadMembers(); } }}
                            style={{
                                paddingVertical: 10,
                                paddingHorizontal: 4,
                                marginRight: 20,
                                borderBottomWidth: 2,
                                borderBottomColor: active ? '#0696D7' : 'transparent',
                            }}
                        >
                            <Text style={{ fontSize: 13, fontWeight: '700', color: active ? '#0696D7' : '#64748B' }}>{label}</Text>
                        </TouchableOpacity>
                    );
                })}
            </View>

            {/* ── DETAILS TAB ── */}
            {panelTab === 'details' && (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
                <View style={[styles.statusInfo, { paddingTop: 12 }]}>
                    <View style={styles.statusRow}>
                        <Text style={styles.statusLabel}> Unique ID </Text>
                        <Text style={styles.statusValue}> {asset.unique_id} </Text>
                    </View>
                    {hierarchyColumns.map(col => (
                        <View key={col} style={styles.statusRow}>
                            <Text style={styles.statusLabel}> {col} </Text>
                            <Text style={styles.statusValue}> {data[col] != null ? String(data[col]) : '—'} </Text>
                        </View>
                    ))}
                    {infoColumns.slice(0, 10).map(col => (
                        <View key={col} style={styles.statusRow}>
                            <Text style={styles.statusLabel}> {col} </Text>
                            <Text style={styles.statusValue}> {data[col] != null ? String(data[col]) : '—'} </Text>
                        </View>
                    ))}
                </View>

                {(asset.coord_x != null || asset.coord_y != null) && (
                    <View style={styles.coordBox}>
                        <Text style={styles.coordTitle}> Coordinates </Text>
                        <Text style={styles.coordText}> X: {asset.coord_x ?? '—'} </Text>
                        <Text style={styles.coordText}> Y: {asset.coord_y ?? '—'} </Text>
                        {asset.coord_z != null && <Text style={styles.coordText}> Z: {asset.coord_z ?? '—'} </Text>}
                    </View>
                )}

                <View style={styles.exportHint}>
                    <Ionicons name="download-outline" size={16} color="#818CF8" />
                    <Text style={styles.exportHintText}> Use Export button to download updated Excel </Text>
                </View>
            </ScrollView>
            )}

            {/* ── Dependency warning ── */}
            <Modal visible={depWarnOpen} transparent animationType="fade" onRequestClose={() => setDepWarnOpen(false)}>
                <View style={styles.filterModalOverlay}>
                    <View style={[styles.filterModalContent, { maxWidth: 560 }]}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="alert-circle-outline" size={16} color="#D97706" />
                            <Text style={styles.filterModalTitle}>Stage dependency</Text>
                        </View>
                        <Text style={{ fontSize: 13, color: '#666666', marginBottom: 10, lineHeight: 20 }}>
                            You are marking <Text style={{ fontWeight: '800', color: '#0F172A' }}>{depWarnCol}</Text> as done, but these earlier stages are empty:
                        </Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                            {depWarnMissing.map((m) => (
                                <View key={m} style={{ backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
                                    <Text style={{ fontSize: 12, fontWeight: '800', color: '#92400E' }}>{m}</Text>
                                </View>
                            ))}
                        </View>
                        <Text style={{ fontSize: 13, color: '#666666', marginBottom: 14, lineHeight: 20 }}>
                            If you continue, the system will automatically mark those earlier stages as done using the same date.
                        </Text>
                        <View style={styles.bulkModalFooter}>
                            <TouchableOpacity style={styles.filterCloseBtn} onPress={() => setDepWarnOpen(false)}>
                                <Text style={styles.filterCloseText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.bulkApplyBtn, { backgroundColor: '#D97706', borderColor: '#B45309' }]}
                                onPress={async () => {
                                    const col = depWarnCol;
                                    const v = depWarnValue;
                                    setDepWarnOpen(false);
                                    setDepWarnCol('');
                                    setDepWarnMissing([]);
                                    setDepWarnValue('');
                                    // Backend handles StageTask creation atomically.
                                    onUpdateStatus(col, v);
                                }}
                                disabled={!depWarnCol}
                            >
                                <Ionicons name="checkmark-circle" size={16} color="#FFF" />
                                <Text style={styles.bulkApplyBtnText}>Continue</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ── Assign/Edit Stage Task (single asset) — admin-only UI ── */}
            <Modal visible={canAssignTasks && assignModal} transparent animationType="fade" onRequestClose={() => setAssignModal(false)}>
                <View style={styles.filterModalOverlay}>
                    <View style={[styles.filterModalContent, { maxWidth: 560 }]}>
                        <View style={styles.filterModalHeader}>
                            <Ionicons name="calendar-outline" size={15} color="#38BDF8" />
                            <Text style={styles.filterModalTitle}>Assign — {assignCol}</Text>
                        </View>
                        <Text style={styles.bulkModalHint}>Owner and due date for this asset’s stage.</Text>

                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '800', marginBottom: 6 }}>ASSIGNEE</Text>
                        <View style={{ borderWidth: 1, borderColor: '#1E293B', borderRadius: 12, overflow: 'hidden', marginBottom: 10, backgroundColor: '#0B1220' }}>
                            <ScrollView style={{ maxHeight: 180 }}>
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

                        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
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
                                                style: { width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 13, color: '#E5E7EB' },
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
                        </View>
                        <View style={{ flexDirection: 'row', gap: 10 }}>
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
                                onPress={saveAssign}
                                disabled={assignSaving || !assignCol}
                            >
                                {assignSaving ? <ActivityIndicator size="small" color="#FFF" /> : <><Ionicons name="send" size={16} color="#FFF" /><Text style={styles.bulkApplyBtnText}>Save</Text></>}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ── PROGRESS TAB ── */}
            {panelTab === 'progress' && (
                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
                    {/* Show a loading row only on the very first fetch (no cached data yet) */}
                    {loadingTasks && stageTasks.length === 0 && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 16 }}>
                            <ActivityIndicator size="small" color="#94A3B8" />
                            <Text style={{ fontSize: 12, color: '#94A3B8', fontWeight: '600' }}>Loading stage tasks…</Text>
                        </View>
                    )}
                    {statusColumns.length === 0 ? (
                        <View style={{ padding: 40, alignItems: 'center', gap: 10 }}>
                            <Ionicons name="git-branch-outline" size={36} color="#CBD5E1" />
                            <Text style={{ color: '#94A3B8', fontWeight: '700', fontSize: 14 }}>No stages configured</Text>
                        </View>
                    ) : statusColumns.map((col, idx) => {
                        const val = data[col];
                        const isDone = val != null && String(val).trim() !== '';
                        // Due button is only enabled for the last completed stage (reverse cascade rule)
                        const isDueEnabled = isDone && idx === lastCompletedIdx;
                        const colColor = statusColors[col];
                        const dotColor = isDone ? (colColor || '#22C55E') : '#CBD5E1';
                        const isLast = idx === statusColumns.length - 1;
                        const t = taskForCol.get(col);
                        const calFallback = calendarCompletion[col];
                        const completedBy = t?.completed_by_email || calFallback?.completedBy || null;
                        const completedAtRaw = t?.completed_at || calFallback?.completedAt || null;
                        const completedAt = completedAtRaw ? new Date(completedAtRaw as any) : null;
                        const isCompletionLoading = isDone && !completedBy && completionLoadingCols.has(col);
                        const completedDisplay = completedAt
                            ? completedAt.toLocaleString(undefined, {
                                year: 'numeric',
                                month: 'short',
                                day: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                            })
                            : null;
                        const isEditingThis = editCompletionCol === col;

                        const openEditCompletion = () => {
                            setEditCompletionCol(col);
                            setEditCompletedBy(completedBy || myEmail || '');
                            setEditCompletedAt(
                                completedAt
                                    ? completedAt.toISOString().slice(0, 10)
                                    : new Date().toISOString().slice(0, 10),
                            );
                        };

                        const saveCompletion = async () => {
                            setSavingCompletion(true);
                            try {
                                const completedAtIso = editCompletedAt
                                    ? new Date(editCompletedAt).toISOString()
                                    : null;
                                // Update or create stage task with completed_by / completed_at.
                                if (t) {
                                    await assetApi.updateStageTask(projectId, t.id, {
                                        completed_by_email: editCompletedBy || null,
                                        completed_at: completedAtIso,
                                    });
                                } else if (editCompletedBy) {
                                    await assetApi.createStageTask(projectId, {
                                        status_column: col,
                                        asset_ids: [asset.id],
                                        completed_by_email: editCompletedBy,
                                        completed_at: completedAtIso,
                                    });
                                }
                                setEditCompletionCol(null);
                                await loadTasks();
                            } finally {
                                setSavingCompletion(false);
                            }
                        };

                        return (
                            <View key={col} style={{ borderBottomWidth: isLast ? 0 : 1, borderBottomColor: '#F1F5F9' }}>
                                {/* Stage header row */}
                                <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}>
                                    {/* Timeline dot */}
                                    <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: dotColor, borderWidth: isDone ? 0 : 1.5, borderColor: '#CBD5E1', flexShrink: 0 }} />
                                    {/* Stage name */}
                                    <Text style={{ flex: 1, fontSize: 13, fontWeight: '700', color: isDone ? '#1E293B' : '#64748B' }} numberOfLines={1}>{col}</Text>
                                    {/* Action buttons */}
                                    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                                        {canAssignTasks && canAdminStageTasks && (
                                            <TouchableOpacity
                                                style={{ padding: 6, borderRadius: 6, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' }}
                                                onPress={() => openAssign(col)}
                                            >
                                                <Ionicons name="person-add-outline" size={13} color="#0696D7" />
                                            </TouchableOpacity>
                                        )}
                                        {/* ✓ Done toggle — matches bulk modal style */}
                                        <TouchableOpacity
                                            style={[
                                                { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 3, borderWidth: 1, alignItems: 'center' },
                                                isDone
                                                    ? { borderColor: '#0696D7', backgroundColor: '#E8F4FB' }
                                                    : { borderColor: '#D4D4D4', backgroundColor: '#FAFAFA' },
                                            ]}
                                            onPress={() => { if (!isDone) handleMarkDone(col); }}
                                        >
                                            <Text style={{ fontSize: 12, fontWeight: isDone ? '700' : '600', color: isDone ? '#0570AB' : '#666666' }}>
                                                ✓ Done
                                            </Text>
                                        </TouchableOpacity>
                                        {/* Due (clear) toggle — only the last completed stage can be undone */}
                                        <TouchableOpacity
                                            style={[
                                                { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 3, borderWidth: 1, alignItems: 'center' },
                                                !isDone
                                                    ? { borderColor: '#0696D7', backgroundColor: '#E8F4FB' }
                                                    : isDueEnabled
                                                        ? { borderColor: '#D4D4D4', backgroundColor: '#FAFAFA' }
                                                        : { borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', opacity: 0.35 },
                                            ]}
                                            onPress={() => {
                                                if (isDueEnabled) {
                                                    // Backend update_asset_status clears completed_by_email/at atomically.
                                                    onUpdateStatus(col, '');
                                                }
                                            }}
                                            disabled={isDone && !isDueEnabled}
                                        >
                                            <Text style={{ fontSize: 12, fontWeight: !isDone ? '700' : isDueEnabled ? '600' : '400', color: !isDone ? '#0570AB' : isDueEnabled ? '#666666' : '#CBD5E1' }}>
                                                Due
                                            </Text>
                                        </TouchableOpacity>
                                    </View>
                                </View>

                                {/* Detail rows — always visible */}
                                <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 4 }}>
                                    {/* Assigned to */}
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                        <Ionicons name="person-outline" size={11} color="#94A3B8" />
                                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '600', width: 72 }}>Assigned</Text>
                                        <Text style={{ fontSize: 11, color: t?.assigned_to_email ? '#334155' : '#CBD5E1', fontWeight: t?.assigned_to_email ? '700' : '400', flex: 1 }} numberOfLines={1}>
                                            {t?.assigned_to_email ? `@${t.assigned_to_email}` : '—'}
                                        </Text>
                                    </View>
                                    {/* Due date */}
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                        <Ionicons name="calendar-outline" size={11} color="#94A3B8" />
                                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '600', width: 72 }}>Due</Text>
                                        <Text style={{ fontSize: 11, color: t?.due_date ? '#334155' : '#CBD5E1', fontWeight: t?.due_date ? '700' : '400' }}>
                                            {t?.due_date ? String(t.due_date).slice(0, 10) : '—'}
                                        </Text>
                                    </View>
                                    {/* Completed by — only show when stage is actually done */}
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                        <Ionicons name="checkmark-circle-outline" size={11} color={isDone && completedBy ? '#16A34A' : '#94A3B8'} />
                                        <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '600', width: 72 }}>Completed</Text>
                                        {isCompletionLoading ? (
                                            <ActivityIndicator size="small" color="#94A3B8" style={{ transform: [{ scale: 0.7 }] }} />
                                        ) : (
                                            <Text style={{ fontSize: 11, color: isDone && completedBy ? '#15803D' : '#CBD5E1', fontWeight: isDone && completedBy ? '700' : '400', flex: 1 }} numberOfLines={1}>
                                                {isDone && completedBy ? `@${completedBy}` : '—'}
                                            </Text>
                                        )}
                                    </View>
                                    {/* Completed on */}
                                    {isDone && (
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                            <Ionicons name="time-outline" size={11} color="#94A3B8" />
                                            <Text style={{ fontSize: 11, color: '#94A3B8', fontWeight: '600', width: 72 }}>On</Text>
                                            {isCompletionLoading ? (
                                                <ActivityIndicator size="small" color="#94A3B8" style={{ transform: [{ scale: 0.7 }] }} />
                                            ) : (
                                                <Text style={{ fontSize: 11, color: completedDisplay ? '#334155' : '#CBD5E1', fontWeight: '700' }}>
                                                    {completedDisplay || '—'}
                                                </Text>
                                            )}
                                            {canAssignTasks && canAdminStageTasks && !isEditingThis && (
                                                <TouchableOpacity onPress={openEditCompletion} style={{ marginLeft: 6 }}>
                                                    <Ionicons name="pencil-outline" size={11} color="#0696D7" />
                                                </TouchableOpacity>
                                            )}
                                        </View>
                                    )}

                                    {/* Admin inline edit form */}
                                    {isEditingThis && (
                                        <View style={{ marginTop: 8, backgroundColor: '#F0F9FF', borderRadius: 8, padding: 10, borderWidth: 1, borderColor: '#BAE6FD', gap: 8 }}>
                                            <Text style={{ fontSize: 11, color: '#0369A1', fontWeight: '800' }}>EDIT COMPLETION</Text>
                                            <View style={{ gap: 6 }}>
                                                <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700' }}>COMPLETED BY</Text>
                                                <View style={{ borderWidth: 1, borderColor: '#BAE6FD', borderRadius: 6, overflow: 'hidden', backgroundColor: '#FFFFFF' }}>
                                                    <ScrollView style={{ maxHeight: 120 }}>
                                                        {[{ email: '', label: '— None —' }, ...members.map(m => ({ email: m.email, label: `${m.full_name || m.email} (${m.email})` }))].map((opt) => {
                                                            const active = editCompletedBy === opt.email;
                                                            return (
                                                                <TouchableOpacity
                                                                    key={opt.email}
                                                                    onPress={() => setEditCompletedBy(opt.email)}
                                                                    style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: active ? '#E0F2FE' : 'transparent', borderBottomWidth: 1, borderBottomColor: '#F1F5F9' }}
                                                                >
                                                                    <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={12} color={active ? '#0284C7' : '#94A3B8'} />
                                                                    <Text style={{ fontSize: 12, color: active ? '#0369A1' : '#374151', fontWeight: active ? '800' : '600' }} numberOfLines={1}>{opt.label}</Text>
                                                                </TouchableOpacity>
                                                            );
                                                        })}
                                                    </ScrollView>
                                                </View>
                                                <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '700' }}>COMPLETED DATE</Text>
                                                {Platform.OS === 'web' ? (
                                                    <View style={{ borderWidth: 1, borderColor: '#BAE6FD', borderRadius: 6, backgroundColor: '#FFFFFF', paddingHorizontal: 10, paddingVertical: 8 }}>
                                                        {React.createElement('input', {
                                                            type: 'date',
                                                            value: editCompletedAt || '',
                                                            onChange: (e: any) => setEditCompletedAt(e?.target?.value || ''),
                                                            style: { width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 12, color: '#0F172A' },
                                                        })}
                                                    </View>
                                                ) : (
                                                    <TextInput
                                                        value={editCompletedAt}
                                                        onChangeText={setEditCompletedAt}
                                                        placeholder="YYYY-MM-DD"
                                                        style={{ borderWidth: 1, borderColor: '#BAE6FD', borderRadius: 6, backgroundColor: '#FFFFFF', paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, color: '#0F172A' }}
                                                    />
                                                )}
                                            </View>
                                            <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
                                                <TouchableOpacity onPress={() => setEditCompletionCol(null)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
                                                    <Text style={{ fontSize: 12, color: '#64748B', fontWeight: '700' }}>Cancel</Text>
                                                </TouchableOpacity>
                                                <TouchableOpacity onPress={saveCompletion} disabled={savingCompletion} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, backgroundColor: '#0284C7', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                                    {savingCompletion ? <ActivityIndicator size="small" color="#FFF" /> : <Ionicons name="checkmark" size={12} color="#FFF" />}
                                                    <Text style={{ fontSize: 12, color: '#FFFFFF', fontWeight: '700' }}>Save</Text>
                                                </TouchableOpacity>
                                            </View>
                                        </View>
                                    )}
                                </View>
                            </View>
                        );
                    })}
                </ScrollView>
            )}

            {/* ── CHAT TAB ── */}
            {panelTab === 'chat' && (
                <View style={{ flex: 1, flexDirection: 'column' }}>
                    <ScrollView
                        ref={chatScrollRef}
                        style={{ flex: 1, paddingHorizontal: 14, paddingTop: 12 }}
                        contentContainerStyle={{ paddingBottom: 12 }}
                        showsVerticalScrollIndicator={false}
                    >
                        {chatLoading ? (
                            <View style={{ padding: 40, alignItems: 'center' }}>
                                <ActivityIndicator size="small" color="#0696D7" />
                            </View>
                        ) : chatMessages.length === 0 ? (
                            <View style={{ padding: 40, alignItems: 'center', gap: 10 }}>
                                <Ionicons name="chatbubbles-outline" size={36} color="#CBD5E1" />
                                <Text style={{ color: '#94A3B8', fontWeight: '700', fontSize: 14 }}>No messages yet</Text>
                                <Text style={{ color: '#CBD5E1', fontSize: 12 }}>Start the discussion about this asset</Text>
                            </View>
                        ) : (
                            chatMessages.map((msg) => {
                                const initials = (msg.user_email || '?').slice(0, 2).toUpperCase();
                                const isOwn = msg.is_own;
                                const ts = msg.created_at
                                    ? new Date(msg.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                                    : '';
                                return (
                                    <View key={msg.id} style={{ flexDirection: isOwn ? 'row-reverse' : 'row', alignItems: 'flex-start', marginBottom: 16, gap: 10 }}>
                                        <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: isOwn ? '#0696D7' : '#E2E8F0', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                            <Text style={{ fontSize: 11, fontWeight: '900', color: isOwn ? '#FFFFFF' : '#64748B' }}>{initials}</Text>
                                        </View>
                                        <View style={{ flex: 1, alignItems: isOwn ? 'flex-end' : 'flex-start' }}>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                                                {!isOwn && <Text style={{ fontSize: 11, fontWeight: '800', color: '#374151' }} numberOfLines={1}>{msg.user_email || 'Unknown'}</Text>}
                                                <Text style={{ fontSize: 10, color: '#94A3B8' }}>{ts}</Text>
                                                {isOwn && (
                                                    <TouchableOpacity onPress={() => deleteMessage(msg.id)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                                                        <Ionicons name="trash-outline" size={12} color="#CBD5E1" />
                                                    </TouchableOpacity>
                                                )}
                                            </View>
                                            <View style={{ backgroundColor: isOwn ? '#EFF6FF' : '#F8FAFC', borderWidth: 1, borderColor: isOwn ? '#BFDBFE' : '#E2E8F0', borderRadius: 12, borderTopRightRadius: isOwn ? 2 : 12, borderTopLeftRadius: isOwn ? 12 : 2, paddingHorizontal: 13, paddingVertical: 9, maxWidth: '85%' }}>
                                                <Text style={{ fontSize: 13, color: '#1E293B', lineHeight: 20 }}>{msg.content}</Text>
                                            </View>
                                        </View>
                                    </View>
                                );
                            })
                        )}
                    </ScrollView>
                    {/* Compose bar */}
                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#E2E8F0', gap: 10 }}>
                        <TextInput
                            value={chatText}
                            onChangeText={setChatText}
                            placeholder="Write a message…"
                            multiline
                            style={{ flex: 1, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14, color: '#1E293B', backgroundColor: '#F8FAFC', maxHeight: 100, minHeight: 42 }}
                        />
                        <TouchableOpacity
                            onPress={sendMessage}
                            disabled={chatSending || !chatText.trim()}
                            style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: chatText.trim() ? '#0696D7' : '#E2E8F0', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                        >
                            {chatSending
                                ? <ActivityIndicator size="small" color="#FFFFFF" />
                                : <Ionicons name="send" size={16} color={chatText.trim() ? '#FFFFFF' : '#94A3B8'} />}
                        </TouchableOpacity>
                    </View>
                </View>
            )}
        </View>
    );
}
