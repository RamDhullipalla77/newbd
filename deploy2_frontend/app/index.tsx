/**
 * Dashboard / Home Screen - List of Projects
 *
 * Users can create a new project and see existing ones.
 */
import React, { useEffect, useState, useCallback } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    FlatList,
    TextInput,
    Modal,
    ActivityIndicator,
    Platform,
    Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { projectApi, tokenStore, adminApi } from '../services/api';
import { Project } from '../types';
import { useBreakpoint } from '../hooks/useBreakpoint';
import { usePlatformLayout } from '../hooks/usePlatformLayout';
import { convertShadowStyles } from '../utils/shadow';

const PAGE_MAX_WIDTH = 1280;

type ProjectDeleteProgress = {
    drawingsPercent: number;
    dataPercent: number;
    phase: 'drawings' | 'data' | 'complete';
};

type DeletePhaseResponse = {
    phase: string;
    percent: number;
    deleted: number;
    total: number;
    done: boolean;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function DeleteProgressBars({ progress }: { progress: ProjectDeleteProgress }) {
    return (
        <View style={deleteProgressStyles.container}>
            <Text style={deleteProgressStyles.title}>Deleting project…</Text>
            <View style={deleteProgressStyles.row}>
                <Text style={deleteProgressStyles.label}>Drawings delete</Text>
                <Text style={deleteProgressStyles.pct}>{progress.drawingsPercent}%</Text>
            </View>
            <View style={deleteProgressStyles.track}>
                <View
                    style={[
                        deleteProgressStyles.fillDrawings,
                        { width: `${progress.drawingsPercent}%` },
                    ]}
                />
            </View>
            <View style={deleteProgressStyles.row}>
                <Text style={deleteProgressStyles.label}>Data delete</Text>
                <Text style={deleteProgressStyles.pct}>{progress.dataPercent}%</Text>
            </View>
            <View style={deleteProgressStyles.track}>
                <View
                    style={[
                        deleteProgressStyles.fillData,
                        { width: `${progress.dataPercent}%` },
                    ]}
                />
            </View>
        </View>
    );
}

const deleteProgressStyles = StyleSheet.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        gap: 8,
        paddingVertical: 4,
    },
    title: {
        fontSize: 13,
        fontWeight: '600',
        color: '#374151',
        marginBottom: 4,
    },
    row: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    label: {
        fontSize: 12,
        color: '#6B7280',
        fontWeight: '500',
    },
    pct: {
        fontSize: 12,
        fontWeight: '700',
        color: '#111827',
    },
    track: {
        height: 6,
        backgroundColor: '#E5E7EB',
        borderRadius: 3,
        overflow: 'hidden',
    },
    fillDrawings: {
        height: '100%',
        backgroundColor: '#3B82F6',
        borderRadius: 3,
    },
    fillData: {
        height: '100%',
        backgroundColor: '#22C55E',
        borderRadius: 3,
    },
});

export default function Dashboard() {
    const router = useRouter();
    const bp = useBreakpoint();
    const { isMobile: isNativeMobile } = usePlatformLayout();
    // Number of cards per row scales with breakpoint:
    //   mobile  → 1 column (full width)
    //   tablet  → 2 columns
    //   desktop → 2 columns
    //   large   → 3 columns
    const cardsPerRow = bp.isMobile ? 1 : bp.isLargeDesktop ? 3 : 2;
    const hp = bp.isMobile ? 12 : bp.isTablet ? 16 : 24;
    const [projects, setProjects] = useState<Project[]>([]);
    const [loading, setLoading] = useState(true);

    const totalAssets = projects.reduce((sum, p) => sum + (p.asset_count ?? 0), 0);
    const totalDrawings = projects.reduce((sum, p) => sum + (p.drawing_count ?? 0), 0);
    const [showModal, setShowModal] = useState(false);
    const [newName, setNewName] = useState('');
    const [newDesc, setNewDesc] = useState('');
    const [creating, setCreating] = useState(false);
    const [isAdmin, setIsAdmin] = useState(false);
    const [deleteProgressById, setDeleteProgressById] = useState<Record<string, ProjectDeleteProgress>>({});
    const showProjectManagementActions = isAdmin && !bp.isMobile && !bp.isTablet;

    const fetchProjects = useCallback(async () => {
        try {
            setLoading(true);
            const res = await projectApi.list();
            setProjects(res.data);
        } catch (err: any) {
            if (err?.response?.status !== 401) {
                console.error('Failed to fetch projects:', err);
            }
        } finally {
            setLoading(false);
        }
    }, []);

    const handleLogout = () => {
        tokenStore.clear();
        router.replace('/login');
    };

    useEffect(() => {
        fetchProjects();
        // Fetch current user role to show/hide Admin button
        adminApi.getMe().then((res) => setIsAdmin(res.data?.is_global_admin ?? false)).catch(() => {});
    }, [fetchProjects]);

    useEffect(() => {
        if (!showProjectManagementActions && showModal) {
            setShowModal(false);
        }
    }, [showProjectManagementActions, showModal]);

    const createProject = async () => {
        if (!newName.trim()) return;
        try {
            setCreating(true);
            const res = await projectApi.create(newName.trim(), newDesc.trim() || undefined);
            const newId = res?.data?.id;
            setNewName('');
            setNewDesc('');
            setShowModal(false);
            await fetchProjects();
            if (newId) router.push(`/project/${newId}/setup`);
        } catch (err) {
            console.error('Failed to create project:', err);
        } finally {
            setCreating(false);
        }
    };

    const executeProjectDelete = async (id: string) => {
        const setProgress = (patch: Partial<ProjectDeleteProgress>) => {
            setDeleteProgressById((prev) => ({
                ...prev,
                [id]: {
                    drawingsPercent: prev[id]?.drawingsPercent ?? 0,
                    dataPercent: prev[id]?.dataPercent ?? 0,
                    phase: prev[id]?.phase ?? 'drawings',
                    ...patch,
                },
            }));
        };

        setDeleteProgressById((prev) => ({
            ...prev,
            [id]: { drawingsPercent: 0, dataPercent: 0, phase: 'drawings' },
        }));

        const MAX_DELETE_STEPS = 5000;
        let drawingsInitialTotal: number | undefined;
        let lastDrawingsPercent = -1;
        setProgress({ phase: 'drawings', drawingsPercent: 0, dataPercent: 0 });
        for (let step = 0; ; step += 1) {
            if (step >= MAX_DELETE_STEPS) {
                throw new Error('Drawings delete timed out');
            }
            const res = await projectApi.deleteDrawingsStep(id, drawingsInitialTotal);
            const body = res.data as DeletePhaseResponse;
            if (drawingsInitialTotal === undefined) {
                drawingsInitialTotal = body.total;
            }
            setProgress({ phase: 'drawings', drawingsPercent: body.percent });
            if (body.done) break;
            if (body.percent === lastDrawingsPercent) {
                throw new Error('Drawings delete stalled');
            }
            lastDrawingsPercent = body.percent;
        }

        let dataInitialTotal: number | undefined;
        let lastDataPercent = -1;
        setProgress({ phase: 'data', dataPercent: 0 });
        for (let step = 0; ; step += 1) {
            if (step >= MAX_DELETE_STEPS) {
                throw new Error('Data delete timed out');
            }
            const res = await projectApi.deleteDataStep(id, dataInitialTotal);
            const body = res.data as DeletePhaseResponse;
            if (dataInitialTotal === undefined) {
                dataInitialTotal = body.total;
            }
            setProgress({ phase: 'data', dataPercent: body.percent });
            if (body.done) break;
            if (body.percent === lastDataPercent) {
                throw new Error('Data delete stalled');
            }
            lastDataPercent = body.percent;
        }

        await projectApi.deleteFinish(id);

        setProgress({ phase: 'complete', drawingsPercent: 100, dataPercent: 100 });
        await sleep(350);

        setProjects((prev) => prev.filter((p) => p.id !== id));
        setDeleteProgressById((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
        });
    };

    const handleDeleteProject = (id: string, name: string) => {
        if (deleteProgressById[id]) return;

        const confirmDelete = async () => {
            try {
                await executeProjectDelete(id);
            } catch (err) {
                console.error('Failed to delete project:', err);
                setDeleteProgressById((prev) => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                if (Platform.OS === 'web') {
                    window.alert('Failed to delete project');
                } else {
                    Alert.alert('Error', 'Failed to delete project');
                }
            }
        };

        if (Platform.OS === 'web') {
            if (window.confirm(`Are you sure you want to delete "${name}"? This action cannot be undone.`)) {
                confirmDelete();
            }
        } else {
            Alert.alert(
                'Delete Project',
                `Are you sure you want to delete "${name}"? This action cannot be undone.`,
                [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Delete', style: 'destructive', onPress: confirmDelete }
                ]
            );
        }
    };

    const renderNewProjectCard = () => (
        <TouchableOpacity
            style={[styles.newCard, isNativeMobile && styles.cardMobile]}
            onPress={() => setShowModal(true)}
            activeOpacity={0.8}
        >
            <View style={styles.cardAccent} />
            <View style={styles.newCardInner}>
                <View style={styles.cardTopRow}>
                    <View style={[styles.cardIcon, isNativeMobile && styles.cardIconMobile]}>
                        <Ionicons name="add" size={22} color="#0696D7" />
                    </View>
                    <View style={styles.cardInfo}>
                        <Text style={styles.newCardTitle}>New Project</Text>
                        <Text style={styles.newCardSubtitle}>Tap to create a new project</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color="#0696D7" />
                </View>
                <View style={[styles.cardFooter, isNativeMobile && styles.newCardFooterMobile]}>
                    <View style={[styles.newCardChips, isNativeMobile && styles.newCardChipsMobile]}>
                        <View style={[styles.newCardChip, isNativeMobile && styles.newCardChipMobile]}>
                            <Ionicons name="document-outline" size={14} color="#0696D7" />
                            <Text style={styles.newCardChipText}>Upload PDF</Text>
                        </View>
                        <View style={[styles.newCardChip, isNativeMobile && styles.newCardChipMobile]}>
                            <Ionicons name="grid-outline" size={14} color="#0696D7" />
                            <Text style={styles.newCardChipText}>Import Data</Text>
                        </View>
                    </View>
                </View>
            </View>
        </TouchableOpacity>
    );

    const renderItem = ({ item }: { item: Project }) => {
        const formattedDate = new Date(item.created_at).toLocaleDateString('en-GB');
        const deleteProgress = deleteProgressById[item.id];
        const isDeleting = Boolean(deleteProgress);

        return (
            <TouchableOpacity
                style={[
                    styles.card,
                    isNativeMobile && styles.cardMobile,
                    isDeleting && styles.cardDeleting,
                    cardsPerRow > 1 ? { flex: 1, marginHorizontal: 5 } : null,
                ]}
                onPress={() => {
                    if (!isDeleting) {
                        router.push(isNativeMobile ? `/project/${item.id}` : `/project/${item.id}/nav`);
                    }
                }}
                activeOpacity={isDeleting ? 1 : 0.85}
                disabled={isDeleting}
            >
                <View style={styles.cardAccent} />
                <View style={styles.cardInner}>
                    {isDeleting && deleteProgress ? (
                        <DeleteProgressBars progress={deleteProgress} />
                    ) : (
                        <>
                            <View style={styles.cardTopRow}>
                                <View style={[styles.cardIcon, isNativeMobile && styles.cardIconMobile]}>
                                    <Ionicons name="cube-outline" size={22} color="#0696D7" />
                                </View>
                                <View style={styles.cardInfo}>
                                    <Text style={styles.cardTitle} numberOfLines={2}>{item.name}</Text>
                                </View>
                                <View style={styles.cardActions}>
                                    {showProjectManagementActions && (
                                        <TouchableOpacity
                                            style={[styles.deleteBtn, isNativeMobile && styles.deleteBtnMobile]}
                                            onPress={(e) => {
                                                e.stopPropagation();
                                                handleDeleteProject(item.id, item.name);
                                            }}
                                        >
                                            <Ionicons name="trash-outline" size={18} color="#EF4444" />
                                        </TouchableOpacity>
                                    )}
                                    <Ionicons name="chevron-forward" size={18} color="#CBD5E1" />
                                </View>
                            </View>
                            <View style={[styles.cardFooter, isNativeMobile && styles.cardFooterMobile]}>
                                <View style={styles.cardBadges}>
                                    <View style={styles.statBadge}>
                                        <Ionicons name="layers-outline" size={12} color="#22C55E" />
                                        <Text style={styles.statBadgeText}>
                                            {(item.asset_count ?? 0).toLocaleString()} assets
                                        </Text>
                                    </View>
                                    <View style={styles.statBadge}>
                                        <Ionicons name="document-outline" size={12} color="#3B82F6" />
                                        <Text style={styles.statBadgeText}>
                                            {item.drawing_count ?? 0} drawings
                                        </Text>
                                    </View>
                                </View>
                                <Text style={[styles.dateText, isNativeMobile && styles.dateTextMobile]}>{formattedDate}</Text>
                            </View>
                        </>
                    )}
                </View>
            </TouchableOpacity>
        );
    };

    return (
        <View style={styles.container}>
            {/* Header */}
            <View style={[styles.header, isNativeMobile && styles.headerMobile]}>
              <View style={[styles.headerInner, { maxWidth: PAGE_MAX_WIDTH, paddingHorizontal: hp }]}>
                <View style={[styles.headerBrand, isNativeMobile && styles.headerBrandMobile]}>
                    <View style={[styles.headerLogoBox, isNativeMobile && styles.headerLogoBoxMobile]}>
                        <Ionicons name="cube" size={isNativeMobile ? 20 : 22} color="#FFFFFF" />
                    </View>
                    <View style={styles.headerBrandText}>
                        <Text style={[styles.headerTitle, isNativeMobile && styles.headerTitleMobile]} numberOfLines={1}>
                            King &amp; Moffatt
                        </Text>
                        {!isNativeMobile && (
                            <Text style={styles.headerSub}>Construction Asset Tracker</Text>
                        )}
                    </View>
                </View>
                <View style={styles.headerActions}>
                    {isAdmin && (
                        <TouchableOpacity
                            style={[styles.adminBtn, isNativeMobile && styles.headerIconBtn]}
                            onPress={() => router.push('/admin')}
                            accessibilityLabel="Admin"
                        >
                            <Ionicons name="shield-half-outline" size={16} color="#818CF8" />
                            {!isNativeMobile && <Text style={styles.adminBtnText}>Admin</Text>}
                        </TouchableOpacity>
                    )}
                    <TouchableOpacity
                        style={[styles.logoutBtn, isNativeMobile && styles.headerIconBtn]}
                        onPress={handleLogout}
                        accessibilityLabel="Logout"
                    >
                        <Ionicons name="log-out-outline" size={16} color="#9CA3AF" />
                        {!isNativeMobile && <Text style={styles.logoutBtnText}>Logout</Text>}
                    </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Global Stats Bar */}
            {!loading && (
                <View style={styles.statsBar}>
                    {isNativeMobile ? (
                        <View style={[styles.statsGrid, { paddingHorizontal: hp }]}>
                            <View style={styles.statCell}>
                                <View style={styles.statCellTop}>
                                    <Ionicons name="folder-outline" size={15} color="#0696D7" />
                                    <Text style={styles.statCellNum}>{projects.length}</Text>
                                </View>
                                <Text style={styles.statCellLabel}>Projects</Text>
                            </View>
                            <View style={styles.statCellDivider} />
                            <View style={styles.statCell}>
                                <View style={styles.statCellTop}>
                                    <Ionicons name="layers-outline" size={15} color="#22C55E" />
                                    <Text style={[styles.statCellNum, { color: '#15803D' }]}>
                                        {totalAssets.toLocaleString()}
                                    </Text>
                                </View>
                                <Text style={styles.statCellLabel}>Assets</Text>
                            </View>
                            <View style={styles.statCellDivider} />
                            <View style={styles.statCell}>
                                <View style={styles.statCellTop}>
                                    <Ionicons name="document-outline" size={15} color="#3B82F6" />
                                    <Text style={[styles.statCellNum, { color: '#1D4ED8' }]}>
                                        {totalDrawings.toLocaleString()}
                                    </Text>
                                </View>
                                <Text style={styles.statCellLabel}>Drawings</Text>
                            </View>
                        </View>
                    ) : (
                        <View style={{ width: '100%', maxWidth: PAGE_MAX_WIDTH, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', paddingHorizontal: hp }}>
                            <View style={styles.statBarItem}>
                                <Ionicons name="folder-outline" size={14} color="#0696D7" />
                                <Text style={styles.statBarNum}>{projects.length}</Text>
                                <Text style={styles.statBarLabel}>Projects</Text>
                            </View>
                            <View style={styles.statBarDivider} />
                            <View style={styles.statBarItem}>
                                <Ionicons name="layers-outline" size={14} color="#22C55E" />
                                <Text style={[styles.statBarNum, { color: '#15803D' }]}>{totalAssets.toLocaleString()}</Text>
                                <Text style={styles.statBarLabel}>Total Assets</Text>
                            </View>
                            <View style={styles.statBarDivider} />
                            <View style={styles.statBarItem}>
                                <Ionicons name="document-outline" size={14} color="#3B82F6" />
                                <Text style={[styles.statBarNum, { color: '#1D4ED8' }]}>{totalDrawings.toLocaleString()}</Text>
                                <Text style={styles.statBarLabel}>Total Drawings</Text>
                            </View>
                        </View>
                    )}
                </View>
            )}

            {/* Project List */}
            {loading ? (
                <View style={styles.center}>
                    <ActivityIndicator size="large" color="#818CF8" />
                    <Text style={styles.loadingText}>Loading projects...</Text>
                </View>
            ) : (
                <FlatList
                    key={`grid-${cardsPerRow}`}
                    data={projects}
                    keyExtractor={(item) => item.id}
                    renderItem={renderItem}
                    numColumns={cardsPerRow}
                    columnWrapperStyle={cardsPerRow > 1 ? { gap: 10, marginHorizontal: -5 } : undefined}
                    contentContainerStyle={[
                        styles.list,
                        isNativeMobile && styles.listMobile,
                        { width: '100%', maxWidth: PAGE_MAX_WIDTH, alignSelf: 'center', paddingHorizontal: hp },
                    ]}
                    ListHeaderComponent={
                        isNativeMobile && projects.length > 0
                            ? () => <Text style={styles.sectionTitle}>Your Projects</Text>
                            : undefined
                    }
                    ListFooterComponent={() =>
                        showProjectManagementActions ? (
                            <View style={styles.listFooter}>
                                {renderNewProjectCard()}
                            </View>
                        ) : null
                    }
                    showsVerticalScrollIndicator={false}
                />
            )}

            {/* Create Project Modal */}
            <Modal
                visible={showProjectManagementActions && showModal}
                transparent
                animationType="fade"
                onRequestClose={() => setShowModal(false)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>Create New Project</Text>

                        <Text style={styles.inputLabel}>Project Name *</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="e.g. Building A - Level 1"
                            placeholderTextColor="#AAAAAA"
                            value={newName}
                            onChangeText={setNewName}
                        />

                        <Text style={styles.inputLabel}>Description</Text>
                        <TextInput
                            style={[styles.input, { height: 80 }]}
                            placeholder="Optional description..."
                            placeholderTextColor="#AAAAAA"
                            value={newDesc}
                            onChangeText={setNewDesc}
                            multiline
                        />

                        <View style={styles.modalActions}>
                            <TouchableOpacity
                                style={styles.cancelBtn}
                                onPress={() => setShowModal(false)}
                            >
                                <Text style={styles.cancelText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.createBtn, !newName.trim() && styles.disabledBtn]}
                                onPress={createProject}
                                disabled={!newName.trim() || creating}
                            >
                                {creating ? (
                                    <ActivityIndicator size="small" color="#FFF" />
                                ) : (
                                    <Text style={styles.createText}>Create</Text>
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create(convertShadowStyles({
    container: {
        flex: 1,
        backgroundColor: '#F1F5F9',
    },
    header: {
        paddingTop: Platform.OS === 'ios' ? 56 : 36,
        paddingBottom: 16,
        backgroundColor: '#1A1A1A',
    },
    headerMobile: {
        paddingTop: Platform.OS === 'ios' ? 52 : 32,
        paddingBottom: 12,
    },
    headerInner: {
        width: '100%',
        alignSelf: 'center',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 10,
    },
    headerBrand: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    headerBrandMobile: {
        flex: 1,
        minWidth: 0,
        gap: 10,
    },
    headerBrandText: {
        flex: 1,
        minWidth: 0,
    },
    headerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexShrink: 0,
    },
    headerLogoBox: {
        width: 38,
        height: 38,
        borderRadius: 4,
        backgroundColor: '#0696D7',
        justifyContent: 'center',
        alignItems: 'center',
    },
    headerLogoBoxMobile: {
        width: 34,
        height: 34,
    },
    headerTitle: {
        fontSize: 20,
        fontWeight: '700',
        color: '#FFFFFF',
        letterSpacing: -0.4,
    },
    headerTitleMobile: {
        fontSize: 16,
    },
    headerSub: {
        fontSize: 11,
        color: '#A0ADB8',
        marginTop: 1,
        fontWeight: '500',
    },
    headerIconBtn: {
        width: 38,
        height: 38,
        paddingHorizontal: 0,
        paddingVertical: 0,
        justifyContent: 'center',
        alignItems: 'center',
    },
    statsBar: {
        paddingVertical: 10,
        backgroundColor: '#FFFFFF',
        borderBottomWidth: 1,
        borderBottomColor: '#E8E8E8',
    },
    statsGrid: {
        flexDirection: 'row',
        alignItems: 'stretch',
        paddingVertical: 4,
    },
    statCell: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 6,
        gap: 4,
    },
    statCellTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    statCellNum: {
        fontSize: 16,
        fontWeight: '800',
        color: '#0696D7',
        letterSpacing: -0.3,
    },
    statCellLabel: {
        fontSize: 11,
        color: '#64748B',
        fontWeight: '600',
    },
    statCellDivider: {
        width: 1,
        alignSelf: 'stretch',
        marginVertical: 6,
        backgroundColor: '#E2E8F0',
    },
    statBarItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
    },
    statBarNum: {
        fontSize: 14,
        fontWeight: '700',
        color: '#0696D7',
        letterSpacing: -0.3,
    },
    statBarLabel: {
        fontSize: 13,
        color: '#555555',
        fontWeight: '500',
    },
    statBarDivider: {
        width: 1,
        height: 18,
        backgroundColor: '#E0E0E0',
    },
    addBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#0696D7',
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: 3,
        gap: 7,
    },
    addBtnText: {
        color: '#FFFFFF',
        fontWeight: '700',
        fontSize: 13,
    },
    adminBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderWidth: 1,
        borderColor: '#312E81',
        backgroundColor: '#1E1B4B',
        borderRadius: 6,
        paddingHorizontal: 12,
        paddingVertical: 7,
    },
    adminBtnText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#818CF8',
    },
    logoutBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderWidth: 1,
        borderColor: '#374151',
        borderRadius: 6,
        paddingHorizontal: 12,
        paddingVertical: 7,
    },
    logoutBtnText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#9CA3AF',
    },
    list: {
        padding: 20,
        paddingTop: 16,
        gap: 10,
    },
    listMobile: {
        paddingTop: 12,
        paddingBottom: 24,
        gap: 12,
    },
    listFooter: {
        flexGrow: 0,
    },
    sectionTitle: {
        fontSize: 12,
        fontWeight: '800',
        color: '#64748B',
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginBottom: 8,
    },
    sectionTitleSpaced: {
        marginTop: 8,
    },
    card: {
        flexDirection: 'row',
        backgroundColor: '#FFFFFF',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#E5E7EB',
        overflow: 'hidden',
        marginBottom: 10,
    },
    cardMobile: {
        borderRadius: 12,
        marginBottom: 0,
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.06,
        shadowRadius: 8,
        elevation: 2,
    },
    cardDeleting: {
        backgroundColor: '#FAFAFA',
        borderColor: '#D1D5DB',
    },
    newCard: {
        flexDirection: 'row',
        backgroundColor: '#F0F9FF',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#E5E7EB',
        overflow: 'hidden',
        marginTop: 4,
        flexGrow: 0,
        alignSelf: 'stretch',
    },
    cardAccent: {
        width: 5,
        backgroundColor: '#0696D7',
    },
    cardInner: {
        flex: 1,
        paddingVertical: 14,
        paddingHorizontal: 14,
    },
    newCardInner: {
        flexGrow: 0,
        flexShrink: 0,
        paddingVertical: 14,
        paddingHorizontal: 14,
    },
    cardTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    cardIcon: {
        width: 44,
        height: 44,
        borderRadius: 6,
        backgroundColor: '#E8F4FB',
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#C2E4F5',
    },
    cardIconMobile: {
        width: 40,
        height: 40,
        borderRadius: 10,
    },
    cardInfo: {
        flex: 1,
        minWidth: 0,
    },
    cardTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#111827',
        letterSpacing: -0.2,
    },
    cardActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    deleteBtn: {
        padding: 6,
    },
    deleteBtnMobile: {
        width: 36,
        height: 36,
        borderRadius: 8,
        backgroundColor: '#FEF2F2',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 0,
    },
    newCardTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#0696D7',
        letterSpacing: -0.2,
    },
    newCardSubtitle: {
        fontSize: 12,
        color: '#6B7280',
        marginTop: 2,
    },
    cardFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 12,
        paddingTop: 12,
        borderTopWidth: 1,
        borderTopColor: '#F1F5F9',
    },
    cardFooterMobile: {
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 8,
    },
    newCardFooterMobile: {
        marginTop: 10,
        paddingTop: 10,
    },
    cardBadges: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        flex: 1,
    },
    statBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: '#F3F4F6',
        borderRadius: 12,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    statBadgeText: {
        fontSize: 12,
        color: '#6B7280',
        fontWeight: '500',
    },
    newCardChips: {
        flexDirection: 'row',
        gap: 8,
    },
    newCardChipsMobile: {
        flexDirection: 'column',
        width: '100%',
        gap: 8,
    },
    newCardChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        borderWidth: 1,
        borderColor: '#BAE6FD',
        borderRadius: 6,
        paddingHorizontal: 12,
        paddingVertical: 6,
        backgroundColor: '#FFFFFF',
    },
    newCardChipMobile: {
        justifyContent: 'center',
        paddingVertical: 10,
        borderRadius: 8,
    },
    newCardChipText: {
        fontSize: 12,
        color: '#0696D7',
        fontWeight: '600',
    },
    dateText: {
        fontSize: 12,
        color: '#9CA3AF',
        fontWeight: '500',
        marginLeft: 8,
    },
    dateTextMobile: {
        marginLeft: 0,
    },
    center: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 40,
        backgroundColor: '#F1F5F9',
    },
    loadingText: {
        color: '#666666',
        marginTop: 16,
        fontSize: 14,
        fontWeight: '500',
    },
    emptyTitle: {
        fontSize: 20,
        fontWeight: '700',
        color: '#1A1A1A',
        marginTop: 20,
        letterSpacing: -0.3,
    },
    emptyDesc: {
        fontSize: 13,
        color: '#666666',
        textAlign: 'center',
        marginTop: 8,
        lineHeight: 20,
        maxWidth: 280,
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.5)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    modalContent: {
        backgroundColor: '#FFFFFF',
        borderRadius: 4,
        padding: 0,
        width: '100%',
        maxWidth: 460,
        overflow: 'hidden',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.2,
        shadowRadius: 20,
        elevation: 12,
    },
    modalTitle: {
        fontSize: 16,
        fontWeight: '700',
        color: '#FFFFFF',
        backgroundColor: '#1A1A1A',
        paddingHorizontal: 24,
        paddingVertical: 16,
    },
    inputLabel: {
        fontSize: 11,
        fontWeight: '700',
        color: '#0696D7',
        marginBottom: 6,
        marginTop: 16,
        marginHorizontal: 24,
        textTransform: 'uppercase',
        letterSpacing: 0.8,
    },
    input: {
        backgroundColor: '#FAFAFA',
        borderWidth: 1,
        borderColor: '#D4D4D4',
        borderRadius: 3,
        padding: 12,
        fontSize: 14,
        color: '#1A1A1A',
        marginHorizontal: 24,
    },
    modalActions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 10,
        padding: 20,
        paddingHorizontal: 24,
        borderTopWidth: 1,
        borderTopColor: '#E0E0E0',
        backgroundColor: '#F5F5F5',
        marginTop: 16,
    },
    cancelBtn: {
        paddingHorizontal: 18,
        paddingVertical: 9,
        borderRadius: 3,
        borderWidth: 1,
        borderColor: '#D4D4D4',
        backgroundColor: '#FFFFFF',
    },
    cancelText: {
        color: '#555555',
        fontWeight: '600',
        fontSize: 13,
    },
    createBtn: {
        backgroundColor: '#0696D7',
        paddingHorizontal: 22,
        paddingVertical: 9,
        borderRadius: 3,
        minWidth: 90,
        alignItems: 'center',
    },
    createText: {
        color: '#FFFFFF',
        fontWeight: '700',
        fontSize: 13,
    },
    disabledBtn: {
        opacity: 0.45,
    },
}));
