// ─────────────────────────────────────────────
//  Column Mapping Wizard — 5-step import wizard
//  (Step 5 only shown when drawings already exist)
// ─────────────────────────────────────────────
import React, { useState, useEffect, useRef } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    ScrollView,
    TextInput,
    ActivityIndicator,
    Modal,
    FlatList,
    Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { uploadApi } from '@/services/api';
import { Drawing, PreviewData } from '@/types/index';
import { wStyles } from '../styles';

export function ColumnMappingWizard({
    preview,
    onConfirm,
    onCancel,
    drawings = [],
    projectId = '',
}: {
    preview: PreviewData;
    onConfirm: (mapping: any) => void;
    onCancel: () => void;
    drawings?: Drawing[];
    projectId?: string;
}) {
    const [step, setStep] = useState(1);
    const [uniqueIdCol, setUniqueIdCol] = useState('');
    const [labelCol, setLabelCol] = useState('');
    const [coordXCol, setCoordXCol] = useState('');
    const [coordYCol, setCoordYCol] = useState('');
    const [coordZCol, setCoordZCol] = useState('');
    const [hierarchyCols, setHierarchyCols] = useState<string[]>([]);
    const [statusCols, setStatusCols] = useState<string[]>([]);
    const [customStatus, setCustomStatus] = useState<string>('');

    // Step 5 — page/sheet mapping
    const [pageNameCol, setPageNameCol] = useState('');
    const [distinctPageValues, setDistinctPageValues] = useState<string[]>([]);
    const [loadingPageValues, setLoadingPageValues] = useState(false);
    const [pageMapping, setPageMapping] = useState<Record<string, string>>({});
    const [pageValuesError, setPageValuesError] = useState('');
    // which value row has its dropdown open (null = none)
    const [openDropdownVal, setOpenDropdownVal] = useState<string | null>(null);

    const cols = preview.columns;

    useEffect(() => {
        if (cols && cols.length > 0) {
            if (!uniqueIdCol) {
                const idCol = cols.find(c => /^(id|uuid|unique_id|unique[\s-_]*id|asset[\s-_]*id|element[\s-_]*id|tag|mark)$/i.test(c)) || cols[0];
                setUniqueIdCol(idCol);
            }
            if (!labelCol) {
                const lCol = cols.find(c => /^(name|label|name1|description|type|element[\s-_]*name)$/i.test(c));
                if (lCol) setLabelCol(lCol);
            }
            if (!coordXCol) {
                const xCol =
                    cols.find(c => /^(coord_x|x_cleaned|x|longitude|lon|pixel_x|easting|new[\s-_]*x|pdf_x.*|sheet_x.*)$/i.test(c))
                    || preview.suggested_x_column
                    || '';
                if (xCol) setCoordXCol(xCol);
            }
            if (!coordYCol) {
                const yCol =
                    cols.find(c => /^(coord_y|y_cleaned|y|latitude|lat|pixel_y|northing|new[\s-_]*y|pdf_y.*|sheet_y.*)$/i.test(c))
                    || preview.suggested_y_column
                    || '';
                if (yCol) setCoordYCol(yCol);
            }
            if (!coordZCol) {
                const zCol = cols.find(c => /^(coord_z|z_cleaned|z|altitude|elevation|new[\s-_]*z)$/i.test(c));
                if (zCol) setCoordZCol(zCol);
            }
        }
    }, [cols]);

    const toggleInList = (list: string[], setList: (v: string[]) => void, col: string) => {
        if (list.includes(col)) setList(list.filter(c => c !== col));
        else setList([...list, col]);
    };

    const moveUp = (list: string[], setList: (v: string[]) => void, idx: number) => {
        if (idx === 0) return;
        const copy = [...list];
        [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
        setList(copy);
    };

    const moveDown = (list: string[], setList: (v: string[]) => void, idx: number) => {
        if (idx >= list.length - 1) return;
        const copy = [...list];
        [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
        setList(copy);
    };

    const handleConfirm = () => {
        if (!uniqueIdCol) {
            if (Platform.OS === 'web') window.alert('Please select a Unique ID column');
            return;
        }
        onConfirm({
            unique_id_column: uniqueIdCol,
            label_column: labelCol,
            coord_x_column: coordXCol,
            coord_y_column: coordYCol,
            coord_z_column: coordZCol,
            hierarchy_columns: hierarchyCols,
            status_columns: statusCols,
            info_columns: cols.filter(c =>
                c !== uniqueIdCol && c !== labelCol &&
                c !== coordXCol && c !== coordYCol && c !== coordZCol &&
                !hierarchyCols.includes(c) && !statusCols.includes(c)
            ),
            all_columns: cols,
            page_name_column: pageNameCol || undefined,
            page_mapping: pageNameCol ? pageMapping : {},
        });
    };

    const renderColButton = (col: string, selected: boolean, onPress: () => void) => (
        <TouchableOpacity
            key={col}
            style={[wStyles.colChip, selected && wStyles.colChipSelected]}
            onPress={onPress}
        >
            <Text style={[wStyles.colChipText, selected && wStyles.colChipTextSelected]}> {col} </Text>
            {selected && <Ionicons name="checkmark-circle" size={14} color="#22C55E" />}
        </TouchableOpacity>
    );

    return (
        <View style={wStyles.overlay}>
            <View style={[wStyles.modal, { maxWidth: 780 }]}>
                <View style={wStyles.header}>
                    <Text style={wStyles.title}> Column Mapping Wizard </Text>
                    <Text style={wStyles.subtitle}>
                        {preview.row_count} rows found • Step {step} of {drawings.length > 0 ? 5 : 4}
                    </Text>
                    <TouchableOpacity onPress={onCancel} style={wStyles.closeBtn}>
                        <Ionicons name="close" size={22} color="#94A3B8" />
                    </TouchableOpacity>
                </View>

                {/* Progress bar */}
                <View style={wStyles.progressBar}>
                    {(drawings.length > 0 ? [1, 2, 3, 4, 5] : [1, 2, 3, 4]).map(s => (
                        <View key={s} style={[wStyles.progressDot, s <= step && wStyles.progressDotActive]} />
                    ))}
                </View>

                <ScrollView style={wStyles.body} showsVerticalScrollIndicator={false}>
                    {/* ── Step 1: Identity ── */}
                    {step === 1 && (
                        <View>
                            <Text style={wStyles.stepTitle}>Step 1: Select Identity Columns</Text>
                            <Text style={wStyles.stepHint}>Pick the unique ID column and an optional display label.</Text>
                            <View style={{ flexDirection: 'row', gap: 16, marginTop: 4 }}>
                                <View style={{ flex: 1 }}>
                                    <Text style={wStyles.sectionLabel}>Unique ID Column *</Text>
                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                        {cols.map(col => renderColButton(col, uniqueIdCol === col, () => setUniqueIdCol(col)))}
                                    </View>
                                </View>
                                <View style={{ width: 1, backgroundColor: '#E5E7EB' }} />
                                <View style={{ flex: 1 }}>
                                    <Text style={wStyles.sectionLabel}>Display Label (optional)</Text>
                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                        {renderColButton('(None)', labelCol === '', () => setLabelCol(''))}
                                        {cols.map(col => renderColButton(col, labelCol === col, () => setLabelCol(col)))}
                                    </View>
                                </View>
                            </View>
                        </View>
                    )}

                    {/* ── Step 2: Coordinates ── */}
                    {step === 2 && (
                        <View>
                            <Text style={wStyles.stepTitle}>Step 2: Coordinate Columns</Text>
                            <Text style={wStyles.stepHint}>Select columns that hold X, Y (and optionally Z) positions for placing assets on the drawing.</Text>
                            {preview.pixel_format_detected && coordXCol && coordYCol && (
                                <View style={[wStyles.detectBadge, { marginBottom: 12 }]}>
                                    <Ionicons name="flash" size={14} color="#818CF8" />
                                    <Text style={wStyles.detectBadgeText}>
                                        Pixel coordinates auto-detected — <Text style={{ fontWeight: '800' }}>{coordXCol}</Text> (X) and <Text style={{ fontWeight: '800' }}>{coordYCol}</Text> (Y).
                                    </Text>
                                </View>
                            )}
                            {preview.pixel_format_detected && (!coordXCol || !coordYCol) && (
                                <View style={[wStyles.detectBadge, { borderColor: '#F59E0B', backgroundColor: '#FFFBEB', marginBottom: 12 }]}>
                                    <Ionicons name="warning-outline" size={14} color="#F59E0B" />
                                    <Text style={[wStyles.detectBadgeText, { color: '#92400E' }]}>Pixel-format columns detected. Please confirm X and Y below.</Text>
                                </View>
                            )}
                            <View style={{ flexDirection: 'row', gap: 16, marginTop: 4 }}>
                                <View style={{ flex: 1 }}>
                                    <Text style={wStyles.sectionLabel}>X Coordinate</Text>
                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                        {renderColButton('(None)', coordXCol === '', () => setCoordXCol(''))}
                                        {cols.map(col => renderColButton(col, coordXCol === col, () => setCoordXCol(col)))}
                                    </View>
                                </View>
                                <View style={{ width: 1, backgroundColor: '#E5E7EB' }} />
                                <View style={{ flex: 1 }}>
                                    <Text style={wStyles.sectionLabel}>Y Coordinate</Text>
                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                        {renderColButton('(None)', coordYCol === '', () => setCoordYCol(''))}
                                        {cols.map(col => renderColButton(col, coordYCol === col, () => setCoordYCol(col)))}
                                    </View>
                                </View>
                                <View style={{ width: 1, backgroundColor: '#E5E7EB' }} />
                                <View style={{ flex: 1 }}>
                                    <Text style={wStyles.sectionLabel}>Z Coordinate (optional)</Text>
                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                        {renderColButton('(None)', coordZCol === '', () => setCoordZCol(''))}
                                        {cols.map(col => renderColButton(col, coordZCol === col, () => setCoordZCol(col)))}
                                    </View>
                                </View>
                            </View>
                        </View>
                    )}

                    {/* ── Step 3: Hierarchy ── */}
                    {step === 3 && (
                        <View>
                            <Text style={wStyles.stepTitle}>Step 3: Define Hierarchy</Text>
                            <Text style={wStyles.stepHint}>Select columns that define the grouping hierarchy (e.g. Building → Floor → Zone → Room). Order matters — top level first.</Text>
                            <Text style={wStyles.sectionLabel}>Available Columns (tap to add)</Text>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                                {cols.filter(c => !hierarchyCols.includes(c)).map(col =>
                                    renderColButton(col, false, () => setHierarchyCols([...hierarchyCols, col]))
                                )}
                            </View>
                            {hierarchyCols.length > 0 && (
                                <View style={{ marginTop: 4 }}>
                                    <Text style={wStyles.sectionLabel}>Hierarchy Order (top → bottom)</Text>
                                    {hierarchyCols.map((col, idx) => (
                                        <View key={col} style={wStyles.orderItem}>
                                            <Text style={wStyles.orderNum}>{idx + 1}</Text>
                                            <Text style={wStyles.orderLabel}>{col}</Text>
                                            <View style={{ flexDirection: 'row', gap: 4 }}>
                                                <TouchableOpacity onPress={() => moveUp(hierarchyCols, setHierarchyCols, idx)}>
                                                    <Ionicons name="arrow-up" size={16} color="#818CF8" />
                                                </TouchableOpacity>
                                                <TouchableOpacity onPress={() => moveDown(hierarchyCols, setHierarchyCols, idx)}>
                                                    <Ionicons name="arrow-down" size={16} color="#818CF8" />
                                                </TouchableOpacity>
                                                <TouchableOpacity onPress={() => setHierarchyCols(hierarchyCols.filter(c => c !== col))}>
                                                    <Ionicons name="close-circle" size={16} color="#EF4444" />
                                                </TouchableOpacity>
                                            </View>
                                        </View>
                                    ))}
                                </View>
                            )}
                        </View>
                    )}

                    {/* ── Step 4: Status Columns ── */}
                    {step === 4 && (
                        <View>
                            <Text style={wStyles.stepTitle}> Step 4: Status Tracking Columns </Text>
                            <Text style={wStyles.stepHint}> Select tracking columns. Pick existing ones or add custom columns if they don't exist in the file.</Text>

                            {statusCols.length > 0 && (
                                <View style={{ marginBottom: 16 }}>
                                    <Text style={wStyles.sectionLabel}> Selected Status Columns </Text>
                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                        {statusCols.map(col => (
                                            <TouchableOpacity key={col} style={[wStyles.colChip, wStyles.colChipSelected]} onPress={() => setStatusCols(statusCols.filter(c => c !== col))}>
                                                <Text style={[wStyles.colChipText, wStyles.colChipTextSelected]}>{col}</Text>
                                                <Ionicons name="close-circle" size={14} color="#EF4444" />
                                            </TouchableOpacity>
                                        ))}
                                    </View>
                                </View>
                            )}

                            <Text style={wStyles.sectionLabel}> Available File Columns </Text>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
                                {cols.filter(c => !statusCols.includes(c)).length === 0 && <Text style={{ color: '#64748B', fontSize: 13, fontStyle: 'italic', paddingVertical: 4 }}>All available file columns selected</Text>}
                                {cols.filter(c => !statusCols.includes(c)).map(col => renderColButton(col, false, () => setStatusCols([...statusCols, col])))}
                            </View>

                            <View style={{ marginTop: 8, padding: 16, backgroundColor: '#F8FAFC', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0' }}>
                                <Text style={{ fontSize: 13, fontWeight: '700', color: '#334155', marginBottom: 8 }}> Add Custom Status Column </Text>
                                <View style={{ flexDirection: 'row', gap: 8 }}>
                                    <TextInput
                                        style={{ flex: 1, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, color: '#0F172A' }}
                                        value={customStatus}
                                        onChangeText={setCustomStatus}
                                        placeholder="e.g. Needs Inspection"
                                        placeholderTextColor="#94A3B8"
                                        onSubmitEditing={() => {
                                            if (customStatus.trim() && !statusCols.includes(customStatus.trim())) {
                                                setStatusCols([...statusCols, customStatus.trim()]);
                                                setCustomStatus('');
                                            }
                                        }}
                                    />
                                    <TouchableOpacity
                                        style={{ backgroundColor: '#4F46E5', borderRadius: 8, paddingHorizontal: 16, justifyContent: 'center' }}
                                        onPress={() => {
                                            if (customStatus.trim() && !statusCols.includes(customStatus.trim())) {
                                                setStatusCols([...statusCols, customStatus.trim()]);
                                                setCustomStatus('');
                                            }
                                        }}
                                    >
                                        <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>Add</Text>
                                    </TouchableOpacity>
                                </View>
                            </View>
                        </View>
                    )}

                    {/* ── Step 5: Sheet / Page Mapping (only when drawings exist) ── */}
                    {step === 5 && drawings.length > 0 && (
                        <View>
                            <Text style={wStyles.stepTitle}>Step 5: Sheet → Drawing Mapping</Text>
                            <Text style={wStyles.stepHint}>
                                Pick the Excel column that holds the drawing/sheet name. Then assign each unique value in that column to one of the uploaded PDF pages.
                                Rows with an empty cell or an unmapped value will not appear on any drawing.
                            </Text>

                            <Text style={wStyles.sectionLabel}>Sheet Name Column</Text>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                                {renderColButton('(Skip — no mapping)', pageNameCol === '', () => {
                                    setPageNameCol('');
                                    setDistinctPageValues([]);
                                    setPageMapping({});
                                    setPageValuesError('');
                                })}
                                {cols.map(col => renderColButton(col, pageNameCol === col, async () => {
                                    setPageNameCol(col);
                                    setDistinctPageValues([]);
                                    setPageMapping({});
                                    setPageValuesError('');
                                    if (!projectId || !preview.file_id) return;
                                    try {
                                        setLoadingPageValues(true);
                                        const res = await uploadApi.getColumnValues(projectId, preview.file_id, col);
                                        setDistinctPageValues(res.data.values || []);
                                    } catch (e: any) {
                                        setPageValuesError(e?.response?.data?.detail || 'Failed to load column values');
                                        setDistinctPageValues([]);
                                    } finally {
                                        setLoadingPageValues(false);
                                    }
                                }))}
                            </View>

                            {pageNameCol !== '' && (
                                <View>
                                    {loadingPageValues && (
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 }}>
                                            <ActivityIndicator size="small" color="#0696D7" />
                                            <Text style={{ fontSize: 13, color: '#64748B' }}>Loading distinct values…</Text>
                                        </View>
                                    )}
                                    {pageValuesError !== '' && (
                                        <View style={{ padding: 12, backgroundColor: '#FEF2F2', borderRadius: 6, borderWidth: 1, borderColor: '#FECACA', marginBottom: 12 }}>
                                            <Text style={{ color: '#DC2626', fontSize: 13, fontWeight: '600' }}>Could not load values: {pageValuesError}</Text>
                                            <Text style={{ color: '#991B1B', fontSize: 12, marginTop: 4 }}>Make sure the backend server is running and try selecting the column again.</Text>
                                        </View>
                                    )}
                                    {!loadingPageValues && pageValuesError === '' && distinctPageValues.length === 0 && pageNameCol !== '' && (
                                        <Text style={{ color: '#94A3B8', fontSize: 13, fontStyle: 'italic', paddingVertical: 8 }}>
                                            No distinct values found in "{pageNameCol}"
                                        </Text>
                                    )}
                                    {!loadingPageValues && distinctPageValues.length > 0 && (
                                        <View>
                                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                                                <Text style={wStyles.sectionLabel}>Map Values → PDF Pages</Text>
                                                <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, backgroundColor: Object.keys(pageMapping).length === distinctPageValues.length ? '#DCFCE7' : '#FEF9C3', borderWidth: 1, borderColor: Object.keys(pageMapping).length === distinctPageValues.length ? '#86EFAC' : '#FDE047' }}>
                                                    <Text style={{ fontSize: 11, fontWeight: '700', color: Object.keys(pageMapping).length === distinctPageValues.length ? '#15803D' : '#854D0E' }}>
                                                        {Object.keys(pageMapping).length}/{distinctPageValues.length} mapped
                                                    </Text>
                                                </View>
                                            </View>
                                            {distinctPageValues.map((val, idx) => {
                                                const mappedId = pageMapping[val];
                                                const mappedDrawing = mappedId ? drawings.find(d => d.id === mappedId) : null;
                                                const mappedLabel = mappedDrawing
                                                    ? `Page ${drawings.indexOf(mappedDrawing) + 1}: ${mappedDrawing.original_filename}`
                                                    : 'Unmapped';
                                                const isOpen = openDropdownVal === val;

                                                const dropdownOptions = [
                                                    { id: '__unmapped__', label: 'Unmapped' },
                                                    ...drawings.map((d, di) => ({ id: d.id, label: `Page ${di + 1}: ${d.original_filename}` })),
                                                ];

                                                return (
                                                    <View key={val} style={{ marginBottom: 8, borderRadius: 6, borderWidth: 1, borderColor: mappedDrawing ? '#86EFAC' : '#E2E8F0', backgroundColor: mappedDrawing ? '#F0FDF4' : '#FAFAFA' }}>
                                                        {/* Row header */}
                                                        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10 }}>
                                                            <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: mappedDrawing ? '#22C55E' : '#CBD5E1', justifyContent: 'center', alignItems: 'center', marginRight: 10 }}>
                                                                <Text style={{ fontSize: 10, fontWeight: '800', color: '#FFF' }}>{idx + 1}</Text>
                                                            </View>
                                                            {/* Value name */}
                                                            <Text style={{ fontSize: 13, fontWeight: '700', color: '#1A1A1A', flex: 1 }} numberOfLines={1}>{val}</Text>
                                                            {/* Dropdown trigger */}
                                                            <TouchableOpacity
                                                                onPress={() => setOpenDropdownVal(isOpen ? null : val)}
                                                                style={{
                                                                    flexDirection: 'row', alignItems: 'center', gap: 6,
                                                                    paddingHorizontal: 10, paddingVertical: 6,
                                                                    borderRadius: 6, borderWidth: 1,
                                                                    borderColor: mappedDrawing ? '#86EFAC' : '#CBD5E1',
                                                                    backgroundColor: mappedDrawing ? '#DCFCE7' : '#F8FAFC',
                                                                    minWidth: 160, maxWidth: 260,
                                                                }}
                                                            >
                                                                <Text style={{ fontSize: 12, color: mappedDrawing ? '#15803D' : '#64748B', fontWeight: mappedDrawing ? '700' : '400', flex: 1 }} numberOfLines={1}>
                                                                    {mappedLabel}
                                                                </Text>
                                                                <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={13} color={mappedDrawing ? '#15803D' : '#94A3B8'} />
                                                            </TouchableOpacity>
                                                        </View>

                                                        {/* Inline dropdown list */}
                                                        {isOpen && (
                                                            <View style={{ marginHorizontal: 12, marginBottom: 8, borderRadius: 6, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', overflow: 'hidden', maxHeight: 220 }}>
                                                                <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                                                                    {dropdownOptions.map((opt) => {
                                                                        const isSelected = opt.id === '__unmapped__' ? !mappedId : opt.id === mappedId;
                                                                        return (
                                                                            <TouchableOpacity
                                                                                key={opt.id}
                                                                                onPress={() => {
                                                                                    if (opt.id === '__unmapped__') {
                                                                                        setPageMapping(prev => { const n = { ...prev }; delete n[val]; return n; });
                                                                                    } else {
                                                                                        setPageMapping(prev => ({ ...prev, [val]: opt.id }));
                                                                                    }
                                                                                    setOpenDropdownVal(null);
                                                                                }}
                                                                                style={{
                                                                                    flexDirection: 'row', alignItems: 'center',
                                                                                    paddingHorizontal: 12, paddingVertical: 9,
                                                                                    backgroundColor: isSelected ? '#EFF6FF' : '#FFFFFF',
                                                                                    borderBottomWidth: 1, borderBottomColor: '#F1F5F9',
                                                                                }}
                                                                            >
                                                                                <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: isSelected ? '#0696D7' : '#CBD5E1', backgroundColor: isSelected ? '#0696D7' : 'transparent', marginRight: 10, justifyContent: 'center', alignItems: 'center' }}>
                                                                                    {isSelected && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFF' }} />}
                                                                                </View>
                                                                                <Text style={{ fontSize: 13, color: isSelected ? '#0570AB' : '#334155', fontWeight: isSelected ? '700' : '400', flex: 1 }} numberOfLines={1}>
                                                                                    {opt.label}
                                                                                </Text>
                                                                            </TouchableOpacity>
                                                                        );
                                                                    })}
                                                                </ScrollView>
                                                            </View>
                                                        )}
                                                    </View>
                                                );
                                            })}
                                            {Object.keys(pageMapping).length < distinctPageValues.length && (
                                                <View style={{ padding: 10, backgroundColor: '#FFFBEB', borderRadius: 6, borderWidth: 1, borderColor: '#FDE68A', marginTop: 4 }}>
                                                    <Text style={{ fontSize: 12, color: '#92400E' }}>
                                                        {distinctPageValues.length - Object.keys(pageMapping).length} value(s) are unmapped — those rows will have no drawing assignment.
                                                    </Text>
                                                </View>
                                            )}
                                        </View>
                                    )}
                                </View>
                            )}
                        </View>
                    )}
                </ScrollView>

                {/* Sample Data Preview — shown only on step 1 */}
                {step === 1 && preview.sample_rows.length > 0 && (
                    <View style={[wStyles.previewBox, { marginTop: 0 }]}>
                        <Text style={wStyles.previewTitle}>Sample Data (first row)</Text>
                        <ScrollView showsVerticalScrollIndicator={true} style={{ maxHeight: 120 }}>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 0 }}>
                                {Object.entries(preview.sample_rows[0]).map(([k, v]) => (
                                    <View key={k} style={[wStyles.previewRow, { width: '50%', paddingRight: 12 }]}>
                                        <Text style={wStyles.previewKey} numberOfLines={1}>{k}</Text>
                                        <Text style={[wStyles.previewVal, { maxWidth: '55%' }]} numberOfLines={1}>{v != null ? String(v) : '—'}</Text>
                                    </View>
                                ))}
                            </View>
                        </ScrollView>
                    </View>
                )}

                {/* Navigation Buttons */}
                <View style={wStyles.footer}>
                    {step > 1 && (
                        <TouchableOpacity style={wStyles.backBtn} onPress={() => setStep(step - 1)}>
                            <Ionicons name="arrow-back" size={16} color="#94A3B8" />
                            <Text style={wStyles.backBtnText}> Back </Text>
                        </TouchableOpacity>
                    )}
                    <View style={{ flex: 1 }} />
                    {step < (drawings.length > 0 ? 5 : 4) ? (
                        <TouchableOpacity
                            style={[wStyles.nextBtn, step === 1 && !uniqueIdCol && wStyles.nextBtnDisabled]}
                            onPress={() => { if (step === 1 && !uniqueIdCol) return; setStep(step + 1); }}
                        >
                            <Text style={wStyles.nextBtnText}> Next </Text>
                            <Ionicons name="arrow-forward" size={16} color="#FFF" />
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity style={wStyles.confirmBtn} onPress={handleConfirm}>
                            <Ionicons name="checkmark-circle" size={18} color="#FFF" />
                            <Text style={wStyles.confirmBtnText}> Confirm & Import </Text>
                        </TouchableOpacity>
                    )}
                </View>
            </View>
        </View>
    );
}
