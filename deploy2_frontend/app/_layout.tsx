/**
 * Root layout with Expo Router.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack, useRouter, useSegments, useRootNavigationState } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { adminApi, initializeOfflineSync, tokenStore } from '../services/api';

function AuthGuard({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const segments = useSegments();
    const navigationState = useRootNavigationState();
    const [authReady, setAuthReady] = useState(false);
    const [hasToken, setHasToken] = useState(false);

    useEffect(() => {
        initializeOfflineSync();

        let cancelled = false;
        (async () => {
            const sync = tokenStore.getSync();
            const token = sync || (await tokenStore.get());
            if (!token) {
                if (!cancelled) {
                    setHasToken(false);
                    setAuthReady(true);
                }
                return;
            }
            try {
                await adminApi.getMe();
                if (!cancelled) setHasToken(true);
            } catch (e: any) {
                const status = e?.response?.status;
                if (status === 401 || status === 403) {
                    await tokenStore.clear();
                    if (!cancelled) setHasToken(false);
                } else {
                    // Network/server error — keep existing token so the app can retry.
                    if (!cancelled) setHasToken(true);
                }
            } finally {
                if (!cancelled) setAuthReady(true);
            }
        })();
        return () => {
            cancelled = true;
        };
    // Only verify the token once on mount.  The redirect logic below (second
    // useEffect) still runs on every segments change and handles routing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!navigationState?.key || !authReady) return;

        const inLogin = segments[0] === 'login';

        if (hasToken && inLogin) {
            router.replace('/');
            return;
        }
        if (!hasToken && !inLogin) {
            // Re-check synchronously in case login just stored the token
            // (the mount-time token check runs once and won't reflect a token
            // that was saved after mount).
            const freshToken = tokenStore.getSync();
            if (freshToken) {
                setHasToken(true);
                return;
            }
            router.replace('/login');
        }
    }, [segments, navigationState?.key, authReady, hasToken, router]);

    if (!authReady) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#030712' }}>
                <ActivityIndicator size="large" color="#0696D7" />
            </View>
        );
    }

    return <>{children}</>;
}

export default function RootLayout() {
    return (
        <>
            <StatusBar style="light" />
            <AuthGuard>
                <Stack
                    screenOptions={{
                        headerStyle: { backgroundColor: '#030712' },
                        headerTintColor: '#E2E8F0',
                        headerTitleStyle: { fontWeight: '800', fontSize: 17 },
                        headerShadowVisible: false,
                        contentStyle: { backgroundColor: '#030712' },
                        headerBackButtonMenuEnabled: false,
                    }}
                >
                    <Stack.Screen name="login" options={{ headerShown: false }} />
                    <Stack.Screen name="index" options={{ headerShown: false }} />
                    <Stack.Screen name="project/[id]" options={{ headerShown: false }} />
                    <Stack.Screen name="admin" options={{ headerShown: false }} />
                </Stack>
            </AuthGuard>
        </>
    );
}
