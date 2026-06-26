/**
 * Project Setup — shown right after project creation.
 * Single-purpose page: upload Drawing PDFs and upload Excel data.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Platform, StyleSheet, ScrollView, Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { assetApi, projectApi, uploadApi } from '../../../../services/api';
import type { Drawing, PreviewData, Project } from '../../../../types/index';
import { ColumnMappingWizard } from '@/project-workspace/wizard/ColumnMappingWizard';
import { BulkProgressModal } from '@/project-workspace/BulkProgressModal';
import { usePlatformLayout } from '../../../../hooks/usePlatformLayout';

export default function ProjectSetup() {
  const router = useRouter();
  const { id: projectId } = useLocalSearchParams<{ id: string }>();
  const { isMobile } = usePlatformLayout();

  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  // Shared progress modal state — covers drawing upload, data preview, and import confirm
  type UploadProgress = {
    label: string;
    stepLabel: string;
    complete: boolean;
    summaryLabel: string;
    warningNote?: string;
    indeterminate: boolean;
    done?: number;
    total?: number;
  };
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);

  /** Build a human-readable summary + optional warning note from API import response. */
  const buildImportResult = (
    rowsInserted: number,
    rowsInFile: number,
    warnings: string[],
  ): { summaryLabel: string; warningNote?: string } => {
    const skipped = rowsInFile - rowsInserted;
    const summaryLabel = rowsInFile > 0 && rowsInFile !== rowsInserted
      ? `${rowsInserted.toLocaleString()} of ${rowsInFile.toLocaleString()} rows imported`
      : `${rowsInserted.toLocaleString()} rows imported`;

    if (skipped <= 0) return { summaryLabel };

    const dupCount = (warnings || []).filter(w => w.includes('duplicate')).length;
    const emptyCount = (warnings || []).filter(w => w.includes('no value')).length;
    const parts: string[] = [];
    if (dupCount > 0) parts.push(`${dupCount} duplicate ID${dupCount > 1 ? 's' : ''} (only first row kept)`);
    if (emptyCount > 0) parts.push(`${emptyCount} empty ID${emptyCount > 1 ? 's' : ''}`);
    const reason = parts.length > 0 ? parts.join(' · ') : 'check your ID column';
    return {
      summaryLabel,
      warningNote: `${skipped} row${skipped > 1 ? 's' : ''} skipped — ${reason}`,
    };
  };

  // Drawings uploaded on this page (to support mapping wizard page selection)
  const [drawings, setDrawings] = useState<Drawing[]>([]);

  // Data upload wizard state
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [showWizard, setShowWizard] = useState(false);

  const loadProject = useCallback(async () => {
    if (!projectId) return;
    try {
      setLoading(true);
      const [projRes, drawRes] = await Promise.all([
        projectApi.get(projectId),
        uploadApi.getDrawings(projectId).catch(() => ({ data: [] })),
      ]);
      setProject(projRes.data || null);
      setDrawings(drawRes.data || []);
    } catch {
      setProject(null);
      setDrawings([]);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadProject();
  }, [loadProject]);

  const alertMsg = (msg: string) => {
    if (Platform.OS === 'web') window.alert(msg);
    else Alert.alert('Notice', msg);
  };

  const triggerPdfUpload = () => {
    if (!projectId) return;
    if (Platform.OS !== 'web') {
      alertMsg('PDF upload is currently supported on web in this setup screen.');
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
        stepLabel: `Rendering ${fs.length > 1 ? `${fs.length} PDFs` : 'PDF'}  →  uploading pages…`,
        complete: false,
        summaryLabel: '',
        indeterminate: true,
      });
      try {
        const res = fs.length > 1
          ? await uploadApi.drawingMulti(projectId, fs)
          : await uploadApi.drawing(projectId, fs[0]);
        const pages: Drawing[] = Array.isArray(res.data) ? res.data : [res.data];
        setDrawings((prev) => [...prev, ...pages]);
        setUploadProgress(prev => prev ? {
          ...prev,
          stepLabel: 'Mapping asset positions…',
        } : null);
        for (const p of pages) {
          await assetApi.pixelMap(projectId, p.id).catch(() => { });
        }
        setUploadProgress(prev => prev ? {
          ...prev,
          complete: true,
          summaryLabel: `${pages.length} drawing page${pages.length === 1 ? '' : 's'} added`,
        } : null);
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

  const triggerDataUpload = () => {
    if (!projectId) return;
    if (Platform.OS !== 'web') {
      alertMsg('Data upload is currently supported on web in this setup screen.');
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.xls,.csv';
    input.onchange = async (e: any) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setUploading(true);
      setUploadProgress({
        label: 'Analysing File…',
        stepLabel: 'Reading columns and sample rows…',
        complete: false,
        summaryLabel: '',
        indeterminate: true,
      });
      try {
        const res = await uploadApi.preview(projectId, file);
        // Preview done — dismiss progress modal, open the mapping wizard
        setUploadProgress(null);
        setPreviewData(res.data);
        setShowWizard(true);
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

  const handleWizardConfirm = async (wizardMapping: any) => {
    if (!projectId || !previewData) return;
    setUploading(true);
    setShowWizard(false);

    // ── Phase 1: parse file, clear old data, create mapping ──────────────
    setUploadProgress({
      label: 'Preparing Import…',
      stepLabel: 'Parsing file and setting up column mapping…',
      complete: false,
      summaryLabel: '',
      indeterminate: true,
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

    // ── Phase 2: chunked insert loop ──────────────────────────────────────
    const CHUNK = 200;
    let inserted = 0;

    // Switch modal to determinate mode
    setUploadProgress({
      label: 'Importing Data…',
      stepLabel: '',
      complete: false,
      summaryLabel: '',
      indeterminate: false,
      done: 0,
      total: totalRows,
    });

    try {
      let offset = 0;
      while (offset < totalRows) {
        const chunkRes = await uploadApi.confirmChunk(projectId, jobId, offset, CHUNK);
        inserted += chunkRes.data.inserted ?? 0;
        offset = chunkRes.data.offset ?? (offset + CHUNK);
        setUploadProgress(prev => prev ? {
          ...prev,
          done: inserted,
          total: totalRows,
        } : null);
        if (chunkRes.data.is_last) break;
      }
    } catch (err: any) {
      setUploadProgress(null);
      setUploading(false);
      const msg = err?.response?.data?.detail || err?.message || 'Import failed';
      alertMsg(String(msg));
      return;
    }

    // ── Phase 3: pixel-map drawings, then show complete ───────────────────
    setPreviewData(null);
    setUploadProgress(prev => prev ? {
      ...prev,
      indeterminate: true,
      stepLabel: 'Mapping asset positions…',
    } : null);

    for (const d of drawings) {
      await assetApi.pixelMap(projectId, d.id).catch(() => { });
    }

    const { summaryLabel, warningNote } = buildImportResult(
      inserted,
      rowsInFile,
      parseWarnings,
    );
    setUploadProgress({
      label: 'Importing Data…',
      stepLabel: '',
      complete: true,
      summaryLabel,
      warningNote,
      indeterminate: false,
      done: inserted,
      total: totalRows,
    });

    setUploading(false);
    await loadProject();
  };

  const canEnterWorkspace = useMemo(() => !!projectId, [projectId]);

  return (
    <View style={styles.container}>
      {/* Upload progress modal — covers drawing upload, data preview, and import confirm */}
      {uploadProgress && (
        <BulkProgressModal
          visible
          indeterminate={uploadProgress.indeterminate}
          label={uploadProgress.label}
          stepLabel={uploadProgress.stepLabel}
          summaryLabel={uploadProgress.summaryLabel}
          warningNote={uploadProgress.warningNote}
          done={uploadProgress.done}
          total={uploadProgress.total}
          complete={uploadProgress.complete}
          onClose={() => setUploadProgress(null)}
        />
      )}

      {showWizard && previewData && (
        <ColumnMappingWizard
          preview={previewData}
          onConfirm={handleWizardConfirm}
          onCancel={() => { setShowWizard(false); setPreviewData(null); }}
          drawings={drawings}
          projectId={projectId as string}
        />
      )}

      <View style={styles.header}>
        <View style={styles.headerBrand}>
          <View style={styles.headerLogoBox}>
            <Ionicons name="cube" size={22} color="#FFFFFF" />
          </View>
          <View>
            <Text style={styles.headerTitle}>Project Setup</Text>
            <Text style={styles.headerSub}>{project?.name || (loading ? 'Loading…' : 'Project')}</Text>
          </View>
        </View>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.replace('/')}>
          <Ionicons name="chevron-back" size={18} color="#9CA3AF" />
          <Text style={styles.backText}>Projects</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.cardIconBox}>
              <Ionicons name="cloud-upload-outline" size={22} color="#0696D7" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Upload to get started</Text>
              <Text style={styles.cardDesc}>Upload your PDF drawings and Excel data, then open the workspace.</Text>
            </View>
          </View>

          {/* ── Drawings ── */}
          <Text style={styles.sectionLabel}>DRAWINGS</Text>
          <TouchableOpacity
            style={[styles.uploadRow, uploading && { opacity: 0.5 }]}
            onPress={triggerPdfUpload}
            disabled={uploading}
            activeOpacity={0.75}
          >
            <View style={[styles.uploadIcon, { backgroundColor: '#E8F4FB', borderColor: '#C2E4F5' }]}>
              {uploading
                ? <ActivityIndicator size="small" color="#0696D7" />
                : <Ionicons name="document-outline" size={20} color="#0696D7" />}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.uploadRowTitle}>Upload PDF Drawing</Text>
              <Text style={styles.uploadRowDesc}>Add one or more drawing pages (PDF).</Text>
            </View>
            <View style={{ alignItems: 'center', minWidth: 36 }}>
              <Text style={styles.countNum}>{drawings.length}</Text>
              <Text style={styles.countLabel}>PAGES</Text>
            </View>
          </TouchableOpacity>

          {/* ── Dataset ── */}
          <Text style={[styles.sectionLabel, { marginTop: 16 }]}>DATASET</Text>
          <TouchableOpacity
            style={[styles.uploadRow, uploading && { opacity: 0.5 }]}
            onPress={triggerDataUpload}
            disabled={uploading}
            activeOpacity={0.75}
          >
            <View style={[styles.uploadIcon, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
              {uploading
                ? <ActivityIndicator size="small" color="#10B981" />
                : <Ionicons name="grid-outline" size={20} color="#10B981" />}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.uploadRowTitle}>Import Dataset</Text>
              <Text style={styles.uploadRowDesc}>Excel or CSV — runs the column mapping wizard.</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
          </TouchableOpacity>

          {/* ── Divider ── */}
          <View style={{ height: 1, backgroundColor: '#E5E7EB', marginTop: 20, marginBottom: 16 }} />

          {/* ── Go to workspace ── */}
          <TouchableOpacity
            style={[styles.enterBtn, !canEnterWorkspace && { opacity: 0.4 }]}
            onPress={() => router.replace(isMobile ? `/project/${projectId}` : `/project/${projectId}/nav`)}
            disabled={!canEnterWorkspace}
            activeOpacity={0.8}
          >
            <Ionicons name="rocket-outline" size={17} color="#FFFFFF" />
            <Text style={styles.enterText}>Go to workspace</Text>
          </TouchableOpacity>

          {Platform.OS !== 'web' && (
            <View style={styles.notice}>
              <Ionicons name="information-circle-outline" size={15} color="#F59E0B" />
              <Text style={styles.noticeText}>
                File upload is currently supported on web. Mobile native pickers can be added if needed.
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'ios' ? 56 : 36,
    paddingBottom: 16,
    backgroundColor: '#1A1A1A',
  },
  headerBrand: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerLogoBox: {
    width: 38,
    height: 38,
    borderRadius: 4,
    backgroundColor: '#0696D7',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: { fontSize: 16, fontWeight: '800', color: '#FFFFFF' },
  headerSub: { fontSize: 11, color: '#A0ADB8', marginTop: 2, fontWeight: '600' },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 8 },
  backText: { color: '#9CA3AF', fontWeight: '700', fontSize: 13 },
  body: { padding: 20, alignItems: 'center' },
  card: {
    width: '100%',
    maxWidth: 560,
    backgroundColor: '#FFFFFF',
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    padding: 24,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 20 },
  cardIconBox: {
    width: 46,
    height: 46,
    borderRadius: 4,
    backgroundColor: '#E8F4FB',
    borderWidth: 1,
    borderColor: '#C2E4F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginBottom: 2 },
  cardDesc: { fontSize: 12, color: '#6B7280', lineHeight: 18 },
  sectionLabel: { fontSize: 10, fontWeight: '800', color: '#0696D7', letterSpacing: 1, textTransform: 'uppercase', marginBottom: 8 },
  uploadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D4D4D4',
    borderRadius: 3,
    padding: 14,
  },
  uploadIcon: {
    width: 40,
    height: 40,
    borderRadius: 3,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadRowTitle: { fontSize: 14, fontWeight: '700', color: '#1A1A1A', marginBottom: 2 },
  uploadRowDesc: { fontSize: 12, color: '#6B7280' },
  countNum: { fontSize: 18, fontWeight: '800', color: '#0696D7', lineHeight: 22 },
  countLabel: { fontSize: 10, fontWeight: '700', color: '#9CA3AF', letterSpacing: 0.5 },
  enterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0F172A',
    borderRadius: 3,
    paddingVertical: 12,
  },
  enterText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  notice: { marginTop: 14, flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', padding: 10, borderRadius: 3 },
  noticeText: { flex: 1, color: '#92400E', fontWeight: '600', fontSize: 12, lineHeight: 18 },
});

