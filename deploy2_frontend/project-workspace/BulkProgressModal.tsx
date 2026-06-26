/**
 * BulkProgressModal — shared progress overlay for two use-cases:
 *
 * 1. DETERMINATE (bulk status update):
 *    Pass done / total — shows a filled progress bar + "X / N updated" counter.
 *
 * 2. INDETERMINATE (upload operations):
 *    Pass indeterminate=true — shows an animated shimmer bar + step label.
 *    Use stepLabel to describe the current server-side phase.
 *
 * Complete state (both modes):
 *    Set complete=true — bar turns green, summaryLabel replaces counter,
 *    and a "Close" button appears.
 */
import React, { useEffect, useRef } from 'react';
import {
    Modal,
    View,
    Text,
    TouchableOpacity,
    ActivityIndicator,
    StyleSheet,
    Animated,
    Easing,
} from 'react-native';
import { convertShadowStyles } from '@/utils/shadow';

interface Props {
    visible: boolean;
    complete: boolean;
    /** Main title, e.g. "Updating Assets…" or "Uploading Drawing…" */
    label?: string;
    /** Sub-label shown below the bar while in progress, e.g. "Processing PDF pages…" */
    stepLabel?: string;
    /** Shown when complete=true, e.g. "3 pages added" or "1,245 rows imported" */
    summaryLabel?: string;
    /** Orange warning badge shown on completion, e.g. "402 rows skipped — duplicate IDs" */
    warningNote?: string;

    // ── Determinate mode (chunked bulk update) ──
    /** Pass done + total for a filled progress bar with X/N counter */
    done?: number;
    total?: number;

    // ── Indeterminate mode (single back-end call) ──
    /** Animated shimmer bar; hides fraction counter */
    indeterminate?: boolean;

    onClose: () => void;
}

export function BulkProgressModal({
    visible,
    complete,
    label = 'Processing…',
    stepLabel,
    summaryLabel,
    warningNote,
    done = 0,
    total = 0,
    indeterminate = false,
    onClose,
}: Props) {
    // Determinate fill width
    const pct = !indeterminate && total > 0
        ? Math.min(100, Math.round((done / total) * 100))
        : complete ? 100 : 0;

    // Shimmer animation for indeterminate bar
    const shimmer = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        if (!indeterminate || complete) {
            shimmer.setValue(0);
            return;
        }
        const loop = Animated.loop(
            Animated.timing(shimmer, {
                toValue: 1,
                duration: 1400,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: false,
            }),
        );
        loop.start();
        return () => loop.stop();
    }, [indeterminate, complete, shimmer]);

    const shimmerWidth = shimmer.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: ['0%', '70%', '0%'],
    });
    const shimmerLeft = shimmer.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: ['0%', '15%', '100%'],
    });

    return (
        <Modal
            transparent
            animationType="fade"
            visible={visible}
            onRequestClose={complete ? onClose : undefined}
        >
            <View style={s.overlay}>
                <View style={s.card}>

                    {/* ── Title ── */}
                    <Text style={[s.title, complete && s.titleDone]}>
                        {complete ? '✓  Complete' : label}
                    </Text>

                    {/* ── Progress bar ── */}
                    <View style={s.track}>
                        {indeterminate && !complete ? (
                            /* Animated shimmer sweep */
                            <Animated.View
                                style={[
                                    s.fill,
                                    s.shimmer,
                                    { width: shimmerWidth, left: shimmerLeft },
                                ]}
                            />
                        ) : (
                            /* Determinate / completed fill */
                            <View
                                style={[
                                    s.fill,
                                    { width: `${pct}%` as any },
                                    complete && s.fillDone,
                                ]}
                            />
                        )}
                    </View>

                    {/* ── Percentage label (determinate only) ── */}
                    {!indeterminate && (
                        <Text style={s.pct}>{pct}%</Text>
                    )}

                    {/* ── Counter / summary ── */}
                    {complete ? (
                        summaryLabel ? (
                            <Text style={s.summary}>{summaryLabel}</Text>
                        ) : !indeterminate && total > 0 ? (
                            <Text style={s.counter}>
                                <Text style={s.countBold}>{total.toLocaleString()}</Text>
                                {' / '}
                                <Text style={s.countBold}>{total.toLocaleString()}</Text>
                                {' complete'}
                            </Text>
                        ) : null
                    ) : !indeterminate && total > 0 ? (
                        <Text style={s.counter}>
                            <Text style={s.countBold}>{done.toLocaleString()}</Text>
                            {' / '}
                            <Text style={s.countBold}>{total.toLocaleString()}</Text>
                            {' updated'}
                        </Text>
                    ) : null}

                    {/* ── Step label (in-progress only) ── */}
                    {!complete && stepLabel ? (
                        <Text style={s.stepLabel}>{stepLabel}</Text>
                    ) : null}

                    {/* ── Warning badge (skipped rows, etc.) ── */}
                    {complete && warningNote ? (
                        <View style={s.warnBadge}>
                            <Text style={s.warnIcon}>⚠</Text>
                            <Text style={s.warnText}>{warningNote}</Text>
                        </View>
                    ) : null}

                    {/* ── Spinner row or Close button ── */}
                    {complete ? (
                        <TouchableOpacity style={s.btn} onPress={onClose} activeOpacity={0.8}>
                            <Text style={s.btnText}>Close</Text>
                        </TouchableOpacity>
                    ) : (
                        <View style={s.spinnerRow}>
                            <ActivityIndicator color="#1E3A5F" size="small" />
                            <Text style={s.waitText}>Please wait…</Text>
                        </View>
                    )}

                </View>
            </View>
        </Modal>
    );
}

const BLUE = '#1E3A5F';
const GREEN = '#16A34A';

const s = StyleSheet.create(convertShadowStyles({
    overlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.55)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    card: {
        width: 320,
        backgroundColor: '#FFFFFF',
        borderRadius: 16,
        paddingVertical: 28,
        paddingHorizontal: 28,
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.18,
        shadowRadius: 12,
        elevation: 8,
    },

    title: {
        fontSize: 17,
        fontWeight: '700',
        color: BLUE,
        marginBottom: 20,
        textAlign: 'center',
    },
    titleDone: { color: GREEN },

    track: {
        width: '100%',
        height: 10,
        backgroundColor: '#E5E7EB',
        borderRadius: 5,
        overflow: 'hidden',
        marginBottom: 8,
    },
    fill: {
        position: 'absolute',
        height: '100%',
        backgroundColor: BLUE,
        borderRadius: 5,
    },
    shimmer: {
        backgroundColor: BLUE,
        opacity: 0.75,
    },
    fillDone: { backgroundColor: GREEN },

    pct: {
        fontSize: 13,
        color: '#6B7280',
        marginBottom: 10,
        alignSelf: 'flex-end',
    },

    counter: {
        fontSize: 15,
        color: '#374151',
        marginBottom: 18,
        textAlign: 'center',
    },
    countBold: { fontWeight: '800', color: '#111827' },

    summary: {
        fontSize: 14,
        fontWeight: '700',
        color: '#111827',
        marginBottom: 18,
        textAlign: 'center',
    },

    stepLabel: {
        fontSize: 12,
        color: '#6B7280',
        marginBottom: 18,
        textAlign: 'center',
    },

    spinnerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        marginTop: 4,
    },
    waitText: { fontSize: 13, color: '#6B7280' },

    warnBadge: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 6,
        backgroundColor: '#FFFBEB',
        borderWidth: 1,
        borderColor: '#FDE68A',
        borderRadius: 8,
        paddingVertical: 8,
        paddingHorizontal: 12,
        marginBottom: 16,
        width: '100%',
    },
    warnIcon: { fontSize: 13, color: '#D97706', lineHeight: 18 },
    warnText: { flex: 1, fontSize: 12, color: '#92400E', fontWeight: '600', lineHeight: 18 },

    btn: {
        marginTop: 4,
        backgroundColor: BLUE,
        borderRadius: 8,
        paddingVertical: 10,
        paddingHorizontal: 36,
    },
    btnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
}));
