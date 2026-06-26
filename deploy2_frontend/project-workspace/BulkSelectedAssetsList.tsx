import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export type BulkSelectedAssetItem = {
    id: string;
    label: string;
    subtitle: string;
    dotColor?: string;
    coordX?: number;
    coordY?: number;
};

const PAGE_SIZE = 50;

type Props = {
    items: BulkSelectedAssetItem[];
    variant?: 'light' | 'dark';
    maxHeight?: number;
    /** When set, list area uses this fixed height (mobile bulk modal). */
    bodyHeight?: number;
    pageSize?: number;
    onRemove?: (id: string) => void;
};

export function BulkSelectedAssetsList({
    items,
    variant = 'light',
    maxHeight = 300,
    bodyHeight,
    pageSize = PAGE_SIZE,
    onRemove,
}: Props) {
    const [searchQuery, setSearchQuery] = useState('');
    const [page, setPage] = useState(0);
    const isDark = variant === 'dark';

    const sorted = useMemo(
        () => [...items].sort((a, b) => a.label.localeCompare(b.label)),
        [items],
    );

    const filtered = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return sorted;
        return sorted.filter(
            (item) =>
                item.label.toLowerCase().includes(q) ||
                item.subtitle.toLowerCase().includes(q) ||
                item.id.toLowerCase().includes(q),
        );
    }, [sorted, searchQuery]);

    useEffect(() => {
        setPage(0);
    }, [searchQuery, items.length]);

    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const currentPage = Math.min(page, totalPages - 1);

    const paged = useMemo(
        () => filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize),
        [filtered, currentPage, pageSize],
    );

    const rangeStart = filtered.length === 0 ? 0 : currentPage * pageSize + 1;
    const rangeEnd = Math.min((currentPage + 1) * pageSize, filtered.length);

    const inputBorder = isDark ? '#334155' : '#D4D4D4';
    const inputBg = isDark ? '#0F172A' : '#FFFFFF';
    const inputColor = isDark ? '#F1F5F9' : '#1A1A1A';
    const placeholderColor = isDark ? '#64748B' : '#9CA3AF';

    const listScrollHeight = bodyHeight
        ? Math.max(120, bodyHeight - 88)
        : maxHeight;

    return (
        <View style={bodyHeight ? { height: bodyHeight } : { marginBottom: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, flexShrink: 0 }}>
                <Ionicons name="list-outline" size={14} color={isDark ? '#94A3B8' : '#64748B'} />
                <Text
                    style={{
                        marginLeft: 6,
                        fontSize: 12,
                        fontWeight: '700',
                        color: isDark ? '#94A3B8' : '#64748B',
                    }}
                >
                    Selected assets
                </Text>
                <View
                    style={{
                        marginLeft: 'auto' as const,
                        backgroundColor: isDark ? '#0F172A' : '#F1F5F9',
                        borderRadius: 6,
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderWidth: 1,
                        borderColor: isDark ? '#1E293B' : '#E2E8F0',
                    }}
                >
                    <Text style={{ color: isDark ? '#94A3B8' : '#475569', fontWeight: '700', fontSize: 11 }}>
                        {searchQuery.trim() ? `${filtered.length} / ${sorted.length}` : sorted.length}
                    </Text>
                </View>
            </View>

            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    borderWidth: 1,
                    borderColor: inputBorder,
                    borderRadius: 6,
                    backgroundColor: inputBg,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    marginBottom: 10,
                    flexShrink: 0,
                }}
            >
                <Ionicons name="search" size={14} color={placeholderColor} />
                <TextInput
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder="Search assets…"
                    placeholderTextColor={placeholderColor}
                    style={{ flex: 1, fontSize: 13, color: inputColor, paddingVertical: 0 }}
                    autoCapitalize="none"
                    autoCorrect={false}
                />
                {!!searchQuery.trim() && (
                    <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Ionicons name="close-circle" size={16} color={placeholderColor} />
                    </TouchableOpacity>
                )}
            </View>

            <ScrollView
                style={{ maxHeight: listScrollHeight, height: bodyHeight ? listScrollHeight : undefined }}
                showsVerticalScrollIndicator
            >
                {paged.map((item) => (
                    <View
                        key={item.id}
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 10,
                            paddingVertical: 8,
                            paddingHorizontal: 10,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: isDark ? '#1E293B' : '#E2E8F0',
                            backgroundColor: isDark ? '#0B1220' : '#FFFFFF',
                            marginBottom: 8,
                        }}
                    >
                        <View
                            style={{
                                width: 10,
                                height: 10,
                                borderRadius: 5,
                                backgroundColor: item.dotColor || (isDark ? '#94A3B8' : '#CBD5E1'),
                            }}
                        />
                        <View style={{ flex: 1 }}>
                            <Text
                                style={{
                                    color: isDark ? '#F1F5F9' : '#0F172A',
                                    fontWeight: '800',
                                    fontSize: 12,
                                }}
                                numberOfLines={1}
                            >
                                {item.label}
                            </Text>
                            <Text
                                style={{
                                    color: '#64748B',
                                    fontWeight: '600',
                                    fontSize: 11,
                                }}
                                numberOfLines={2}
                            >
                                {item.subtitle}
                            </Text>
                        </View>
                        {item.coordX != null && item.coordY != null && (
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text style={{ color: '#94A3B8', fontWeight: '700', fontSize: 10 }}>
                                    X: {Math.round(item.coordX)}
                                </Text>
                                <Text style={{ color: '#94A3B8', fontWeight: '700', fontSize: 10 }}>
                                    Y: {Math.round(item.coordY)}
                                </Text>
                            </View>
                        )}
                        {onRemove && (
                            <TouchableOpacity
                                onPress={() => onRemove(item.id)}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                style={{
                                    padding: 4,
                                    marginLeft: 2,
                                    borderRadius: 6,
                                    backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                                }}
                                accessibilityLabel={`Remove ${item.label} from bulk`}
                            >
                                <Ionicons name="close" size={16} color={isDark ? '#94A3B8' : '#64748B'} />
                            </TouchableOpacity>
                        )}
                    </View>
                ))}
                {filtered.length === 0 && (
                    <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                        <Text style={{ color: isDark ? '#64748B' : '#94A3B8', fontSize: 13, fontWeight: '600' }}>
                            {sorted.length === 0 ? 'No assets selected' : 'No matches for your search'}
                        </Text>
                    </View>
                )}
            </ScrollView>

            {filtered.length > pageSize && (
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: 8,
                        paddingTop: 8,
                        borderTopWidth: 1,
                        borderTopColor: isDark ? '#1E293B' : '#E2E8F0',
                        flexShrink: 0,
                    }}
                >
                    <TouchableOpacity
                        disabled={currentPage === 0}
                        onPress={() => setPage((p) => Math.max(0, p - 1))}
                        style={{
                            paddingHorizontal: 12,
                            paddingVertical: 6,
                            borderRadius: 6,
                            borderWidth: 1,
                            borderColor: currentPage === 0 ? (isDark ? '#1E293B' : '#E2E8F0') : (isDark ? '#334155' : '#CBD5E1'),
                            backgroundColor: currentPage === 0 ? (isDark ? '#0B1220' : '#F1F5F9') : (isDark ? '#0F172A' : '#FFFFFF'),
                            opacity: currentPage === 0 ? 0.45 : 1,
                        }}
                    >
                        <Ionicons name="chevron-back" size={16} color={isDark ? '#94A3B8' : '#475569'} />
                    </TouchableOpacity>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: isDark ? '#94A3B8' : '#64748B' }}>
                        <Text style={{ fontWeight: '700', color: isDark ? '#E2E8F0' : '#334155' }}>
                            {rangeStart}–{rangeEnd}
                        </Text>
                        {' '}of {filtered.length}
                        {' · '}
                        Page {currentPage + 1}/{totalPages}
                    </Text>
                    <TouchableOpacity
                        disabled={currentPage >= totalPages - 1}
                        onPress={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                        style={{
                            paddingHorizontal: 12,
                            paddingVertical: 6,
                            borderRadius: 6,
                            borderWidth: 1,
                            borderColor: currentPage >= totalPages - 1 ? (isDark ? '#1E293B' : '#E2E8F0') : (isDark ? '#334155' : '#CBD5E1'),
                            backgroundColor: currentPage >= totalPages - 1 ? (isDark ? '#0B1220' : '#F1F5F9') : (isDark ? '#0F172A' : '#FFFFFF'),
                            opacity: currentPage >= totalPages - 1 ? 0.45 : 1,
                        }}
                    >
                        <Ionicons name="chevron-forward" size={16} color={isDark ? '#94A3B8' : '#475569'} />
                    </TouchableOpacity>
                </View>
            )}
        </View>
    );
}

export type BulkModalTab = 'update' | 'edit' | 'assets';

type TabBarProps = {
    tab: BulkModalTab;
    setTab: (t: BulkModalTab) => void;
    accent: string;
    canEdit: boolean;
    variant?: 'light' | 'dark';
};

export function BulkModalTabBar({ tab, setTab, accent, canEdit, variant = 'light' }: TabBarProps) {
    const isDark = variant === 'dark';
    const borderColor = isDark ? '#1E293B' : '#E2E8F0';
    const inactive = '#64748B';

    const tabs: { key: BulkModalTab; label: string; icon?: keyof typeof Ionicons.glyphMap }[] = [
        { key: 'update', label: 'Update' },
        ...(canEdit ? [{ key: 'edit' as const, label: 'Edit Completion', icon: 'pencil-outline' as const }] : []),
        { key: 'assets', label: 'Selected', icon: 'list-outline' },
    ];

    return (
        <View style={{ flexShrink: 0, borderBottomWidth: 1, borderBottomColor: borderColor, marginBottom: 12 }}>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ flexDirection: 'row' }}
            >
            {tabs.map((t) => {
                const active = tab === t.key;
                return (
                    <TouchableOpacity
                        key={t.key}
                        onPress={() => setTab(t.key)}
                        style={{
                            paddingVertical: 8,
                            paddingHorizontal: 14,
                            borderBottomWidth: 2,
                            borderBottomColor: active ? accent : 'transparent',
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 5,
                        }}
                    >
                        {t.icon && (
                            <Ionicons name={t.icon} size={13} color={active ? accent : inactive} />
                        )}
                        <Text style={{ color: active ? accent : inactive, fontWeight: '700', fontSize: 13 }}>
                            {t.label}
                        </Text>
                    </TouchableOpacity>
                );
            })}
            </ScrollView>
        </View>
    );
}
