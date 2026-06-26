// ─────────────────────────────────────────────
//  ProjectSettingsModal — Workspace settings
// ─────────────────────────────────────────────
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, TextInput, Platform, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { wStyles } from '../styles';
import { Asset, ColumnMapping, Drawing, PreviewData } from '@/types/index';
import { assetApi, projectApi, uploadApi } from '@/services/api';
import { ColumnMappingWizard } from '../wizard/ColumnMappingWizard';

export function ProjectSettingsModal({
    mapping,
    projectId,
    localAssets,
    onSave,
    onClose,
    onColorsUpdate,
    projectName,
    onProjectRenamed,
}: {
    mapping: ColumnMapping | null;
    projectId: string;
    localAssets: Asset[];
    onSave: (newOrder: string[]) => void;
    onClose: () => void;
    onColorsUpdate?: (colors: Record<string, string>) => void;
    projectName?: string;
    onProjectRenamed?: (newName: string) => void;
}) {
    const hasMapping = !!mapping;
    const [selectedModule, setSelectedModule] = useState<'none' | 'hierarchy' | 'statusColors' | 'uploads' | 'rename'>(hasMapping ? 'none' : 'uploads');
    const [order, setOrder] = useState<string[]>(mapping?.hierarchy_columns || []);
    const allCols = mapping?.all_columns || [];
    const statusCols = mapping?.status_columns || [];
    const [statusColors, setStatusColors] = useState<Record<string, string>>(mapping?.status_colors || {});
    const [savingColors, setSavingColors] = useState(false);

    // Rename
    const [renameName, setRenameName] = useState(projectName || '');
    const [renameDesc, setRenameDesc] = useState('');
    const [savingRename, setSavingRename] = useState(false);
    const [renameError, setRenameError] = useState('');

    // Sync rename field when projectName prop changes
    useEffect(() => { setRenameName(projectName || ''); }, [projectName]);

    const handleRename = async () => {
        const trimmed = renameName.trim();
        if (!trimmed) { setRenameError('Project name cannot be empty'); return; }
        setRenameError('');
        setSavingRename(true);
        try {
            await projectApi.update(projectId, { name: trimmed, description: renameDesc.trim() || undefined });
            onProjectRenamed?.(trimmed);
            setSelectedModule('none');
        } catch (err: any) {
            const msg = err?.response?.data?.detail || err?.message || 'Save failed';
            setRenameError(String(msg));
        } finally {
            setSavingRename(false);
        }
    };

    // Uploads/Data
    const [uploading, setUploading] = useState(false);
    const [drawings, setDrawings] = useState<Drawing[]>([]);
    const [previewData, setPreviewData] = useState<PreviewData | null>(null);
    const [showWizard, setShowWizard] = useState(false);

    type UploadProgress = {
        label: string;
        stepLabel: string;
        indeterminate: boolean;
        done?: number;
        total?: number;
        complete: boolean;
        summaryLabel?: string;
        warningNote?: string;
    };
    const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);

    const PALETTE = useMemo(
        () => ['#22C55E', '#3B82F6', '#F59E0B', '#A855F7', '#EC4899', '#14B8A6', '#EF4444', '#64748B', '#0EA5E9'],
        []
    );

    useEffect(() => {
        // keep local state in sync if mapping changes
        setStatusColors(mapping?.status_colors || {});
        setOrder(mapping?.hierarchy_columns || []);
        // If no mapping yet, default to uploads screen so user can import data.
        if (!mapping) setSelectedModule('uploads');
    }, [mapping?.status_colors, mapping?.hierarchy_columns]);

    useEffect(() => {
        if (selectedModule !== 'uploads') return;
        let active = true;
        uploadApi.getDrawings(projectId)
            .then((res) => { if (active) setDrawings(res.data || []); })
            .catch(() => { if (active) setDrawings([]); });
        return () => { active = false; };
    }, [selectedModule, projectId]);

    const alertMsg = (msg: string) => {
        if (Platform.OS === 'web') window.alert(msg);
        else Alert.alert('Notice', msg);
    };

    const confirmMsg = async (msg: string) => {
        if (Platform.OS === 'web') return window.confirm(msg);
        return await new Promise<boolean>((resolve) => {
            Alert.alert('Confirm', msg, [
                { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                { text: 'OK', style: 'destructive', onPress: () => resolve(true) },
            ]);
        });
    };

    const triggerPdfUpload = async () => {
        if (Platform.OS !== 'web') {
            alertMsg('Drawing upload is currently supported on web here.');
            return;
        }
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.pdf';
        (input as any).multiple = true;
        input.onchange = async (e: any) => {
            const fs = Array.from(e.target.files || []) as File[];
            if (fs.length === 0) return;
            setUploading(true);
            setUploadProgress({
                label: 'Uploading Drawing…',
                stepLabel: `Rendering ${fs.length > 1 ? `${fs.length} PDFs` : 'PDF'} → uploading pages…`,
                indeterminate: true,
                complete: false,
            });
            try {
                const res = fs.length > 1
                    ? await uploadApi.drawingMulti(projectId, fs)
                    : await uploadApi.drawing(projectId, fs[0]);
                const pages: Drawing[] = Array.isArray(res.data) ? res.data : [res.data];
                setDrawings((prev) => [...prev, ...pages]);

                // Pixel-map each page with per-page progress
                setUploadProgress({
                    label: 'Mapping Positions…',
                    stepLabel: '',
                    indeterminate: false,
                    done: 0,
                    total: pages.length,
                    complete: false,
                });
                for (let i = 0; i < pages.length; i++) {
                    await assetApi.pixelMap(projectId, pages[i].id).catch(() => { });
                    setUploadProgress(prev => prev ? { ...prev, done: i + 1, stepLabel: `Page ${i + 1} of ${pages.length}` } : null);
                }

                setUploadProgress({
                    label: 'Upload Complete',
                    stepLabel: '',
                    indeterminate: false,
                    done: pages.length,
                    total: pages.length,
                    complete: true,
                    summaryLabel: `${pages.length} page${pages.length === 1 ? '' : 's'} added (${drawings.length + pages.length} total)`,
                });
            } catch (err: any) {
                setUploadProgress(null);
                const msg = err?.response?.data?.detail || err?.message || 'Upload failed';
                alertMsg(String(msg));
            } finally {
                setUploading(false);
            }
        };
        input.click();
    };

    const triggerDataUpload = async () => {
        // Backend confirm replaces mapping + deletes existing assets; be explicit.
        const ok = await confirmMsg(
            'Re-uploading data will REPLACE the dataset: it deletes existing assets and overwrites the column mapping. Continue?'
        );
        if (!ok) return;

        if (Platform.OS !== 'web') {
            alertMsg('Data upload is currently supported on web here.');
            return;
        }
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xlsx,.xls,.csv';
        input.onchange = async (e: any) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                setUploading(true);
                const res = await uploadApi.preview(projectId, file);
                setPreviewData(res.data);
                setShowWizard(true);
            } catch (err: any) {
                const msg = err?.response?.data?.detail || err?.message || 'Upload failed';
                alertMsg(String(msg));
            } finally {
                setUploading(false);
            }
        };
        input.click();
    };

    const handleWizardConfirm = async (wizardMapping: any) => {
        if (!previewData) return;
        setShowWizard(false);
        setUploading(true);

        // ── Phase 1: parse + prepare ──────────────────────────────────────
        setUploadProgress({
            label: 'Preparing Import…',
            stepLabel: 'Parsing file and setting up column mapping…',
            indeterminate: true,
            complete: false,
        });

        let jobId = '';
        let totalRows = 0;
        let rowsInFile = 0;
        let parseWarnings: string[] = [];

        try {
            const prepRes = await uploadApi.confirmPrepare(projectId, {
                file_id: previewData.file_id,
                ...wizardMapping,
            });
            jobId = prepRes.data.job_id;
            totalRows = prepRes.data.total_rows ?? 0;
            rowsInFile = prepRes.data.rows_in_file ?? totalRows;
            parseWarnings = prepRes.data.warnings ?? [];
        } catch (err: any) {
            setUploadProgress(null);
            setUploading(false);
            const msg = err?.response?.data?.detail || err?.message || 'Prepare failed';
            alertMsg(String(msg));
            return;
        }

        // ── Phase 2: chunked insert ───────────────────────────────────────
        const CHUNK = 200;
        let inserted = 0;
        setUploadProgress({
            label: 'Importing Data…',
            stepLabel: '',
            indeterminate: false,
            done: 0,
            total: totalRows,
            complete: false,
        });

        try {
            let offset = 0;
            while (offset < totalRows) {
                const chunkRes = await uploadApi.confirmChunk(projectId, jobId, offset, CHUNK);
                inserted += chunkRes.data.inserted ?? 0;
                offset = chunkRes.data.offset ?? (offset + CHUNK);
                setUploadProgress(prev => prev ? { ...prev, done: inserted, total: totalRows } : null);
                if (chunkRes.data.is_last) break;
            }
        } catch (err: any) {
            setUploadProgress(null);
            setUploading(false);
            const msg = err?.response?.data?.detail || err?.message || 'Import failed';
            alertMsg(String(msg));
            return;
        }

        // ── Phase 3: pixel-map drawings ───────────────────────────────────
        setPreviewData(null);
        const dRes = await uploadApi.getDrawings(projectId).catch(() => ({ data: [] }));
        const ds = dRes.data || [];
        setDrawings(ds);

        if (ds.length > 0) {
            setUploadProgress(prev => prev ? {
                ...prev,
                label: 'Mapping Positions…',
                stepLabel: `0 of ${ds.length} drawings`,
                indeterminate: false,
                done: 0,
                total: ds.length,
            } : null);
            for (let i = 0; i < ds.length; i++) {
                await assetApi.pixelMap(projectId, ds[i].id).catch(() => { });
                setUploadProgress(prev => prev ? { ...prev, done: i + 1, stepLabel: `${i + 1} of ${ds.length} drawings` } : null);
            }
        }

        // ── Complete ──────────────────────────────────────────────────────
        const skipped = rowsInFile - inserted;
        const dupCount = parseWarnings.filter(w => w.includes('duplicate')).length;
        const emptyCount = parseWarnings.filter(w => w.includes('no value')).length;
        const summaryLabel = rowsInFile > 0 && rowsInFile !== inserted
            ? `${inserted.toLocaleString()} of ${rowsInFile.toLocaleString()} rows imported`
            : `${inserted.toLocaleString()} rows imported`;
        let warningNote: string | undefined;
        if (skipped > 0) {
            const parts: string[] = [];
            if (dupCount > 0) parts.push(`${dupCount} duplicate ID${dupCount > 1 ? 's' : ''}`);
            if (emptyCount > 0) parts.push(`${emptyCount} empty ID${emptyCount > 1 ? 's' : ''}`);
            warningNote = `${skipped} row${skipped > 1 ? 's' : ''} skipped — ${parts.join(' · ') || 'check your ID column'}`;
        }

        setUploadProgress({
            label: 'Import Complete',
            stepLabel: '',
            indeterminate: false,
            done: inserted,
            total: totalRows,
            complete: true,
            summaryLabel,
            warningNote,
        });
        setUploading(false);
    };

    const normalizeHex = (v: string) => {
        let s = (v || '').trim();
        if (!s) return '';
        if (!s.startsWith('#')) s = `#${s}`;
        // allow short or long hex; basic validation
        const ok = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s);
        return ok ? s.toUpperCase() : (v || '');
    };

    const saveStatusColors = async () => {
        try {
            setSavingColors(true);
            // Only keep colors for active status columns
            const filtered: Record<string, string> = {};
            for (const col of statusCols) {
                const c = statusColors[col];
                const norm = normalizeHex(c);
                if (typeof norm === 'string' && norm.startsWith('#') && /^#([0-9A-F]{3}|[0-9A-F]{6})$/.test(norm)) {
                    filtered[col] = norm;
                }
            }
            await assetApi.updateStatusColors(projectId, filtered);
            setStatusColors(filtered);
            onColorsUpdate?.(filtered);
            setSelectedModule('none');
        } finally {
            setSavingColors(false);
        }
    };

    const moveUp = (idx: number) => {
        if (idx === 0) return;
        const copy = [...order];
        [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
        setOrder(copy);
    };

    const moveDown = (idx: number) => {
        if (idx >= order.length - 1) return;
        const copy = [...order];
        [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
        setOrder(copy);
    };

    return (
        <View style={wStyles.overlay}>
            {/* Full-screen wizard overlay (do not nest inside settings card) */}
            {showWizard && previewData && (
                <ColumnMappingWizard
                    preview={previewData}
                    onConfirm={handleWizardConfirm}
                    onCancel={() => { setShowWizard(false); setPreviewData(null); }}
                    drawings={drawings}
                    projectId={projectId}
                />
            )}

            <View style={[wStyles.modal, { maxWidth: selectedModule === 'none' ? 440 : 540 }]}>
                <View style={[wStyles.header, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }]}>
                    <View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            {selectedModule !== 'none' && (
                                <TouchableOpacity onPress={() => setSelectedModule('none')}>
                                    <Ionicons name="arrow-back" size={20} color="#64748B" />
                                </TouchableOpacity>
                            )}
                            <Text style={wStyles.title}>
                                {selectedModule === 'none'
                                    ? 'Settings'
                                    : selectedModule === 'hierarchy'
                                        ? 'Hierarchy Config'
                                        : selectedModule === 'statusColors'
                                            ? 'Status Colors'
                                            : selectedModule === 'rename'
                                                ? 'Rename Project'
                                                : 'Uploads & Data'}
                            </Text>
                        </View>
                        <Text style={[wStyles.subtitle, { marginTop: 4, marginLeft: selectedModule !== 'none' ? 28 : 0 }]}>
                            {selectedModule === 'none'
                                ? 'Select a module to configure'
                                : selectedModule === 'hierarchy'
                                    ? 'Reorder or add / remove hierarchy levels'
                                    : selectedModule === 'statusColors'
                                        ? 'Choose colors for each status stage'
                                        : selectedModule === 'rename'
                                            ? 'Change the project name or description'
                                            : 'Upload drawings and manage the dataset'}
                        </Text>
                    </View>
                    <TouchableOpacity onPress={onClose}>
                        <Ionicons name="close" size={24} color="#94A3B8" />
                    </TouchableOpacity>
                </View>

                {selectedModule === 'none' ? (
                    <View style={{ padding: 24, gap: 16 }}>
                        {!hasMapping && (
                            <View style={{ backgroundColor: '#FFFBEB', borderRadius: 10, borderWidth: 1, borderColor: '#FDE68A', padding: 12 }}>
                                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                                    <Ionicons name="information-circle-outline" size={18} color="#D97706" />
                                    <Text style={{ flex: 1, color: '#92400E', fontWeight: '700', fontSize: 12, lineHeight: 18 }}>
                                        No dataset uploaded yet. Use “Uploads & Data” to import Excel/CSV and configure mapping.
                                    </Text>
                                </View>
                            </View>
                        )}
                        {/* Rename */}
                        <TouchableOpacity
                            style={{ padding: 20, backgroundColor: '#F8FAFC', borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', flexDirection: 'row', alignItems: 'center', gap: 16 }}
                            onPress={() => { setRenameName(projectName || ''); setRenameDesc(''); setRenameError(''); setSelectedModule('rename'); }}
                        >
                            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#F0FDF4', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#BBF7D0' }}>
                                <Ionicons name="pencil-outline" size={22} color="#16A34A" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 16, fontWeight: '600', color: '#1E293B', marginBottom: 4 }}>Rename Project</Text>
                                <Text style={{ fontSize: 13, color: '#64748B' }}>Edit project name or description.</Text>
                            </View>
                            <Ionicons name="chevron-forward" size={20} color="#94A3B8" />
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={{ padding: 20, backgroundColor: '#F8FAFC', borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', flexDirection: 'row', alignItems: 'center', gap: 16 }}
                            onPress={() => setSelectedModule('hierarchy')}
                            disabled={!hasMapping}
                        >
                            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#E0E7FF', alignItems: 'center', justifyContent: 'center' }}>
                                <Ionicons name="git-branch-outline" size={24} color="#4F46E5" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 16, fontWeight: '600', color: '#1E293B', marginBottom: 4 }}>Hierarchy</Text>
                                <Text style={{ fontSize: 13, color: '#64748B' }}>Configure tree levels and columns.</Text>
                            </View>
                            <Ionicons name="chevron-forward" size={20} color="#94A3B8" />
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={{ padding: 20, backgroundColor: '#F8FAFC', borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', flexDirection: 'row', alignItems: 'center', gap: 16 }}
                            onPress={() => setSelectedModule('statusColors')}
                            disabled={!hasMapping}
                        >
                            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#E8F4FB', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#C2E4F5' }}>
                                <Ionicons name="color-palette-outline" size={22} color="#0696D7" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 16, fontWeight: '600', color: '#1E293B', marginBottom: 4 }}>Status Colors</Text>
                                <Text style={{ fontSize: 13, color: '#64748B' }}>Set stage colors for tracking.</Text>
                            </View>
                            <Ionicons name="chevron-forward" size={20} color="#94A3B8" />
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={{ padding: 20, backgroundColor: '#F8FAFC', borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', flexDirection: 'row', alignItems: 'center', gap: 16 }}
                            onPress={() => setSelectedModule('uploads')}
                        >
                            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFF7ED', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#FDBA74' }}>
                                <Ionicons name="cloud-upload-outline" size={22} color="#C2410C" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 16, fontWeight: '600', color: '#1E293B', marginBottom: 4 }}>Uploads &amp; Data</Text>
                                <Text style={{ fontSize: 13, color: '#64748B' }}>Upload drawings or re-import the dataset.</Text>
                            </View>
                            <Ionicons name="chevron-forward" size={20} color="#94A3B8" />
                        </TouchableOpacity>
                    </View>
                ) : selectedModule === 'rename' ? (
                    <View style={{ padding: 24, gap: 16 }}>
                        <View>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
                                Project Name *
                            </Text>
                            <TextInput
                                value={renameName}
                                onChangeText={(t) => { setRenameName(t); setRenameError(''); }}
                                placeholder="Enter project name"
                                placeholderTextColor="#94A3B8"
                                style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: renameError ? '#EF4444' : '#E2E8F0', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: '#1E293B' }}
                                autoFocus
                            />
                            {!!renameError && (
                                <Text style={{ marginTop: 4, fontSize: 12, color: '#EF4444' }}>{renameError}</Text>
                            )}
                        </View>
                        <View>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
                                Description (optional)
                            </Text>
                            <TextInput
                                value={renameDesc}
                                onChangeText={setRenameDesc}
                                placeholder="Short description…"
                                placeholderTextColor="#94A3B8"
                                multiline
                                numberOfLines={3}
                                style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#1E293B', minHeight: 72, textAlignVertical: 'top' }}
                            />
                        </View>
                        <TouchableOpacity
                            disabled={savingRename || !renameName.trim()}
                            onPress={handleRename}
                            style={{
                                flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
                                backgroundColor: savingRename || !renameName.trim() ? '#E2E8F0' : '#16A34A',
                                borderRadius: 8, paddingVertical: 13,
                                opacity: savingRename || !renameName.trim() ? 0.6 : 1,
                            }}
                        >
                            {savingRename
                                ? <ActivityIndicator size="small" color="#FFF" />
                                : <Ionicons name="checkmark" size={18} color="#FFF" />}
                            <Text style={{ fontSize: 15, fontWeight: '700', color: '#FFF' }}>
                                {savingRename ? 'Saving…' : 'Save'}
                            </Text>
                        </TouchableOpacity>
                    </View>
                ) : selectedModule === 'hierarchy' ? (
                    <ScrollView style={wStyles.body}>
                        <Text style={wStyles.sectionLabel}>Current Hierarchy (top → bottom)</Text>
                        {order.map((col, idx) => (
                            <View key={col} style={wStyles.orderItem}>
                                <Text style={wStyles.orderNum}>{idx + 1}</Text>
                                <Text style={wStyles.orderLabel}>{col}</Text>
                                <View style={{ flexDirection: 'row', gap: 4 }}>
                                    <TouchableOpacity onPress={() => moveUp(idx)}>
                                        <Ionicons name="arrow-up" size={16} color="#4F46E5" />
                                    </TouchableOpacity>
                                    <TouchableOpacity onPress={() => moveDown(idx)}>
                                        <Ionicons name="arrow-down" size={16} color="#4F46E5" />
                                    </TouchableOpacity>
                                    <TouchableOpacity onPress={() => setOrder(order.filter(c => c !== col))}>
                                        <Ionicons name="close-circle" size={16} color="#EF4444" />
                                    </TouchableOpacity>
                                </View>
                            </View>
                        ))}
                        <Text style={[wStyles.sectionLabel, { marginTop: 16 }]}>Available Columns (tap to add)</Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            {allCols.filter(c => !order.includes(c)).map(col => (
                                <TouchableOpacity key={col} style={wStyles.colChip} onPress={() => setOrder([...order, col])}>
                                    <Text style={wStyles.colChipText}>{col}</Text>
                                    <Ionicons name="add-circle" size={14} color="#4F46E5" />
                                </TouchableOpacity>
                            ))}
                        </View>
                    </ScrollView>
                ) : selectedModule === 'statusColors' ? (
                    <ScrollView style={wStyles.body}>
                        <Text style={wStyles.sectionLabel}>Status columns</Text>
                        {statusCols.length === 0 ? (
                            <View style={{ paddingVertical: 18 }}>
                                <Text style={{ color: '#64748B' }}>No status columns configured yet.</Text>
                            </View>
                        ) : (
                            statusCols.map((col) => {
                                const current = statusColors[col] || '';
                                const normalized = normalizeHex(current);
                                const display = typeof normalized === 'string' ? normalized : current;
                                const swatch = /^#([0-9A-F]{3}|[0-9A-F]{6})$/.test(display) ? display : '#CBD5E1';
                                return (
                                    <View key={col} style={{ marginBottom: 14, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 8, backgroundColor: '#FFFFFF', padding: 14 }}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                            <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: swatch, borderWidth: 1, borderColor: '#CBD5E1' }} />
                                            <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', color: '#1E293B' }} numberOfLines={1}>
                                                {col}
                                            </Text>
                                            {Platform.OS === 'web' && (
                                                <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '600' }}>{display || '—'}</Text>
                                            )}
                                        </View>

                                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                                            {PALETTE.map((c) => (
                                                <TouchableOpacity
                                                    key={c}
                                                    onPress={() => setStatusColors((p) => ({ ...p, [col]: c }))}
                                                    style={{
                                                        width: 26,
                                                        height: 26,
                                                        borderRadius: 6,
                                                        backgroundColor: c,
                                                        borderWidth: (statusColors[col] || '').toUpperCase() === c ? 3 : 1,
                                                        borderColor: (statusColors[col] || '').toUpperCase() === c ? '#0F172A' : '#CBD5E1',
                                                    }}
                                                />
                                            ))}
                                            <View style={{ flex: 1 }} />
                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 190 }}>
                                                <Text style={{ fontSize: 12, color: '#64748B', fontWeight: '700' }}>Hex</Text>
                                                <TextInput
                                                    value={String(current)}
                                                    onChangeText={(v) => setStatusColors((p) => ({ ...p, [col]: v }))}
                                                    placeholder="#22C55E"
                                                    placeholderTextColor="#94A3B8"
                                                    autoCapitalize="characters"
                                                    autoCorrect={false}
                                                    style={{
                                                        flex: 1,
                                                        borderWidth: 1,
                                                        borderColor: '#D4D4D4',
                                                        borderRadius: 6,
                                                        paddingVertical: 8,
                                                        paddingHorizontal: 10,
                                                        fontSize: 12,
                                                        color: '#1A1A1A',
                                                        backgroundColor: '#FAFAFA',
                                                    }}
                                                />
                                                <TouchableOpacity onPress={() => setStatusColors((p) => ({ ...p, [col]: '' }))}>
                                                    <Ionicons name="close-circle" size={18} color="#94A3B8" />
                                                </TouchableOpacity>
                                            </View>
                                        </View>
                                    </View>
                                );
                            })
                        )}
                    </ScrollView>
                ) : selectedModule === 'uploads' ? (
                    <View style={{ padding: 24 }}>

                        {/* ── Inline progress panel (shown while uploading or on complete) ── */}
                        {uploadProgress ? (
                            <View style={{
                                backgroundColor: '#F8FAFC',
                                borderRadius: 8,
                                borderWidth: 1,
                                borderColor: uploadProgress.complete ? '#BBF7D0' : '#C7D2FE',
                                padding: 18,
                                marginBottom: 16,
                                gap: 10,
                            }}>
                                {/* Header row */}
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                    {uploadProgress.complete
                                        ? <Ionicons name="checkmark-circle" size={20} color="#16A34A" />
                                        : <ActivityIndicator size="small" color="#4F46E5" />}
                                    <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', color: uploadProgress.complete ? '#15803D' : '#1E293B' }}>
                                        {uploadProgress.label}
                                    </Text>
                                    {!uploadProgress.complete && uploadProgress.done != null && uploadProgress.total != null && (
                                        <Text style={{ fontSize: 13, fontWeight: '800', color: '#4F46E5' }}>
                                            {uploadProgress.done} / {uploadProgress.total}
                                        </Text>
                                    )}
                                </View>

                                {/* Progress bar */}
                                {uploadProgress.indeterminate ? (
                                    <View style={{ height: 4, backgroundColor: '#E2E8F0', borderRadius: 2, overflow: 'hidden' }}>
                                        <ActivityIndicator size="small" color="#4F46E5" style={{ position: 'absolute', alignSelf: 'center' }} />
                                        <View style={{ height: '100%', width: '60%', backgroundColor: '#C7D2FE', borderRadius: 2 }} />
                                    </View>
                                ) : uploadProgress.total != null && uploadProgress.total > 0 ? (
                                    <View style={{ gap: 4 }}>
                                        <View style={{ height: 6, backgroundColor: '#E2E8F0', borderRadius: 3, overflow: 'hidden' }}>
                                            <View style={{
                                                height: '100%',
                                                width: `${Math.round(((uploadProgress.done ?? 0) / uploadProgress.total) * 100)}%`,
                                                backgroundColor: uploadProgress.complete ? '#22C55E' : '#4F46E5',
                                                borderRadius: 3,
                                            }} />
                                        </View>
                                        <Text style={{ fontSize: 11, color: '#64748B', textAlign: 'right', fontWeight: '600' }}>
                                            {Math.round(((uploadProgress.done ?? 0) / uploadProgress.total) * 100)}%
                                        </Text>
                                    </View>
                                ) : null}

                                {/* Step label */}
                                {!!uploadProgress.stepLabel && (
                                    <Text style={{ fontSize: 12, color: '#64748B' }}>{uploadProgress.stepLabel}</Text>
                                )}

                                {/* Complete summary */}
                                {uploadProgress.complete && uploadProgress.summaryLabel && (
                                    <View style={{ backgroundColor: '#F0FDF4', borderRadius: 6, borderWidth: 1, borderColor: '#BBF7D0', padding: 10, gap: 4 }}>
                                        <Text style={{ fontSize: 13, fontWeight: '700', color: '#15803D' }}>
                                            {uploadProgress.summaryLabel}
                                        </Text>
                                        {uploadProgress.warningNote && (
                                            <Text style={{ fontSize: 12, color: '#D97706' }}>{uploadProgress.warningNote}</Text>
                                        )}
                                    </View>
                                )}

                                {/* Dismiss / Reload buttons */}
                                {uploadProgress.complete && (
                                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                                        <TouchableOpacity
                                            onPress={() => setUploadProgress(null)}
                                            style={{ flex: 1, paddingVertical: 8, borderRadius: 6, borderWidth: 1, borderColor: '#D4D4D4', alignItems: 'center' }}
                                        >
                                            <Text style={{ fontSize: 13, fontWeight: '600', color: '#475569' }}>Dismiss</Text>
                                        </TouchableOpacity>
                                        {Platform.OS === 'web' && (
                                            <TouchableOpacity
                                                onPress={() => window.location.reload()}
                                                style={{ flex: 1, paddingVertical: 8, borderRadius: 6, backgroundColor: '#0F172A', alignItems: 'center' }}
                                            >
                                                <Text style={{ fontSize: 13, fontWeight: '700', color: '#FFFFFF' }}>Reload Workspace</Text>
                                            </TouchableOpacity>
                                        )}
                                    </View>
                                )}
                            </View>
                        ) : null}

                        {/* ── Section: Drawings ── */}
                        <Text style={wStyles.sectionLabel}>Drawings</Text>
                        <TouchableOpacity
                            onPress={triggerPdfUpload}
                            disabled={uploading}
                            activeOpacity={0.75}
                            style={{
                                flexDirection: 'row', alignItems: 'center', gap: 14,
                                backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D4D4D4',
                                borderRadius: 3, padding: 16, marginBottom: 20,
                                opacity: uploading ? 0.5 : 1,
                            }}
                        >
                            <View style={{ width: 40, height: 40, borderRadius: 3, backgroundColor: '#E8F4FB', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#C2E4F5' }}>
                                <Ionicons name="document-outline" size={20} color="#0696D7" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 14, fontWeight: '700', color: '#1A1A1A', marginBottom: 2 }}>Upload PDF Drawing</Text>
                                <Text style={{ fontSize: 12, color: '#6B7280' }}>Add one or more drawing pages (PDF).</Text>
                            </View>
                            <View style={{ alignItems: 'center', minWidth: 36 }}>
                                <Text style={{ fontSize: 18, fontWeight: '800', color: '#0696D7', lineHeight: 22 }}>{drawings.length}</Text>
                                <Text style={{ fontSize: 10, fontWeight: '700', color: '#9CA3AF', letterSpacing: 0.5 }}>PAGES</Text>
                            </View>
                        </TouchableOpacity>

                        {/* ── Section: Dataset ── */}
                        <Text style={wStyles.sectionLabel}>Dataset</Text>
                        <TouchableOpacity
                            onPress={triggerDataUpload}
                            disabled={uploading}
                            activeOpacity={0.75}
                            style={{
                                flexDirection: 'row', alignItems: 'center', gap: 14,
                                backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D4D4D4',
                                borderRadius: 3, padding: 16, marginBottom: 16,
                                opacity: uploading ? 0.5 : 1,
                            }}
                        >
                            <View style={{ width: 40, height: 40, borderRadius: 3, backgroundColor: '#ECFDF5', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#A7F3D0' }}>
                                <Ionicons name="grid-outline" size={20} color="#10B981" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 14, fontWeight: '700', color: '#1A1A1A', marginBottom: 2 }}>
                                    {hasMapping ? 'Replace Dataset' : 'Import Dataset'}
                                </Text>
                                <Text style={{ fontSize: 12, color: '#6B7280' }}>Excel or CSV — runs the column mapping wizard.</Text>
                            </View>
                            <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
                        </TouchableOpacity>

                        {/* ── Destructive warning ── */}
                        {hasMapping && (
                            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: '#FFFBEB', borderRadius: 3, borderWidth: 1, borderColor: '#FDE68A', padding: 10 }}>
                                <Ionicons name="alert-circle-outline" size={15} color="#D97706" style={{ marginTop: 1 }} />
                                <Text style={{ flex: 1, fontSize: 12, color: '#92400E', lineHeight: 18 }}>
                                    Replacing the dataset will delete all existing assets and overwrite the column mapping.
                                </Text>
                            </View>
                        )}
                    </View>
                ) : null}

                <View style={wStyles.footer}>
                    {selectedModule !== 'none' && (
                        <TouchableOpacity style={wStyles.backBtn} onPress={() => setSelectedModule('none')}>
                            <Text style={wStyles.backBtnText}>Back</Text>
                        </TouchableOpacity>
                    )}
                    <View style={{ flex: 1 }} />
                    {selectedModule === 'hierarchy' ? (
                        <TouchableOpacity style={wStyles.confirmBtn} onPress={() => onSave(order)}>
                            <Ionicons name="checkmark-circle" size={18} color="#FFF" />
                            <Text style={wStyles.confirmBtnText}>Save Settings</Text>
                        </TouchableOpacity>
                    ) : selectedModule === 'statusColors' ? (
                        <TouchableOpacity style={[wStyles.confirmBtn, savingColors && { opacity: 0.6 }]} onPress={saveStatusColors} disabled={savingColors}>
                            <Ionicons name="checkmark-circle" size={18} color="#FFF" />
                            <Text style={wStyles.confirmBtnText}>Save Settings</Text>
                        </TouchableOpacity>
                    ) : selectedModule === 'none' && (
                        <TouchableOpacity style={wStyles.backBtn} onPress={onClose}>
                            <Text style={wStyles.backBtnText}>Close</Text>
                        </TouchableOpacity>
                    )}
                </View>
            </View>
        </View>
    );
}
