/**
 * Login Screen — email + OTP flow
 */
import React, { useState } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    StyleSheet,
    ActivityIndicator,
    KeyboardAvoidingView,
    Platform,
    Image,
} from 'react-native';
import { useRouter } from 'expo-router';
import { authApi, getApiBaseUrlForDisplay, tokenStore } from '../../services/api';

export default function LoginScreen() {
    const router = useRouter();
    const [email, setEmail] = useState('');
    const [code, setCode] = useState('');
    const [step, setStep] = useState<'email' | 'code'>('email');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    // In DEBUG mode the backend returns the OTP in the response
    const [debugCode, setDebugCode] = useState('');

    const handleRequestCode = async () => {
        if (!email.trim()) { setError('Enter your email'); return; }
        setError('');
        setLoading(true);
        try {
            const res = await authApi.requestCode(email.trim().toLowerCase());
            // DEBUG mode: backend returns the code in the response
            if (res.data?.code) {
                setDebugCode(res.data.code);
                setCode(res.data.code); // pre-fill for convenience
            }
            setStep('code');
        } catch (e: any) {
            const detail = e?.response?.data?.detail;
            const timedOut = e?.code === 'ECONNABORTED';
            const network =
                !e?.response &&
                (e?.message === 'Network Error' || timedOut || e?.code === 'ERR_NETWORK');
            setError(
                detail ??
                    (timedOut
                        ? `Request timed out (${getApiBaseUrlForDisplay()}). Check backend and Wi‑Fi.`
                        : network
                          ? `Cannot reach API at ${getApiBaseUrlForDisplay()}. Same Wi‑Fi as PC, backend on port 8035 (py -3.12 run.py), Windows Firewall allows TCP 8035.`
                          : 'Failed to send code'),
            );
        } finally {
            setLoading(false);
        }
    };

    const handleVerifyCode = async () => {
        if (!code.trim()) { setError('Enter the code'); return; }
        setError('');
        setLoading(true);
        try {
            const res = await authApi.verifyCode(email.trim().toLowerCase(), code.trim());
            await tokenStore.set(res.data.access_token);
            router.replace('/');
        } catch (e: any) {
            const detail = e?.response?.data?.detail;
            const timedOut = e?.code === 'ECONNABORTED';
            const network =
                !e?.response &&
                (e?.message === 'Network Error' || timedOut || e?.code === 'ERR_NETWORK');
            setError(
                detail ??
                    (timedOut
                        ? 'Sign-in timed out. Check backend and Wi‑Fi.'
                        : network
                          ? `Cannot reach API at ${getApiBaseUrlForDisplay()}.`
                          : 'Invalid or expired code'),
            );
        } finally {
            setLoading(false);
        }
    };

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <View style={styles.bgGlowTop} />
            <View style={styles.bgGlowBottom} />
            <View style={styles.card}>
                <View style={styles.brandBlock}>
                    <View style={styles.logoWrap}>
                        <Image
                            source={require('../../assets/favicon.png')}
                            style={styles.logo}
                            resizeMode="contain"
                        />
                    </View>
                    <Text style={styles.subtitle}>Progress Tracking</Text>
                </View>

                {step === 'email' ? (
                    <>
                        <Text style={styles.label}>Email address</Text>
                        <TextInput
                            style={styles.input}
                            value={email}
                            onChangeText={setEmail}
                            placeholder="you@example.com"
                            placeholderTextColor="#6B7280"
                            keyboardType="email-address"
                            autoCapitalize="none"
                            autoCorrect={false}
                            onSubmitEditing={handleRequestCode}
                        />
                        {error ? <Text style={styles.error}>{error}</Text> : null}
                        <TouchableOpacity style={styles.btn} onPress={handleRequestCode} disabled={loading}>
                            {loading
                                ? <ActivityIndicator color="#fff" />
                                : <Text style={styles.btnText}>Send Code</Text>}
                        </TouchableOpacity>
                    </>
                ) : (
                    <>
                        <Text style={styles.label}>Enter the code sent to</Text>
                        <Text style={styles.emailHint}>{email}</Text>
                        {debugCode ? (
                            <Text style={styles.debugHint}>Dev mode — code: {debugCode}</Text>
                        ) : null}
                        <TextInput
                            style={styles.input}
                            value={code}
                            onChangeText={setCode}
                            placeholder="6-digit code"
                            placeholderTextColor="#6B7280"
                            keyboardType="number-pad"
                            autoFocus
                            onSubmitEditing={handleVerifyCode}
                        />
                        {error ? <Text style={styles.error}>{error}</Text> : null}
                        <TouchableOpacity style={styles.btn} onPress={handleVerifyCode} disabled={loading}>
                            {loading
                                ? <ActivityIndicator color="#fff" />
                                : <Text style={styles.btnText}>Sign in</Text>}
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => { setStep('email'); setError(''); setDebugCode(''); setCode(''); }}>
                            <Text style={styles.back}>← Back</Text>
                        </TouchableOpacity>
                    </>
                )}
            </View>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#031325',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
        position: 'relative',
        overflow: 'hidden',
    },
    bgGlowTop: {
        position: 'absolute',
        top: -120,
        right: -60,
        width: 280,
        height: 280,
        borderRadius: 140,
        backgroundColor: 'rgba(245, 115, 22, 0.18)',
    },
    bgGlowBottom: {
        position: 'absolute',
        bottom: -130,
        left: -70,
        width: 300,
        height: 300,
        borderRadius: 150,
        backgroundColor: 'rgba(14, 116, 144, 0.18)',
    },
    card: {
        width: '100%',
        maxWidth: 400,
        backgroundColor: 'rgba(10, 23, 40, 0.95)',
        borderRadius: 20,
        padding: 32,
        borderWidth: 1,
        borderColor: '#1B3556',
        boxShadow: '0px 14px 20px rgba(0, 0, 0, 0.30)',
        elevation: 8,
    },
    brandBlock: {
        alignItems: 'center',
        marginBottom: 26,
    },
    logoWrap: {
        width: 150,
        height: 150,
        borderRadius: 22,
        backgroundColor: '#1D4670',
        borderWidth: 1,
        borderColor: '#2D5D8E',
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 14,
        boxShadow: '0px 10px 18px rgba(11, 29, 50, 0.35)',
        elevation: 6,
    },
    logo: {
        width: 138,
        height: 138,
    },
    subtitle: {
        fontSize: 16,
        color: '#E2E8F0',
        textAlign: 'center',
        fontWeight: '800',
        letterSpacing: 0.5,
        textTransform: 'uppercase',
    },
    label: {
        fontSize: 13,
        color: '#9CA3AF',
        marginBottom: 8,
    },
    emailHint: {
        fontSize: 14,
        color: '#F9FAFB',
        fontWeight: '600',
        marginBottom: 16,
    },
    debugHint: {
        fontSize: 12,
        color: '#F59E0B',
        backgroundColor: '#1F1307',
        padding: 8,
        borderRadius: 6,
        marginBottom: 12,
        fontFamily: 'monospace',
    },
    input: {
        backgroundColor: '#1F2937',
        borderWidth: 1,
        borderColor: '#374151',
        borderRadius: 8,
        paddingHorizontal: 14,
        paddingVertical: 12,
        color: '#F9FAFB',
        fontSize: 15,
        marginBottom: 16,
    },
    btn: {
        backgroundColor: '#2563EB',
        borderRadius: 8,
        paddingVertical: 13,
        alignItems: 'center',
        marginBottom: 12,
    },
    btnText: {
        color: '#fff',
        fontSize: 15,
        fontWeight: '700',
    },
    back: {
        color: '#6B7280',
        fontSize: 13,
        textAlign: 'center',
        marginTop: 4,
    },
    error: {
        color: '#EF4444',
        fontSize: 13,
        marginBottom: 12,
    },
});
