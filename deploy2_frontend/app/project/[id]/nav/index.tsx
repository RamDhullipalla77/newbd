import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Platform } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { projectApi } from '../../../../services/api';
import type { Project } from '../../../../types';
import { usePlatformLayout } from '../../../../hooks/usePlatformLayout';

export default function ProjectNav() {
  const router = useRouter();
  const { id: projectId } = useLocalSearchParams<{ id: string }>();
  const { isMobile } = usePlatformLayout();
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (isMobile && projectId) {
      router.replace(`/project/${projectId}`);
    }
  }, [isMobile, projectId, router]);

  const tiles: Array<{
    key: string;
    label: string;
    subtitle: string;
    description: string;
    actionLabel: string;
    onPress?: () => void;
    disabled?: boolean;
  }> = [
    {
      key: '1d',
      label: '1D',
      subtitle: 'RAPID LIST UPDATER',
      description: 'Update the Asset Progress on a List View.',
      actionLabel: 'Open',
      onPress: () => router.push(`/project/${projectId}?mode=list`),
    },
    {
      key: '2da',
      label: '2D-A',
      subtitle: '2D SHEETS - MAPPED ASSETS',
      description: 'Update the Asset Progress on 2D sheets where assets are mapped based on its X and Y co-ordinates.',
      actionLabel: 'Open',
      onPress: () => router.push(`/project/${projectId}?mode=drawing`),
    },
    {
      key: '2db',
      label: '2D-B',
      subtitle: '2D SHEETS - AI DETECTED ASSETS',
      description: 'Update the Asset Progress on 2D sheets where assets are detected using AI models.',
      actionLabel: 'Upcoming',
      disabled: true,
    },
    {
      key: '3d',
      label: '3D',
      subtitle: 'MODEL',
      description: 'Update the Asset Progress on 3D IFC file where assets are mapped based on its X, Y and Z Co-ordinates.',
      actionLabel: 'Upcoming',
      disabled: true,
    },
    {
      key: '4d',
      label: '4D',
      subtitle: '3D MODEL & CONTRACTUAL DATA',
      description: 'Update the Asset Progress on a 3D IFC file comparing it with Open space Data and the Contractual Information (P6 & Asta).',
      actionLabel: 'Upcoming',
      disabled: true,
    },
  ];

  useEffect(() => {
    let alive = true;
    async function load() {
      if (!projectId) return;
      try {
        setLoading(true);
        const res = await projectApi.get(projectId);
        if (alive) setProject(res.data);
      } catch (e: any) {
        if (!alive) return;
        const status = e?.response?.status;
        if (status === 404 || status === 403) {
          // Project no longer exists or user lost access — go back to dashboard
          router.replace('/');
          return;
        }
        setProject(null);
      } finally {
        if (alive) setLoading(false);
      }
    }
    load();
    return () => {
      alive = false;
    };
  }, [projectId]);

  if (isMobile) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#0696D7" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.ribbonHeader}>
        <View style={styles.headerBrand}>
          <View style={styles.headerLogoBox}>
            <Ionicons name="cube" size={22} color="#FFFFFF" />
          </View>
          <View>
            <Text style={styles.headerTitle}>King &amp; Moffatt</Text>
            <Text style={styles.headerSub}>Construction Asset Tracker</Text>
          </View>
        </View>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.replace('/')}>
          <Ionicons name="chevron-back" size={18} color="#9CA3AF" />
          <Text style={styles.backText}>Projects</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <View style={styles.projectRow}>
          {loading ? (
            <View style={styles.centerRow}>
              <ActivityIndicator size="small" color="#0696D7" />
              <Text style={styles.muted}>Loading project…</Text>
            </View>
          ) : (
            <View style={{ flex: 1 }}>
              <Text style={styles.title} numberOfLines={1}>
                {project?.name || 'Project'}
              </Text>
              {!!project?.description && (
                <Text style={styles.desc} numberOfLines={2}>
                  {project.description}
                </Text>
              )}
            </View>
          )}

          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() => router.push(`/project/${projectId}`)}
            disabled={!projectId}
            activeOpacity={0.9}
          >
            <Ionicons name="rocket-outline" size={16} color="#FFFFFF" />
            <Text style={styles.primaryText}>Workspace</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.sectionTitle}>Select a working dimension to continue</Text>

        <View style={styles.tileGrid}>
          {tiles.map((t) => (
            <TouchableOpacity
              key={t.key}
              style={[styles.dimTile, t.disabled && styles.dimTileDisabled]}
              onPress={t.disabled ? undefined : t.onPress}
              disabled={t.disabled || !projectId}
              activeOpacity={0.92}
            >
              <Text style={styles.dimLabel}>{t.label}</Text>
              <Text style={styles.dimSubtitle}>{t.subtitle}</Text>
              <Text style={styles.dimDesc}>{t.description}</Text>
              <View style={styles.actionRow}>
                <Text style={[styles.actionText, t.disabled && styles.actionTextDisabled]}>{t.actionLabel}</Text>
                {t.disabled && <View style={styles.upcomingPill}><Text style={styles.upcomingText}>Upcoming</Text></View>}
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {Platform.OS === 'web' && (
          <Text style={styles.hint}>
            Tip: inside workspace you can switch between 1D (List) and 2D (Draw) anytime.
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5' },

  ribbonHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'ios' ? 56 : 36,
    paddingBottom: 16,
    backgroundColor: '#1A1A1A',
  },
  headerBrand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerLogoBox: {
    width: 38,
    height: 38,
    borderRadius: 4,
    backgroundColor: '#0696D7',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.4,
  },
  headerSub: {
    fontSize: 11,
    color: '#A0ADB8',
    marginTop: 1,
    fontWeight: '500',
  },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 8 },
  backText: { color: '#9CA3AF', fontWeight: '700', fontSize: 13 },

  card: {
    width: '100%',
    maxWidth: 980,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    padding: 20,
    margin: 20,
  },

  projectRow: { flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'space-between' },
  title: { color: '#1A1A1A', fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  desc: { color: '#666666', marginTop: 6, fontSize: 13, lineHeight: 18 },
  muted: { color: '#666666', fontSize: 13, fontWeight: '600' },
  centerRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },

  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#0696D7',
    borderRadius: 3,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  primaryText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },

  sectionTitle: {
    marginTop: 16,
    marginBottom: 12,
    color: '#666666',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },

  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  dimTile: {
    width: 220,
    minHeight: 150,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderRadius: 4,
    padding: 16,
  },
  dimTileDisabled: {
    opacity: 0.75,
  },
  dimLabel: { fontSize: 22, fontWeight: '900', color: '#0696D7', letterSpacing: -0.5 },
  dimSubtitle: {
    marginTop: 2,
    fontSize: 11,
    fontWeight: '800',
    color: '#334155',
    letterSpacing: 0.8,
  },
  dimDesc: { marginTop: 10, fontSize: 12, color: '#666666', lineHeight: 18, minHeight: 54 },
  actionRow: { marginTop: 'auto', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  actionText: { fontSize: 12, fontWeight: '800', color: '#0696D7' },
  actionTextDisabled: { color: '#94A3B8' },
  upcomingPill: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  upcomingText: { fontSize: 10, fontWeight: '800', color: '#475569', letterSpacing: 0.2 },

  hint: { color: '#999999', fontSize: 11, fontWeight: '600', marginTop: 18, textAlign: 'center' },
});

