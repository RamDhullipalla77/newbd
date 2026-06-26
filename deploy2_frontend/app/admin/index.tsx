/**
 * Admin Panel — User management & project membership (global admin only).
 * Light ACC-style UI.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Modal,
    Platform,
    ScrollView,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { adminApi, assetApi } from '../../services/api';
import type { StageOverviewAssetRow, StageOverviewCard, StageOverviewDetailResponse, StageColumnBreakdown, User, ProjectMemberDetail } from '../../types/index';
import { styles } from '@/components/admin/styles';
import { UserRow } from '@/components/admin/UserRow';
import { MemberRow } from '@/components/admin/MemberRow';
import { usePlatformLayout } from '@/hooks/usePlatformLayout';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function confirm(msg: string): Promise<boolean> {
    if (Platform.OS === 'web') return Promise.resolve(window.confirm(msg));
    return new Promise((res) =>
        Alert.alert('Confirm', msg, [
            { text: 'Cancel', style: 'cancel', onPress: () => res(false) },
            { text: 'OK', style: 'destructive', onPress: () => res(true) },
        ])
    );
}

function alert(msg: string) {
    if (Platform.OS === 'web') window.alert(msg);
    else Alert.alert('Notice', msg);
}
// ─────────────────────────────────────────────────────────────────────────────
// Main Screen
// ─────────────────────────────────────────────────────────────────────────────

type Tab = 'users' | 'projects' | 'stageCalendar';

export default function AdminPanel() {
    const router = useRouter();
    const { isMobile, width: screenWidth } = usePlatformLayout();

    // ── Tab
    const [tab, setTab] = useState<Tab>('users');

    // ── Global state
    const [currentUser, setCurrentUser] = useState<User | null>(null);
    const [loadingMe, setLoadingMe] = useState(true);

    // ── Users tab state
    const [users, setUsers] = useState<User[]>([]);
    const [loadingUsers, setLoadingUsers] = useState(false);
    const [inviteModal, setInviteModal] = useState(false);
    const [inviteEmail, setInviteEmail] = useState('');
    const [inviteName, setInviteName] = useState('');
    const [inviteAdmin, setInviteAdmin] = useState(false);
    const [inviting, setInviting] = useState(false);
    const [importModal, setImportModal] = useState(false);
    const [importUploading, setImportUploading] = useState(false);
    const [importPreview, setImportPreview] = useState<{
        file_id: string;
        row_count: number;
        invalid_count: number;
        sample_rows: { email: string; full_name?: string | null; valid: boolean; error?: string | null }[];
    } | null>(null);
    const [importConfirming, setImportConfirming] = useState(false);

    // ── Projects tab state
    const [projects, setProjects] = useState<{ id: string; name: string; description?: string }[]>([]);
    const [loadingProjects, setLoadingProjects] = useState(false);
    const [selectedProject, setSelectedProject] = useState<string | null>(null);
    const [members, setMembers] = useState<ProjectMemberDetail[]>([]);
    const [loadingMembers, setLoadingMembers] = useState(false);
    const [addMemberModal, setAddMemberModal] = useState(false);
    const [addMemberEmail, setAddMemberEmail] = useState('');
    const [addMemberRole, setAddMemberRole] = useState<'admin' | 'member'>('member');
    const [addingMember, setAddingMember] = useState(false);

    // ── Stage overview state
    const [calendarProjectId, setCalendarProjectId] = useState<string | null>(null);
    const [stageCards, setStageCards] = useState<StageOverviewCard[]>([]);
    const [stageBreakdown, setStageBreakdown] = useState<StageColumnBreakdown[]>([]);
    const [loadingCalendar, setLoadingCalendar] = useState(false);
    const [stageDetailOpen, setStageDetailOpen] = useState(false);
    const [stageDetailCol, setStageDetailCol] = useState<string>('');
    const [stageDetail, setStageDetail] = useState<StageOverviewDetailResponse | null>(null);
    const [stageDetailLoading, setStageDetailLoading] = useState(false);
    const [stageDetailLoadingMore, setStageDetailLoadingMore] = useState(false);
    const [stageDetailFilter, setStageDetailFilter] = useState<'all' | 'finished' | 'due' | 'overdue' | 'unassigned'>('all');
    const [stageDetailSearch, setStageDetailSearch] = useState('');
    const [stageDetailOffset, setStageDetailOffset] = useState(0);
    const [stageDetailAllItems, setStageDetailAllItems] = useState<StageOverviewAssetRow[]>([]);
    const [stageDetailSearchItems, setStageDetailSearchItems] = useState<StageOverviewAssetRow[]>([]);
    const [stageDetailSearchLoading, setStageDetailSearchLoading] = useState(false);
    const stageDetailSearchTimer = useRef<any>(null);
    const [chartMode, setChartMode] = useState<'number' | 'percent'>('number');

    // ── Load current user on mount
    useEffect(() => {
        (async () => {
            try {
                const res = await adminApi.getMe();
                setCurrentUser(res.data);
                if (!res.data.is_global_admin) {
                    alert('Access denied. Admin only.');
                    router.replace('/');
                }
            } catch {
                router.replace('/login');
            } finally {
                setLoadingMe(false);
            }
        })();
    }, []);

    // ── Load data when tab changes
    const loadUsers = useCallback(async () => {
        setLoadingUsers(true);
        try {
            const res = await adminApi.listUsers();
            setUsers(res.data);
        } catch (e: any) {
            alert('Failed to load users');
        } finally {
            setLoadingUsers(false);
        }
    }, []);

    const loadProjects = useCallback(async () => {
        setLoadingProjects(true);
        try {
            const res = await adminApi.listProjects();
            setProjects(res.data);
        } catch {
            alert('Failed to load projects');
        } finally {
            setLoadingProjects(false);
        }
    }, []);

    const loadMembers = useCallback(async (projectId: string) => {
        setLoadingMembers(true);
        try {
            const res = await adminApi.listProjectMembers(projectId);
            setMembers(res.data);
        } catch {
            alert('Failed to load members');
        } finally {
            setLoadingMembers(false);
        }
    }, []);

    useEffect(() => {
        if (loadingMe) return;
        if (tab === 'users') loadUsers();
        if (tab === 'projects') loadProjects();
        if (tab === 'stageCalendar') loadProjects();
    }, [tab, loadingMe]);

    useEffect(() => {
        if (selectedProject) loadMembers(selectedProject);
    }, [selectedProject]);

    const loadCalendar = useCallback(async (projectId: string) => {
        setLoadingCalendar(true);
        try {
            const [cardsRes, breakdownRes] = await Promise.all([
                assetApi.stageOverviewCards(projectId),
                assetApi.stagePageBreakdown(projectId),
            ]);
            setStageCards(cardsRes.data || []);
            setStageBreakdown(breakdownRes.data || []);
        } catch (e: any) {
            const msg = e?.response?.data?.detail || 'Failed to load stage overview';
            alert(String(msg));
            setStageCards([]);
            setStageBreakdown([]);
        } finally {
            setLoadingCalendar(false);
        }
    }, []);

    useEffect(() => {
        if (calendarProjectId) loadCalendar(calendarProjectId);
    }, [calendarProjectId]);

    const PAGE_SIZE = 500;
    const loadStageDetail = useCallback(async (projectId: string, statusColumn: string, filter: 'all' | 'finished' | 'due' | 'overdue' | 'unassigned', append = false) => {
        if (!append) {
            setStageDetailSearch('');
            setStageDetailSearchItems([]);
            setStageDetailLoading(true);
            setStageDetailOffset(0);
            setStageDetailAllItems([]);
        } else {
            setStageDetailLoadingMore(true);
        }
        try {
            const currentOffset = append ? stageDetailOffset + PAGE_SIZE : 0;
            const res = await assetApi.stageOverviewDetail(projectId, statusColumn, { filter, offset: currentOffset, limit: PAGE_SIZE });
            const data = res.data || null;
            if (data) {
                setStageDetail(data);
                if (append) {
                    setStageDetailAllItems(prev => [...prev, ...(data.items || [])]);
                    setStageDetailOffset(currentOffset);
                } else {
                    setStageDetailAllItems(data.items || []);
                    setStageDetailOffset(0);
                }
            }
        } catch (e: any) {
            const msg = e?.response?.data?.detail || 'Failed to load stage detail';
            alert(String(msg));
            if (!append) setStageDetail(null);
        } finally {
            setStageDetailLoading(false);
            setStageDetailLoadingMore(false);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stageDetailOffset]);

    // Debounced server-side search (300 ms)
    useEffect(() => {
        if (stageDetailSearchTimer.current) clearTimeout(stageDetailSearchTimer.current);
        const q = stageDetailSearch.trim();
        if (!q) { setStageDetailSearchItems([]); setStageDetailSearchLoading(false); return; }
        setStageDetailSearchLoading(true);
        stageDetailSearchTimer.current = setTimeout(async () => {
            if (!calendarProjectId || !stageDetailCol) { setStageDetailSearchLoading(false); return; }
            try {
                const res = await assetApi.stageOverviewDetail(calendarProjectId, stageDetailCol, { filter: stageDetailFilter, search: q, offset: 0, limit: 5000 });
                setStageDetailSearchItems(res.data?.items || []);
            } catch { setStageDetailSearchItems([]); }
            finally { setStageDetailSearchLoading(false); }
        }, 300);
        return () => { if (stageDetailSearchTimer.current) clearTimeout(stageDetailSearchTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stageDetailSearch, calendarProjectId, stageDetailCol, stageDetailFilter]);

    // ── User actions
    const handleToggleAdmin = async (user: User) => {
        const next = !user.is_global_admin;
        const action = next ? 'grant admin access to' : 'remove admin access from';
        if (!(await confirm(`Are you sure you want to ${action} ${user.email}?`))) return;
        try {
            await adminApi.updateUser(user.id, { is_global_admin: next });
            loadUsers();
        } catch {
            alert('Failed to update user');
        }
    };

    const handleToggleActive = async (user: User) => {
        const next = !user.is_active;
        const action = next ? 'activate' : 'deactivate';
        if (!(await confirm(`Are you sure you want to ${action} ${user.email}?`))) return;
        try {
            await adminApi.updateUser(user.id, { is_active: next });
            loadUsers();
        } catch {
            alert('Failed to update user');
        }
    };

    const handleDeleteUser = async (user: User) => {
        if (!(await confirm(`Permanently delete ${user.email}? This cannot be undone.`))) return;
        try {
            await adminApi.deleteUser(user.id);
            loadUsers();
        } catch {
            alert('Failed to delete user');
        }
    };

    const handleInvite = async () => {
        if (!inviteEmail.trim()) return;
        setInviting(true);
        try {
            await adminApi.inviteUser(inviteEmail.trim(), inviteName.trim() || undefined, inviteAdmin);
            setInviteEmail('');
            setInviteName('');
            setInviteAdmin(false);
            setInviteModal(false);
            loadUsers();
        } catch (e: any) {
            const msg = e?.response?.data?.detail || 'Failed to invite user';
            alert(msg);
        } finally {
            setInviting(false);
        }
    };

    const openImportUsers = async () => {
        if (Platform.OS !== 'web') {
            Alert.alert('Notice', 'User import is currently supported on web here.');
            return;
        }
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xlsx,.xls,.csv';
        input.onchange = async (e: any) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                setImportUploading(true);
                const res = await adminApi.importUsersPreview(file);
                setImportPreview(res.data);
                setImportModal(true);
            } catch (err: any) {
                const msg = err?.response?.data?.detail || err?.message || 'Import preview failed';
                Alert.alert('Import failed', String(msg));
            } finally {
                setImportUploading(false);
            }
        };
        input.click();
    };

    const confirmImportUsers = async () => {
        if (!importPreview?.file_id) return;
        try {
            setImportConfirming(true);
            await adminApi.importUsersConfirm(importPreview.file_id);
            setImportModal(false);
            setImportPreview(null);
            await loadUsers();
        } catch (err: any) {
            const msg = err?.response?.data?.detail || err?.message || 'Import failed';
            Alert.alert('Import failed', String(msg));
        } finally {
            setImportConfirming(false);
        }
    };

    // ── Member actions
    const handleRemoveMember = async (member: ProjectMemberDetail) => {
        if (!(await confirm(`Remove ${member.email} from this project?`))) return;
        try {
            await adminApi.removeProjectMember(selectedProject!, member.email);
            loadMembers(selectedProject!);
        } catch {
            alert('Failed to remove member');
        }
    };

    const handleChangeRole = async (member: ProjectMemberDetail, role: 'admin' | 'member') => {
        try {
            await adminApi.addProjectMember(selectedProject!, member.email, role);
            loadMembers(selectedProject!);
        } catch {
            alert('Failed to update role');
        }
    };

    const handleAddMember = async () => {
        if (!addMemberEmail.trim()) return;
        setAddingMember(true);
        try {
            await adminApi.addProjectMember(selectedProject!, addMemberEmail.trim(), addMemberRole);
            setAddMemberEmail('');
            setAddMemberRole('member');
            setAddMemberModal(false);
            loadMembers(selectedProject!);
        } catch (e: any) {
            const msg = e?.response?.data?.detail || 'Failed to add member';
            alert(msg);
        } finally {
            setAddingMember(false);
        }
    };

    // ─────────────────────────────────────────────────────────────────────────
    // Render
    // ─────────────────────────────────────────────────────────────────────────

    if (loadingMe) {
        return (
            <View style={styles.center}>
                <ActivityIndicator size="large" color="#818CF8" />
            </View>
        );
    }

    const selectedProjectName = projects.find((p) => p.id === selectedProject)?.name ?? '';
    const calendarProjectName = projects.find((p) => p.id === calendarProjectId)?.name ?? '';

    const renderProjectPicker = (
        selectedId: string | null,
        onSelect: (id: string) => void,
    ) => (
        <View style={[styles.projectList, isMobile && styles.projectListMobile]}>
            <Text style={styles.paneTitle}>Projects</Text>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={isMobile ? { paddingBottom: 24 } : undefined}>
                {projects.map((p) => {
                    const selected = selectedId === p.id;
                    return (
                        <TouchableOpacity
                            key={p.id}
                            style={[
                                styles.projectItem,
                                isMobile && styles.projectItemMobile,
                                selected && styles.projectItemSelected,
                                isMobile && selected && styles.projectItemSelectedMobile,
                            ]}
                            onPress={() => onSelect(p.id)}
                        >
                            <Ionicons
                                name="cube-outline"
                                size={16}
                                color={selected ? '#818CF8' : '#64748B'}
                            />
                            <Text
                                style={[
                                    styles.projectItemText,
                                    selected && styles.projectItemTextSelected,
                                ]}
                                numberOfLines={2}
                            >
                                {p.name}
                            </Text>
                            {isMobile && (
                                <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
                            )}
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>
        </View>
    );

    const renderMobileDetailHeader = (title: string, onBack: () => void) => (
        <View style={styles.mobileDetailHeader}>
            <TouchableOpacity style={styles.mobileBackBtn} onPress={onBack}>
                <Ionicons name="chevron-back" size={18} color="#0696D7" />
                <Text style={styles.mobileBackText}>Projects</Text>
            </TouchableOpacity>
            <Text style={styles.mobileDetailTitle} numberOfLines={1}>{title}</Text>
        </View>
    );

    const renderStageOverviewPane = () => {
        if (!calendarProjectId) {
            return (
                <View style={styles.center}>
                    <Ionicons name="arrow-back-outline" size={32} color="#334155" />
                    <Text style={styles.emptyText}>Select a project</Text>
                </View>
            );
        }
        if (loadingCalendar) {
            return <ActivityIndicator color="#818CF8" style={{ marginTop: 20 }} />;
        }
        if (stageCards.length === 0) {
            return (
                <View style={[styles.center, { flex: 0, paddingTop: 40 }]}>
                    <Ionicons name="albums-outline" size={40} color="#334155" />
                    <Text style={styles.emptyText}>No status stages configured</Text>
                </View>
            );
        }

        const stageCardWidth = isMobile ? screenWidth - 32 : 280;

        return (
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
                <View style={{ flexDirection: isMobile ? 'column' : 'row', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
                    {stageCards.map((c) => {
                        const overdue = c.overdue_count || 0;
                        const due = c.due_count || 0;
                        const finished = c.finished_count || 0;
                        const unassigned = c.unassigned_count || 0;
                        const badgeColor = overdue > 0 ? '#DC2626' : due > 0 ? '#D97706' : '#16A34A';
                        return (
                            <TouchableOpacity
                                key={c.status_column}
                                onPress={() => {
                                    setStageDetailCol(c.status_column);
                                    setStageDetailFilter('all');
                                    setStageDetailSearch('');
                                    setStageDetailOpen(true);
                                    loadStageDetail(calendarProjectId!, c.status_column, 'all');
                                }}
                                style={{
                                    width: stageCardWidth,
                                    backgroundColor: '#FFFFFF',
                                    borderRadius: 14,
                                    borderWidth: 1,
                                    borderColor: '#E5E7EB',
                                    padding: 14,
                                }}
                            >
                                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                                        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: badgeColor }} />
                                        <Text style={{ color: '#111827', fontSize: 14, fontWeight: '800', flex: 1 }} numberOfLines={1}>
                                            {c.status_column}
                                        </Text>
                                    </View>
                                    {overdue > 0 && (
                                        <View style={{ backgroundColor: '#FEF2F2', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, borderWidth: 1, borderColor: '#FECACA' }}>
                                            <Text style={{ color: '#991B1B', fontWeight: '900', fontSize: 11 }}>OVERDUE {overdue}</Text>
                                        </View>
                                    )}
                                </View>

                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                                    {[
                                        { k: 'Finished', v: finished, bg: '#ECFDF5', bd: '#A7F3D0', fg: '#065F46' },
                                        { k: 'Due', v: due, bg: '#FFFBEB', bd: '#FDE68A', fg: '#92400E' },
                                        { k: 'Overdue', v: overdue, bg: '#FEF2F2', bd: '#FECACA', fg: '#991B1B' },
                                        { k: 'Unassigned', v: unassigned, bg: '#F3F4F6', bd: '#E5E7EB', fg: '#374151' },
                                    ].map((m) => (
                                        <View key={m.k} style={{ backgroundColor: m.bg, borderColor: m.bd, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, minWidth: isMobile ? '22%' : undefined, flexGrow: isMobile ? 1 : 0 }}>
                                            <Text style={{ color: m.fg, fontWeight: '900', fontSize: 12 }}>{m.v}</Text>
                                            <Text style={{ color: '#6B7280', fontWeight: '800', fontSize: 10, marginTop: 1 }}>{m.k}</Text>
                                        </View>
                                    ))}
                                </View>
                            </TouchableOpacity>
                        );
                    })}
                </View>

                {stageBreakdown.length > 0 && (() => {
                    const pageNames: string[] = [];
                    stageBreakdown[0]?.pages.forEach(pg => {
                        if (!pageNames.includes(pg.page_name)) pageNames.push(pg.page_name);
                    });
                    stageBreakdown.forEach(bd => bd.pages.forEach(pg => {
                        if (!pageNames.includes(pg.page_name)) pageNames.push(pg.page_name);
                    }));

                    if (pageNames.length === 0) return null;

                    const BAR_H = isMobile ? 140 : 200;
                    const BAR_W = isMobile ? 32 : 42;
                    const BAR_GAP = 10;
                    const BAR_COLOR = '#2563EB';

                    return (
                        <View style={{ backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E5E7EB', overflow: 'hidden' }}>
                            <View style={{ flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'space-between', gap: isMobile ? 10 : 0, paddingHorizontal: isMobile ? 14 : 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                    <Ionicons name="bar-chart-outline" size={17} color="#2563EB" />
                                    <Text style={{ fontSize: 14, fontWeight: '800', color: '#111827' }}>Page Breakdown</Text>
                                    {!isMobile && (
                                        <Text style={{ fontSize: 12, color: '#9CA3AF', fontWeight: '500' }}>— filled assets per status</Text>
                                    )}
                                </View>
                                <View style={{ flexDirection: 'row', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 8, overflow: 'hidden', alignSelf: isMobile ? 'flex-start' : 'auto' }}>
                                    {(['number', 'percent'] as const).map((m) => (
                                        <TouchableOpacity
                                            key={m}
                                            onPress={() => setChartMode(m)}
                                            style={{ paddingHorizontal: 14, paddingVertical: 6, backgroundColor: chartMode === m ? '#2563EB' : '#FFFFFF' }}
                                        >
                                            <Text style={{ color: chartMode === m ? '#FFF' : '#374151', fontWeight: '800', fontSize: 13 }}>
                                                {m === 'number' ? '#' : '%'}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                            </View>

                            <ScrollView horizontal showsHorizontalScrollIndicator={true} contentContainerStyle={{ flexDirection: 'row', gap: 16, padding: isMobile ? 14 : 20 }}>
                                {pageNames.map((pageName) => {
                                    const bars = stageBreakdown.map((bd) => {
                                        const pg = bd.pages.find(p => p.page_name === pageName);
                                        return {
                                            status_column: bd.status_column,
                                            filled: pg?.filled ?? 0,
                                            total: pg?.total ?? 0,
                                        };
                                    });
                                    const maxFilled = Math.max(...bars.map(b => b.filled), 1);
                                    const cardW = bars.length * (BAR_W + BAR_GAP) - BAR_GAP + 40;

                                    return (
                                        <View
                                            key={pageName}
                                            style={{
                                                backgroundColor: '#FAFAFA',
                                                borderRadius: 12,
                                                borderWidth: 1,
                                                borderColor: '#E5E7EB',
                                                paddingHorizontal: isMobile ? 14 : 20,
                                                paddingTop: 16,
                                                paddingBottom: 14,
                                                width: Math.max(cardW, isMobile ? 180 : 220),
                                                alignItems: 'center',
                                            }}
                                        >
                                            <Text
                                                style={{ fontSize: 11, color: '#1E293B', fontWeight: '700', textAlign: 'center', marginBottom: 16, lineHeight: 15, width: '100%' }}
                                                numberOfLines={3}
                                            >
                                                {pageName}
                                            </Text>

                                            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: BAR_GAP, height: BAR_H + 20 }}>
                                                {bars.map((bar) => {
                                                    const barH = Math.max(Math.round((bar.filled / maxFilled) * BAR_H), 3);
                                                    const barLabel = chartMode === 'percent'
                                                        ? `${bar.total > 0 ? Math.round(bar.filled / bar.total * 100) : 0}%`
                                                        : String(bar.filled);
                                                    return (
                                                        <View key={bar.status_column} style={{ alignItems: 'center', justifyContent: 'flex-end', height: BAR_H + 20 }}>
                                                            <Text style={{ fontSize: 10, color: '#1E293B', fontWeight: '700', marginBottom: 4 }}>{barLabel}</Text>
                                                            <View style={{ width: BAR_W, height: barH, backgroundColor: BAR_COLOR, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
                                                        </View>
                                                    );
                                                })}
                                            </View>

                                            <View style={{ height: 1, backgroundColor: '#CBD5E1', width: '100%', marginBottom: 6 }} />

                                            <View style={{ flexDirection: 'row', gap: BAR_GAP }}>
                                                {bars.map((bar) => (
                                                    <View key={bar.status_column} style={{ width: BAR_W, alignItems: 'center' }}>
                                                        <Text style={{ fontSize: 9, color: '#64748B', fontWeight: '600', textAlign: 'center', lineHeight: 12 }} numberOfLines={2}>
                                                            {bar.status_column}
                                                        </Text>
                                                    </View>
                                                ))}
                                            </View>

                                            <Text style={{ fontSize: 10, color: '#94A3B8', fontWeight: '600', marginTop: 10 }}>
                                                {bars[0]?.total ?? 0} assets
                                            </Text>
                                        </View>
                                    );
                                })}
                            </ScrollView>
                        </View>
                    );
                })()}
            </ScrollView>
        );
    };

    const tabButtons = (
        <>
            <TouchableOpacity
                style={[styles.tabBtn, isMobile && styles.tabBtnMobile, tab === 'users' && styles.tabBtnActive]}
                onPress={() => setTab('users')}
            >
                <Ionicons name="people-outline" size={16} color={tab === 'users' ? '#0696D7' : '#94A3B8'} />
                <Text style={[styles.tabText, isMobile && styles.tabTextMobile, tab === 'users' && styles.tabTextActive]}>
                    Users
                </Text>
            </TouchableOpacity>
            <TouchableOpacity
                style={[styles.tabBtn, isMobile && styles.tabBtnMobile, tab === 'projects' && styles.tabBtnActive]}
                onPress={() => {
                    setTab('projects');
                    if (isMobile) setSelectedProject(null);
                }}
            >
                <Ionicons name="folder-outline" size={16} color={tab === 'projects' ? '#0696D7' : '#94A3B8'} />
                <Text style={[styles.tabText, isMobile && styles.tabTextMobile, tab === 'projects' && styles.tabTextActive]}>
                    {isMobile ? 'Access' : 'Project Access'}
                </Text>
            </TouchableOpacity>
            <TouchableOpacity
                style={[styles.tabBtn, isMobile && styles.tabBtnMobile, tab === 'stageCalendar' && styles.tabBtnActive]}
                onPress={() => {
                    setTab('stageCalendar');
                    if (isMobile) setCalendarProjectId(null);
                }}
            >
                <Ionicons name="calendar-outline" size={16} color={tab === 'stageCalendar' ? '#0696D7' : '#94A3B8'} />
                <Text style={[styles.tabText, isMobile && styles.tabTextMobile, tab === 'stageCalendar' && styles.tabTextActive]}>
                    {isMobile ? 'Calendar' : 'Stage Calendar'}
                </Text>
            </TouchableOpacity>
        </>
    );

    return (
        <View style={styles.container}>
            {/* ── Header ── */}
            <View style={[styles.header, isMobile && styles.headerMobile]}>
                <View style={[styles.headerBrand, isMobile && styles.headerBrandMobile]}>
                    <View>
                        <View style={styles.headerLogoBox}>
                            <Ionicons name="cube" size={20} color="#FFFFFF" />
                        </View>
                        <View style={styles.headerAdminBadge}>
                            <Text style={styles.headerAdminBadgeText}>ADMIN</Text>
                        </View>
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.headerTitle, isMobile && styles.headerTitleMobile]} numberOfLines={1}>
                            King &amp; Moffatt
                        </Text>
                        {isMobile ? (
                            <Text style={[styles.headerSub, styles.headerSubMobile]} numberOfLines={1}>Admin Panel</Text>
                        ) : (
                            <Text style={styles.headerSub}>Administration Panel</Text>
                        )}
                    </View>
                </View>
                <TouchableOpacity
                    style={[styles.headerActionBtn, isMobile && styles.headerActionBtnMobile]}
                    onPress={() => router.replace('/')}
                >
                    <Ionicons name="arrow-back-outline" size={15} color="#A0ADB8" />
                    <Text style={[styles.headerActionText, isMobile && styles.headerActionTextMobile]}>Dashboard</Text>
                </TouchableOpacity>
            </View>

            {/* ── Tabs ── */}
            {isMobile ? (
                <View style={[styles.tabBar, styles.tabBarMobile]}>
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={styles.tabBarScroll}
                        contentContainerStyle={{ alignItems: 'center' }}
                    >
                        {tabButtons}
                    </ScrollView>
                </View>
            ) : (
                <View style={styles.tabBar}>{tabButtons}</View>
            )}

            {/* ─────────── USERS TAB ─────────── */}
            {tab === 'users' && (
                <View style={styles.tabContent}>
                    {/* Subheader */}
                    <View style={[styles.sectionHeader, isMobile && styles.sectionHeaderMobile]}>
                        <Text style={styles.sectionTitle}>
                            {loadingUsers ? 'Loading…' : `${users.length} Users`}
                        </Text>
                        <View style={isMobile ? styles.sectionActionsMobile : { flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <TouchableOpacity
                                style={[styles.secondaryBtn, isMobile && styles.mobileBtnFull, { opacity: importUploading ? 0.6 : 1 }]}
                                onPress={openImportUsers}
                                disabled={importUploading}
                            >
                                <Ionicons name="cloud-upload-outline" size={16} color="#2563EB" />
                                <Text style={[styles.secondaryBtnText, { color: '#2563EB' }]}>
                                    {importUploading ? 'Uploading…' : 'Import Users'}
                                </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={[styles.primaryBtn, isMobile && styles.mobileBtnFull]}
                                onPress={() => setInviteModal(true)}
                            >
                                <Ionicons name="person-add-outline" size={16} color="#FFF" />
                                <Text style={styles.primaryBtnText}>Invite User</Text>
                            </TouchableOpacity>
                        </View>
                    </View>

                    {/* Info box */}
                    <View style={styles.infoBox}>
                        <Ionicons name="information-circle-outline" size={16} color="#818CF8" />
                        <Text style={styles.infoText}>
                            Only pre-invited users can log in. Unknown emails are blocked at sign-in.
                        </Text>
                    </View>

                    {loadingUsers ? (
                        <View style={styles.center}>
                            <ActivityIndicator color="#818CF8" />
                        </View>
                    ) : (
                        <FlatList
                            data={users}
                            keyExtractor={(u) => u.id}
                            renderItem={({ item }) => (
                                <UserRow
                                    user={item}
                                    currentUserId={currentUser?.id ?? ''}
                                    onToggleAdmin={handleToggleAdmin}
                                    onToggleActive={handleToggleActive}
                                    onDelete={handleDeleteUser}
                                    isMobile={isMobile}
                                />
                            )}
                            contentContainerStyle={{ paddingBottom: 40 }}
                            ItemSeparatorComponent={() => <View style={styles.separator} />}
                        />
                    )}
                </View>
            )}

            {/* ─────────── PROJECTS TAB ─────────── */}
            {tab === 'projects' && (
                <View style={styles.tabContent}>
                    {loadingProjects ? (
                        <View style={styles.center}>
                            <ActivityIndicator color="#818CF8" />
                        </View>
                    ) : isMobile && !selectedProject ? (
                        renderProjectPicker(selectedProject, setSelectedProject)
                    ) : isMobile && selectedProject ? (
                        <View style={styles.membersPaneMobile}>
                            {renderMobileDetailHeader(selectedProjectName, () => setSelectedProject(null))}
                            <View style={[styles.sectionHeader, isMobile && styles.sectionHeaderMobile]}>
                                <Text style={styles.sectionTitle} numberOfLines={2}>
                                    Members
                                </Text>
                                <TouchableOpacity
                                    style={[styles.primaryBtn, isMobile && styles.mobileBtnFull]}
                                    onPress={() => setAddMemberModal(true)}
                                >
                                    <Ionicons name="add" size={16} color="#FFF" />
                                    <Text style={styles.primaryBtnText}>Add Member</Text>
                                </TouchableOpacity>
                            </View>
                            {loadingMembers ? (
                                <ActivityIndicator color="#818CF8" style={{ marginTop: 20 }} />
                            ) : members.length === 0 ? (
                                <View style={[styles.center, { flex: 0, paddingTop: 40 }]}>
                                    <Ionicons name="people-outline" size={40} color="#334155" />
                                    <Text style={styles.emptyText}>No members yet</Text>
                                </View>
                            ) : (
                                <FlatList
                                    data={members}
                                    keyExtractor={(m) => m.id}
                                    renderItem={({ item }) => (
                                        <MemberRow
                                            member={item}
                                            onRemove={handleRemoveMember}
                                            onChangeRole={handleChangeRole}
                                            isMobile={isMobile}
                                        />
                                    )}
                                    ItemSeparatorComponent={() => <View style={styles.separator} />}
                                    contentContainerStyle={{ paddingBottom: 40 }}
                                />
                            )}
                        </View>
                    ) : (
                        <View style={styles.splitPane}>
                            {renderProjectPicker(selectedProject, setSelectedProject)}

                            {/* Right: members pane */}
                            <View style={styles.membersPane}>
                                {!selectedProject ? (
                                    <View style={styles.center}>
                                        <Ionicons name="arrow-back-outline" size={32} color="#334155" />
                                        <Text style={styles.emptyText}>Select a project</Text>
                                    </View>
                                ) : (
                                    <>
                                        <View style={styles.sectionHeader}>
                                            <Text style={styles.sectionTitle} numberOfLines={1}>
                                                {selectedProjectName}
                                            </Text>
                                            <TouchableOpacity
                                                style={styles.primaryBtn}
                                                onPress={() => setAddMemberModal(true)}
                                            >
                                                <Ionicons name="add" size={16} color="#FFF" />
                                                <Text style={styles.primaryBtnText}>Add Member</Text>
                                            </TouchableOpacity>
                                        </View>

                                        {loadingMembers ? (
                                            <ActivityIndicator color="#818CF8" style={{ marginTop: 20 }} />
                                        ) : members.length === 0 ? (
                                            <View style={[styles.center, { flex: 0, paddingTop: 40 }]}>
                                                <Ionicons name="people-outline" size={40} color="#334155" />
                                                <Text style={styles.emptyText}>No members yet</Text>
                                            </View>
                                        ) : (
                                            <FlatList
                                                data={members}
                                                keyExtractor={(m) => m.id}
                                                renderItem={({ item }) => (
                                                    <MemberRow
                                                        member={item}
                                                        onRemove={handleRemoveMember}
                                                        onChangeRole={handleChangeRole}
                                                    />
                                                )}
                                                ItemSeparatorComponent={() => <View style={styles.separator} />}
                                                contentContainerStyle={{ paddingBottom: 40 }}
                                            />
                                        )}
                                    </>
                                )}
                            </View>
                        </View>
                    )}
                </View>
            )}

            {/* ─────────── STAGE CALENDAR TAB ─────────── */}
            {tab === 'stageCalendar' && (
                <View style={styles.tabContent}>
                    {loadingProjects ? (
                        <View style={styles.center}>
                            <ActivityIndicator color="#818CF8" />
                        </View>
                    ) : isMobile && !calendarProjectId ? (
                        renderProjectPicker(calendarProjectId, setCalendarProjectId)
                    ) : isMobile && calendarProjectId ? (
                        <View style={styles.membersPaneMobile}>
                            {renderMobileDetailHeader(calendarProjectName, () => setCalendarProjectId(null))}
                            {renderStageOverviewPane()}
                        </View>
                    ) : (
                        <View style={styles.splitPane}>
                            {renderProjectPicker(calendarProjectId, setCalendarProjectId)}
                            <View style={styles.membersPane}>
                                {renderStageOverviewPane()}
                            </View>
                        </View>
                    )}
                </View>
            )}

            {/* ─────────── STAGE DETAIL MODAL ─────────── */}
            <Modal visible={stageDetailOpen} transparent animationType="slide" onRequestClose={() => setStageDetailOpen(false)}>
                <View style={[styles.modalOverlay, isMobile && styles.modalOverlayMobile]}>
                    <View style={[
                        styles.modalCard,
                        isMobile && styles.modalCardMobile,
                        { maxWidth: isMobile ? '100%' : 980, padding: 0, overflow: 'hidden', maxHeight: isMobile ? '92%' : undefined },
                    ]}>
                        <View style={{ padding: 16, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E5E7EB', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={{ color: '#111827', fontWeight: '900', fontSize: 16 }} numberOfLines={1}>{stageDetailCol}</Text>
                                <Text style={{ color: '#6B7280', fontWeight: '700', fontSize: 12 }} numberOfLines={1}>
                                    {stageDetail ? `${stageDetail.total} assets` : '—'}
                                </Text>
                            </View>
                            <TouchableOpacity onPress={() => setStageDetailOpen(false)} style={{ padding: 6 }}>
                                <Ionicons name="close" size={22} color="#6B7280" />
                            </TouchableOpacity>
                        </View>

                        <View style={{ padding: isMobile ? 12 : 16, backgroundColor: '#F9FAFB', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                            <ScrollView horizontal={isMobile} showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: 'row', flexWrap: isMobile ? 'nowrap' : 'wrap', gap: 8, alignItems: 'center' }}>
                                {(['all', 'due', 'overdue', 'finished', 'unassigned'] as const).map((f) => {
                                    const active = stageDetailFilter === f;
                                    return (
                                        <TouchableOpacity
                                            key={f}
                                            onPress={() => {
                                                if (!calendarProjectId || !stageDetailCol) return;
                                                setStageDetailFilter(f);
                                                loadStageDetail(calendarProjectId, stageDetailCol, f);
                                            }}
                                            style={{
                                                paddingHorizontal: 12,
                                                paddingVertical: 7,
                                                borderRadius: 999,
                                                borderWidth: 1,
                                                borderColor: active ? '#93C5FD' : '#E5E7EB',
                                                backgroundColor: active ? '#EFF6FF' : '#FFFFFF',
                                            }}
                                        >
                                            <Text style={{ color: active ? '#1D4ED8' : '#6B7280', fontWeight: '800', fontSize: 12 }}>
                                                {f.toUpperCase()}
                                            </Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#FFFFFF', marginTop: 10, width: '100%' }}>
                                <Ionicons name="search-outline" size={16} color="#9CA3AF" />
                                <TextInput
                                    value={stageDetailSearch}
                                    onChangeText={setStageDetailSearch}
                                    placeholder="Search asset id/name…"
                                    placeholderTextColor="#9CA3AF"
                                    style={{ flex: 1, color: '#111827', fontWeight: '700' }}
                                />
                                {stageDetailSearchLoading
                                    ? <ActivityIndicator size="small" color="#9CA3AF" />
                                    : !!stageDetailSearch && (
                                        <TouchableOpacity onPress={() => setStageDetailSearch('')}>
                                            <Ionicons name="close" size={16} color="#9CA3AF" />
                                        </TouchableOpacity>
                                    )
                                }
                            </View>
                        </View>

                        <View style={{ padding: 12, flex: isMobile ? 1 : undefined }}>
                            {stageDetailLoading ? (
                                <View style={{ padding: 30, alignItems: 'center' }}>
                                    <ActivityIndicator color="#2563EB" />
                                    <Text style={{ color: '#6B7280', marginTop: 10, fontWeight: '700' }}>Loading…</Text>
                                </View>
                            ) : (
                                <ScrollView style={{ maxHeight: isMobile ? undefined : 560 }} contentContainerStyle={{ paddingBottom: 10 }}>
                                    {!isMobile && (
                                        <View style={{ flexDirection: 'row', paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
                                            {['Asset', 'Assignee', 'Assigned', 'Due', 'Finished by', 'Finished at'].map((h) => (
                                                <Text key={h} style={{ flex: h === 'Asset' ? 2 : 1, color: '#6B7280', fontWeight: '900', fontSize: 11, textTransform: 'uppercase' }}>
                                                    {h}
                                                </Text>
                                            ))}
                                        </View>
                                    )}
                                    {(stageDetailSearch.trim() ? stageDetailSearchItems : stageDetailAllItems)
                                        .map((r: StageOverviewAssetRow) => {
                                            const assigned = r.assign_date ? String(r.assign_date).slice(0, 10) : '';
                                            const due = r.due_date ? String(r.due_date).slice(0, 10) : '';
                                            const finishedAt = r.finished_at ? String(r.finished_at).slice(0, 10) : '';
                                            const pill = r.is_overdue ? { bg: '#FEF2F2', bd: '#FECACA', fg: '#991B1B', txt: 'OVERDUE' }
                                                : r.is_due ? { bg: '#FFFBEB', bd: '#FDE68A', fg: '#92400E', txt: 'DUE' }
                                                    : r.is_finished ? { bg: '#ECFDF5', bd: '#A7F3D0', fg: '#065F46', txt: 'DONE' }
                                                        : { bg: '#F3F4F6', bd: '#E5E7EB', fg: '#374151', txt: 'OPEN' };

                                            if (isMobile) {
                                                return (
                                                    <View key={r.asset_id} style={{ marginHorizontal: 4, marginBottom: 10, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' }}>
                                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                                                            <View style={{ backgroundColor: pill.bg, borderColor: pill.bd, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 }}>
                                                                <Text style={{ color: pill.fg, fontWeight: '900', fontSize: 10 }}>{pill.txt}</Text>
                                                            </View>
                                                            <Text style={{ color: '#111827', fontWeight: '900', flex: 1 }} numberOfLines={1}>{r.label || r.unique_id}</Text>
                                                        </View>
                                                        <Text style={{ color: '#6B7280', fontWeight: '700', marginBottom: 8 }} numberOfLines={1}>{r.unique_id}</Text>
                                                        {[
                                                            ['Assignee', r.assignee_email || '—'],
                                                            ['Assigned', assigned || '—'],
                                                            ['Due', due || '—'],
                                                            ['Finished by', r.finished_by_email || (r.is_finished ? 'Unknown' : '—')],
                                                            ['Finished at', finishedAt || '—'],
                                                        ].map(([label, value]) => (
                                                            <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginTop: 4 }}>
                                                                <Text style={{ color: '#9CA3AF', fontWeight: '700', fontSize: 11 }}>{label}</Text>
                                                                <Text style={{ color: label === 'Due' && r.is_overdue ? '#991B1B' : '#374151', fontWeight: '700', fontSize: 12, flex: 1, textAlign: 'right' }} numberOfLines={1}>{value}</Text>
                                                            </View>
                                                        ))}
                                                    </View>
                                                );
                                            }

                                            return (
                                                <View key={r.asset_id} style={{ flexDirection: 'row', paddingHorizontal: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}>
                                                    <View style={{ flex: 2, minWidth: 0 }}>
                                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                                            <View style={{ backgroundColor: pill.bg, borderColor: pill.bd, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 }}>
                                                                <Text style={{ color: pill.fg, fontWeight: '900', fontSize: 10 }}>{pill.txt}</Text>
                                                            </View>
                                                            <Text style={{ color: '#111827', fontWeight: '900' }} numberOfLines={1}>{r.label || r.unique_id}</Text>
                                                        </View>
                                                        <Text style={{ color: '#6B7280', fontWeight: '700', marginTop: 2 }} numberOfLines={1}>{r.unique_id}</Text>
                                                    </View>
                                                    <Text style={{ flex: 1, color: '#374151', fontWeight: '700' }} numberOfLines={1}>{r.assignee_email || '—'}</Text>
                                                    <Text style={{ flex: 1, color: '#374151', fontWeight: '700' }} numberOfLines={1}>{assigned || '—'}</Text>
                                                    <Text style={{ flex: 1, color: r.is_overdue ? '#991B1B' : '#374151', fontWeight: '800' }} numberOfLines={1}>{due || '—'}</Text>
                                                    <Text style={{ flex: 1, color: '#374151', fontWeight: '700' }} numberOfLines={1}>{r.finished_by_email || (r.is_finished ? 'Unknown' : '—')}</Text>
                                                    <Text style={{ flex: 1, color: '#374151', fontWeight: '700' }} numberOfLines={1}>{finishedAt || '—'}</Text>
                                                </View>
                                            );
                                        })}
                                    {/* No results message when searching */}
                                    {stageDetailSearch.trim().length > 0 && !stageDetailSearchLoading && stageDetailSearchItems.length === 0 && (
                                        <View style={{ padding: 24, alignItems: 'center' }}>
                                            <Text style={{ color: '#9CA3AF', fontWeight: '700' }}>No assets found for "{stageDetailSearch.trim()}"</Text>
                                        </View>
                                    )}
                                    {/* Load More — only shown when not searching */}
                                    {!stageDetailSearch.trim() && stageDetail && stageDetailAllItems.length < stageDetail.total && (
                                        <TouchableOpacity
                                            onPress={() => { if (calendarProjectId && stageDetailCol) loadStageDetail(calendarProjectId, stageDetailCol, stageDetailFilter, true); }}
                                            disabled={stageDetailLoadingMore}
                                            style={{ marginTop: 12, marginHorizontal: 10, paddingVertical: 12, borderRadius: 8, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }}
                                        >
                                            {stageDetailLoadingMore
                                                ? <ActivityIndicator size="small" color="#2563EB" />
                                                : <><Ionicons name="chevron-down-outline" size={16} color="#2563EB" /><Text style={{ color: '#2563EB', fontWeight: '800', fontSize: 13 }}>Load more ({stageDetail.total - stageDetailAllItems.length} remaining)</Text></>
                                            }
                                        </TouchableOpacity>
                                    )}
                                </ScrollView>
                            )}
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ─────────── INVITE USER MODAL ─────────── */}
            <Modal
                visible={inviteModal}
                transparent
                animationType="fade"
                onRequestClose={() => setInviteModal(false)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalCard}>
                        <Text style={styles.modalTitle}>Invite User</Text>
                        <Text style={styles.modalSub}>
                            The user will be able to log in once you invite them. No auto-signup.
                        </Text>

                        <Text style={styles.inputLabel}>Email *</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="user@company.com"
                            placeholderTextColor="#4B5563"
                            value={inviteEmail}
                            onChangeText={setInviteEmail}
                            autoCapitalize="none"
                            keyboardType="email-address"
                        />

                        <Text style={styles.inputLabel}>Full Name</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="Optional"
                            placeholderTextColor="#4B5563"
                            value={inviteName}
                            onChangeText={setInviteName}
                        />

                        <TouchableOpacity
                            style={styles.toggleRow}
                            onPress={() => setInviteAdmin((v) => !v)}
                        >
                            <View style={[styles.checkbox, inviteAdmin && styles.checkboxChecked]}>
                                {inviteAdmin && <Ionicons name="checkmark" size={14} color="#FFF" />}
                            </View>
                            <Text style={styles.toggleLabel}>Grant global admin access</Text>
                        </TouchableOpacity>

                        <View style={styles.modalActions}>
                            <TouchableOpacity style={styles.cancelBtn} onPress={() => setInviteModal(false)}>
                                <Text style={styles.cancelText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.primaryBtn, !inviteEmail.trim() && styles.disabledBtn]}
                                onPress={handleInvite}
                                disabled={!inviteEmail.trim() || inviting}
                            >
                                {inviting ? (
                                    <ActivityIndicator size="small" color="#FFF" />
                                ) : (
                                    <>
                                        <Ionicons name="person-add-outline" size={16} color="#FFF" />
                                        <Text style={styles.primaryBtnText}>Invite</Text>
                                    </>
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* ─────────── IMPORT USERS MODAL ─────────── */}
            <Modal
                visible={importModal}
                transparent
                animationType="fade"
                onRequestClose={() => { setImportModal(false); setImportPreview(null); }}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalCard}>
                        <Text style={styles.modalTitle}>Import Users</Text>
                        <Text style={styles.modalSub}>
                            Upload an Excel/CSV with two columns: <Text style={{ fontWeight: '900' }}>email</Text> and <Text style={{ fontWeight: '900' }}>username</Text>.
                        </Text>

                        {!importPreview ? (
                            <View style={{ paddingVertical: 14 }}>
                                <TouchableOpacity style={styles.secondaryBtn} onPress={openImportUsers}>
                                    <Ionicons name="cloud-upload-outline" size={16} color="#2563EB" />
                                    <Text style={styles.secondaryBtnText}>Choose file</Text>
                                </TouchableOpacity>
                            </View>
                        ) : (
                            <>
                                <View style={{ marginTop: 12, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' }}>
                                    <Text style={{ fontWeight: '900', color: '#111827' }}>
                                        {importPreview.row_count} rows
                                        {importPreview.invalid_count ? ` · ${importPreview.invalid_count} invalid` : ''}
                                    </Text>
                                    <Text style={{ marginTop: 4, color: '#6B7280', fontWeight: '700' }}>
                                        Previewing first {Math.min(12, importPreview.sample_rows.length)} rows.
                                    </Text>
                                </View>

                                <ScrollView style={{ maxHeight: 280, marginTop: 12 }}>
                                    {(importPreview.sample_rows || []).map((r, idx) => (
                                        <View
                                            key={`${r.email}-${idx}`}
                                            style={{
                                                paddingVertical: 10,
                                                borderBottomWidth: 1,
                                                borderBottomColor: '#F3F4F6',
                                            }}
                                        >
                                            <Text style={{ fontWeight: '900', color: r.valid ? '#111827' : '#991B1B' }} numberOfLines={1}>
                                                {r.email || '(missing email)'}
                                            </Text>
                                            <Text style={{ color: '#6B7280', fontWeight: '700' }} numberOfLines={1}>
                                                {r.full_name || '—'}
                                            </Text>
                                            {!r.valid && !!r.error && (
                                                <Text style={{ marginTop: 4, color: '#991B1B', fontWeight: '800' }}>
                                                    {r.error}
                                                </Text>
                                            )}
                                        </View>
                                    ))}
                                </ScrollView>

                                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                                    <TouchableOpacity
                                        style={styles.cancelBtn}
                                        onPress={() => { setImportModal(false); setImportPreview(null); }}
                                        disabled={importConfirming}
                                    >
                                        <Text style={styles.cancelText}>Cancel</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={[styles.primaryBtn, importConfirming && styles.disabledBtn]}
                                        onPress={confirmImportUsers}
                                        disabled={importConfirming}
                                    >
                                        <Ionicons name="download-outline" size={16} color="#FFF" />
                                        <Text style={styles.primaryBtnText}>{importConfirming ? 'Importing…' : 'Import to DB'}</Text>
                                    </TouchableOpacity>
                                </View>
                            </>
                        )}
                    </View>
                </View>
            </Modal>

            {/* ─────────── ADD MEMBER MODAL ─────────── */}
            <Modal
                visible={addMemberModal}
                transparent
                animationType="fade"
                onRequestClose={() => setAddMemberModal(false)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalCard}>
                        <Text style={styles.modalTitle}>Add Member</Text>
                        <Text style={styles.modalSub}>
                            The user must already be invited. Enter their email to grant access to this project.
                        </Text>

                        <Text style={styles.inputLabel}>Email *</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="user@company.com"
                            placeholderTextColor="#4B5563"
                            value={addMemberEmail}
                            onChangeText={setAddMemberEmail}
                            autoCapitalize="none"
                            keyboardType="email-address"
                        />

                        <Text style={styles.inputLabel}>Role</Text>
                        <View style={styles.roleRow}>
                            {(['member', 'admin'] as const).map((r) => (
                                <TouchableOpacity
                                    key={r}
                                    style={[styles.roleBtn, addMemberRole === r && styles.roleBtnActive]}
                                    onPress={() => setAddMemberRole(r)}
                                >
                                    <Text style={[styles.roleBtnText, addMemberRole === r && styles.roleBtnTextActive]}>
                                        {r.charAt(0).toUpperCase() + r.slice(1)}
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </View>

                        <View style={styles.modalActions}>
                            <TouchableOpacity style={styles.cancelBtn} onPress={() => setAddMemberModal(false)}>
                                <Text style={styles.cancelText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.primaryBtn, !addMemberEmail.trim() && styles.disabledBtn]}
                                onPress={handleAddMember}
                                disabled={!addMemberEmail.trim() || addingMember}
                            >
                                {addingMember ? (
                                    <ActivityIndicator size="small" color="#FFF" />
                                ) : (
                                    <>
                                        <Ionicons name="add" size={16} color="#FFF" />
                                        <Text style={styles.primaryBtnText}>Add</Text>
                                    </>
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>
        </View>
    );
}

