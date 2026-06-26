/**
 * API service for communicating with the FastAPI backend.
 *
 * Targets: Expo (iOS, Android) and Expo Web (`npm run web` — react-native-web).
 * Set `EXPO_PUBLIC_API_BASE_URL` for physical devices, LAN dev, production, or any WebView that loads pages hitting this API.
 *
 * Token storage:
 * - Web: localStorage
 * - Mobile: expo-secure-store (+ in-memory cache for sync URL helpers)
 */
import axios from 'axios';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { getExpoGoProjectConfig } from 'expo';
import * as SecureStore from 'expo-secure-store';

// Lazy native-only modules — only required on iOS/Android at runtime so the
// web Metro bundle never tries to resolve them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getAsyncStorage(): any {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@react-native-async-storage/async-storage').default;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getNetInfo(): any {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@react-native-community/netinfo').default;
}

/** Backend listen port when running API locally (matches backend PORT in .env). */
const DEV_API_DEFAULT_PORT = 8035;

function isLocalhostHost(host: string): boolean {
    const h = host.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
}

/** Hostname from exp://192.168.x.x:8081, debuggerHost, or http://host:port/... */
function hostFromDevUri(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
        const withScheme = trimmed.includes('://') ? trimmed : `http://${trimmed}`;
        const host = new URL(withScheme).hostname;
        if (host && !isLocalhostHost(host)) return host;
    } catch {
        const host = trimmed.includes(':') ? trimmed.split(':')[0] : trimmed;
        if (host && !isLocalhostHost(host)) return host;
    }
    return null;
}

/** PC LAN IP from Expo Metro (same host as exp://192.168.x.x:8081 on a physical phone). */
function getMetroLanHost(): string | null {
    const envLan = process.env.EXPO_PUBLIC_DEV_LAN_HOST?.trim();
    if (envLan) {
        const fromEnv = hostFromDevUri(envLan);
        if (fromEnv) return fromEnv;
    }

    const candidates: string[] = [];
    const projectDbg = getExpoGoProjectConfig()?.debuggerHost;
    if (typeof projectDbg === 'string') candidates.push(projectDbg);
    const expoGo = Constants.expoGoConfig as { debuggerHost?: string } | null;
    if (typeof expoGo?.debuggerHost === 'string') candidates.push(expoGo.debuggerHost);
    const hostUri = (Constants.expoConfig as { hostUri?: string } | null)?.hostUri;
    if (typeof hostUri === 'string') candidates.push(hostUri);
    if (typeof Constants.linkingUri === 'string') candidates.push(Constants.linkingUri);

    for (const raw of candidates) {
        const host = hostFromDevUri(raw);
        if (host) return host;
    }
    return null;
}

/** Web opened via http://192.168.x.x:8034 — API must use the same host, not 127.0.0.1. */
function getWebDevApiHost(port: string): string | null {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
    const host = window.location.hostname;
    if (!host || isLocalhostHost(host)) return null;
    return `http://${host}:${port}`;
}

/** True only for Android emulator — 10.0.2.2 does not work on a physical phone. */
function isAndroidEmulator(): boolean {
    if (Platform.OS !== 'android') return false;
    // Expo Go can report isDevice=false on real hardware; LAN/Metro host means use LAN, not 10.0.2.2.
    if (getMetroLanHost()) return false;
    return Constants.isDevice === false;
}

/** Map localhost .env URL to a host the current native runtime can reach. */
function resolveNativeDevApiUrl(envPort: string): string | null {
    const lan = getMetroLanHost();
    if (lan) return `http://${lan}:${envPort}`;
    if (isAndroidEmulator()) {
        return `http://10.0.2.2:${envPort}`;
    }
    if (Platform.OS === 'ios' && Constants.isDevice === false) {
        return `http://127.0.0.1:${envPort}`;
    }
    return null;
}

const getBaseUrl = () => {
    const port = DEV_API_DEFAULT_PORT;
    const envBase = process.env.EXPO_PUBLIC_API_BASE_URL as string | undefined;
    if (envBase && typeof envBase === 'string' && envBase.trim()) {
        const trimmed = envBase.trim().replace(/\/+$/, '');
        try {
            const url = new URL(trimmed);
            const envPort = url.port || String(port);
            if (isLocalhostHost(url.hostname)) {
                const webLan = getWebDevApiHost(envPort);
                if (webLan) return webLan;
                if (Platform.OS !== 'web') {
                    const native = resolveNativeDevApiUrl(envPort);
                    if (native) return native;
                }
            }
        } catch {
            /* use trimmed as-is */
        }
        return trimmed;
    }
    const webLan = getWebDevApiHost(String(port));
    if (webLan) return webLan;
    if (Platform.OS === 'web') {
        return `http://127.0.0.1:${port}`;
    }
    const native = resolveNativeDevApiUrl(String(port));
    if (native) return native;
    return `http://127.0.0.1:${port}`;
};

/** Exposed for clearer login/network error messages on device. */
export function getApiBaseUrlForDisplay(): string {
    return getBaseUrl();
}

// Compute once at module load — EXPO_PUBLIC_API_BASE_URL is build-time and
// Platform/window state doesn't change after the module initialises.
const _apiBaseUrl = getBaseUrl();

// ── Token storage (web + mobile) ──
const TOKEN_KEY = 'auth_token';

// In-memory token cache for mobile (since we need sync access for Image URIs)
// This stays in sync with secure storage and is cleared on logout
let mobileTokenCache: string | null = null;

const OFFLINE_QUEUE_KEY = 'offline_write_queue_v1';
const API_CACHE_PREFIX = 'api_cache_v1:';

type OfflineQueuedRequest = {
    id: string;
    method: 'post' | 'put' | 'patch' | 'delete';
    url: string;
    data?: any;
    params?: any;
    createdAt: number;
};

function isNetworkFailure(error: any): boolean {
    return (
        !error?.response &&
        (error?.code === 'ERR_NETWORK' ||
            error?.code === 'ECONNABORTED' ||
            error?.message === 'Network Error')
    );
}

function stableStringify(v: any): string {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
    const keys = Object.keys(v).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

function requestFingerprint(method: string, url: string, data?: any, params?: any): string {
    return `${method.toLowerCase()}::${url}::${stableStringify(params ?? null)}::${stableStringify(data ?? null)}`;
}

async function storageGetString(key: string): Promise<string | null> {
    try {
        if (Platform.OS === 'web') {
            return localStorage.getItem(key);
        }
        return await getAsyncStorage().getItem(key);
    } catch {
        return null;
    }
}

async function storageSetString(key: string, value: string): Promise<void> {
    try {
        if (Platform.OS === 'web') {
            localStorage.setItem(key, value);
            return;
        }
        await getAsyncStorage().setItem(key, value);
    } catch {
        // ignore storage errors; app still works online
    }
}

async function readOfflineQueue(): Promise<OfflineQueuedRequest[]> {
    const raw = await storageGetString(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

async function writeOfflineQueue(queue: OfflineQueuedRequest[]): Promise<void> {
    await storageSetString(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
}

async function enqueueOfflineWrite(req: Omit<OfflineQueuedRequest, 'id' | 'createdAt'>): Promise<void> {
    const queue = await readOfflineQueue();
    const fp = requestFingerprint(req.method, req.url, req.data, req.params);
    const deduped = queue.filter((q) => requestFingerprint(q.method, q.url, q.data, q.params) !== fp);
    deduped.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        createdAt: Date.now(),
        ...req,
    });
    await writeOfflineQueue(deduped);
}

async function isOnlineNow(): Promise<boolean> {
    if (Platform.OS === 'web') return typeof navigator !== 'undefined' ? navigator.onLine : true;
    try {
        const state = await getNetInfo().fetch();
        return !!state.isConnected && state.isInternetReachable !== false;
    } catch {
        return true;
    }
}

function cacheKeyFromRequest(url: string, params?: any): string {
    return `${API_CACHE_PREFIX}${url}::${stableStringify(params ?? null)}`;
}

async function saveGetCache(url: string, params: any, data: any): Promise<void> {
    const payload = JSON.stringify({ ts: Date.now(), data });
    await storageSetString(cacheKeyFromRequest(url, params), payload);
}

async function readGetCache(url: string, params: any): Promise<any | null> {
    const raw = await storageGetString(cacheKeyFromRequest(url, params));
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed?.data ?? null;
    } catch {
        return null;
    }
}

let flushInProgress = false;
let offlineSyncInitialized = false;

async function flushOfflineQueue(): Promise<void> {
    if (flushInProgress) return;
    if (!(await isOnlineNow())) return;
    flushInProgress = true;
    try {
        let queue = await readOfflineQueue();
        while (queue.length > 0) {
            const next = queue[0];
            try {
                await api.request({
                    method: next.method,
                    url: next.url,
                    data: next.data,
                    params: next.params,
                    headers: { 'x-offline-replay': '1' },
                });
                queue.shift();
                await writeOfflineQueue(queue);
            } catch (e: any) {
                if (isNetworkFailure(e)) break;
                queue.shift();
                await writeOfflineQueue(queue);
            }
        }
    } finally {
        flushInProgress = false;
    }
}

export function initializeOfflineSync(): void {
    if (offlineSyncInitialized) return;
    offlineSyncInitialized = true;
    void flushOfflineQueue();
    if (Platform.OS === 'web') {
        if (typeof window !== 'undefined') {
            window.addEventListener('online', () => {
                void flushOfflineQueue();
            });
        }
        return;
    }
    getNetInfo().addEventListener((state: any) => {
        if (state.isConnected && state.isInternetReachable !== false) {
            void flushOfflineQueue();
        }
    });
}

function withOfflineQueue(config?: any) {
    return {
        ...(config || {}),
        headers: {
            ...((config && config.headers) || {}),
            'x-offline-queue': '1',
        },
    };
}

export const tokenStore = {
    // Get token from secure storage (platform-specific)
    get: async (): Promise<string | null> => {
        try {
            if (Platform.OS === 'web') {
                // Web: use localStorage
                return localStorage.getItem(TOKEN_KEY);
            } else {
                // Mobile (iOS/Android): use expo-secure-store (encrypted)
                // Also update in-memory cache so getDrawingImageUrl can access it
                const token = await SecureStore.getItemAsync(TOKEN_KEY);
                if (token) mobileTokenCache = token;
                return token;
            }
        } catch (err) {
            console.error('Error reading token:', err);
            return null;
        }
    },
    
    // Set token in secure storage (platform-specific)
    set: async (token: string): Promise<void> => {
        try {
            if (Platform.OS === 'web') {
                localStorage.setItem(TOKEN_KEY, token);
            } else {
                // Cache first so AuthGuard / getSync see the token immediately after login.
                mobileTokenCache = token;
                await SecureStore.setItemAsync(TOKEN_KEY, token);
            }
        } catch (err) {
            console.error('Error storing token:', err);
        }
    },
    
    // Clear token from secure storage (platform-specific)
    clear: async (): Promise<void> => {
        try {
            if (Platform.OS === 'web') {
                localStorage.removeItem(TOKEN_KEY);
            } else {
                // Mobile: remove from secure storage AND clear in-memory cache
                await SecureStore.deleteItemAsync(TOKEN_KEY);
                mobileTokenCache = null;
            }
        } catch (err) {
            console.error('Error clearing token:', err);
        }
    },
    
    // Get token synchronously (for URLs that need sync access like Image URIs)
    // On web: reads from localStorage directly
    // On mobile: reads from in-memory cache (kept in sync by async methods above)
    getSync: (): string | null => {
        try {
            if (Platform.OS === 'web') {
                return localStorage.getItem(TOKEN_KEY);
            } else {
                // Mobile: use in-memory cache
                return mobileTokenCache;
            }
        } catch (err) {
            console.error('Error reading token synchronously:', err);
            return null;
        }
    },
};

const api = axios.create({
    timeout: 2 * 60 * 1000, // 2 min default — covers slow first-load on physical devices
    headers: { 'Content-Type': 'application/json' },
});

// Attach Bearer token to every request (async-safe)
api.interceptors.request.use(async (config) => {
    config.baseURL = `${_apiBaseUrl}/api`;
    const token = await tokenStore.get();
    if (token) {
        config.headers = config.headers ?? {};
        config.headers['Authorization'] = `Bearer ${token}`;
    }
    return config;
});

// On 401, clear stored token and redirect to login (async-safe)
api.interceptors.response.use(
    async (response) => {
        const method = (response?.config?.method || 'get').toLowerCase();
        if (method === 'get' && response?.config?.url) {
            await saveGetCache(response.config.url, response.config.params, response.data);
        }
        return response;
    },
    async (error) => {
        if (error?.response?.status === 401) {
            await tokenStore.clear();
            if (Platform.OS === 'web' && typeof window !== 'undefined') {
                const path = window.location.pathname || '';
                if (!path.includes('/login')) {
                    window.location.href = '/login';
                }
            }
        }

        const cfg = error?.config || {};
        const method = (cfg?.method || 'get').toLowerCase();
        const queueable = cfg?.headers?.['x-offline-queue'] === '1';
        const isReplay = cfg?.headers?.['x-offline-replay'] === '1';

        if (isNetworkFailure(error) && method === 'get' && cfg?.url) {
            const cached = await readGetCache(cfg.url, cfg.params);
            if (cached != null) {
                return {
                    data: cached,
                    status: 200,
                    statusText: 'OK (offline cache)',
                    headers: { 'x-offline-cache': '1' },
                    config: cfg,
                };
            }
        }

        if (isNetworkFailure(error) && queueable && !isReplay && method !== 'get' && cfg?.url) {
            await enqueueOfflineWrite({
                method,
                url: cfg.url,
                data: cfg.data,
                params: cfg.params,
            });
            return {
                data: { queued: true, offline: true },
                status: 202,
                statusText: 'Accepted (queued offline)',
                headers: { 'x-offline-queued': '1' },
                config: cfg,
            };
        }

        return Promise.reject(error);
    }
);

// ── Auth APIs ──
const AUTH_TIMEOUT_MS = 30_000;

export const authApi = {
    requestCode: (email: string) =>
        axios.post(`${_apiBaseUrl}/api/auth/request-code`, { email }, { timeout: AUTH_TIMEOUT_MS }),
    verifyCode: (email: string, code: string) =>
        axios.post(`${_apiBaseUrl}/api/auth/verify-code`, { email, code }, { timeout: AUTH_TIMEOUT_MS }),
};

// ── Project APIs ──
export const projectApi = {
    list: () => api.get('/projects/'),
    create: (name: string, description?: string) =>
        api.post('/projects/', { name, description }),
    get: (id: string) => api.get(`/projects/${id}`, { timeout: 2 * 60 * 1000 }),
    update: (id: string, data: { name?: string; description?: string }) =>
        api.patch(`/projects/${id}`, data),
    members: (id: string) => api.get(`/projects/${id}/members`, { timeout: 2 * 60 * 1000 }),
    delete: (id: string) => api.delete(`/projects/${id}`, { timeout: 5 * 60 * 1000 }),
    /** Staged delete: one drawings batch (repeat until done). */
    deleteDrawingsStep: (id: string, initialTotal?: number) =>
        api.delete(`/projects/${id}/drawings`, {
            timeout: 5 * 60 * 1000,
            params: initialTotal != null ? { initial_total: initialTotal } : undefined,
        }),
    /** Staged delete: one data batch (repeat until done). */
    deleteDataStep: (id: string, initialTotal?: number) =>
        api.delete(`/projects/${id}/data`, {
            timeout: 5 * 60 * 1000,
            params: initialTotal != null ? { initial_total: initialTotal } : undefined,
        }),
    /** Staged delete: remove project row after drawings + data phases. */
    deleteFinish: (id: string) =>
        api.delete(`/projects/${id}`, { timeout: 60 * 1000, params: { staged: true } }),
};

// ── Upload APIs ──
export const uploadApi = {
    // Preview: upload file and get column names + sample data
    preview: async (projectId: string, file: any) => {
        const formData = new FormData();
        if (Platform.OS === 'web') {
            formData.append('file', file);
        } else {
            formData.append('file', {
                uri: file.uri,
                name: file.name || 'upload.xlsx',
                type: file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            } as any);
        }
        return api.post(`/upload/preview/${projectId}`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 5 * 60 * 1000,
        });
    },

    // Confirm: apply column mapping and create assets
    confirm: async (projectId: string, data: {
        file_id: string;
        unique_id_column: string;
        label_column: string;
        coord_x_column: string;
        coord_y_column: string;
        coord_z_column: string;
        hierarchy_columns: string[];
        status_columns: string[];
        info_columns: string[];
        all_columns: string[];
        page_name_column?: string;
        page_mapping?: Record<string, string>;
    }) => {
        const formData = new FormData();
        formData.append('file_id', data.file_id);
        formData.append('unique_id_column', data.unique_id_column);
        formData.append('label_column', data.label_column || '');
        formData.append('coord_x_column', data.coord_x_column || '');
        formData.append('coord_y_column', data.coord_y_column || '');
        formData.append('coord_z_column', data.coord_z_column || '');
        formData.append('hierarchy_columns', JSON.stringify(data.hierarchy_columns));
        formData.append('status_columns', JSON.stringify(data.status_columns));
        formData.append('info_columns', JSON.stringify(data.info_columns));
        formData.append('all_columns', JSON.stringify(data.all_columns));
        formData.append('page_name_column', data.page_name_column || '');
        formData.append('page_mapping', JSON.stringify(data.page_mapping || {}));
        return api.post(`/upload/confirm/${projectId}`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 15 * 60 * 1000,
        });
    },

    /** Phase 1 of chunked import — parse file, clear old data, store job.
     *  Returns { job_id, total_rows, rows_in_file, warnings } */
    confirmPrepare: async (projectId: string, data: {
        file_id: string;
        unique_id_column: string;
        label_column: string;
        coord_x_column: string;
        coord_y_column: string;
        coord_z_column: string;
        hierarchy_columns: string[];
        status_columns: string[];
        info_columns: string[];
        all_columns: string[];
        page_name_column?: string;
        page_mapping?: Record<string, string>;
    }) => {
        const formData = new FormData();
        formData.append('file_id', data.file_id);
        formData.append('unique_id_column', data.unique_id_column);
        formData.append('label_column', data.label_column || '');
        formData.append('coord_x_column', data.coord_x_column || '');
        formData.append('coord_y_column', data.coord_y_column || '');
        formData.append('coord_z_column', data.coord_z_column || '');
        formData.append('hierarchy_columns', JSON.stringify(data.hierarchy_columns));
        formData.append('status_columns', JSON.stringify(data.status_columns));
        formData.append('info_columns', JSON.stringify(data.info_columns));
        formData.append('all_columns', JSON.stringify(data.all_columns));
        formData.append('page_name_column', data.page_name_column || '');
        formData.append('page_mapping', JSON.stringify(data.page_mapping || {}));
        return api.post(`/upload/confirm-prepare/${projectId}`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 5 * 60 * 1000,
        });
    },

    /** Phase 2 of chunked import — insert rows[offset : offset+limit].
     *  Returns { inserted, offset, total_rows, is_last } */
    confirmChunk: (
        projectId: string,
        jobId: string,
        offset: number,
        limit = 200,
    ) =>
        api.post(`/upload/confirm-chunk/${projectId}`, null, {
            params: { job_id: jobId, offset, limit },
            timeout: 60 * 1000,
        }),

    // Legacy direct upload
    excel: async (projectId: string, file: any) => {
        const formData = new FormData();
        if (Platform.OS === 'web') {
            formData.append('file', file);
        } else {
            formData.append('file', {
                uri: file.uri,
                name: file.name || 'upload.xlsx',
                type: file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            } as any);
        }
        return api.post(`/upload/excel/${projectId}`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 15 * 60 * 1000,
        });
    },

    drawing: async (projectId: string, file: any, floorName?: string) => {
        const formData = new FormData();
        if (Platform.OS === 'web') {
            formData.append('file', file);
        } else {
            formData.append('file', {
                uri: file.uri,
                name: file.name || 'drawing.pdf',
                type: 'application/pdf',
            } as any);
        }
        if (floorName) formData.append('floor_name', floorName);
        // Returns list[DrawingResponse] — one entry per PDF page
        return api.post(`/upload/drawing/${projectId}`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 15 * 60 * 1000,
        });
    },

    drawingMulti: async (projectId: string, files: any[], floorName?: string) => {
        const formData = new FormData();
        if (Platform.OS === 'web') {
            for (const f of files || []) formData.append('files', f);
        } else {
            for (const f of files || []) {
                formData.append('files', {
                    uri: f.uri,
                    name: f.name || 'drawing.pdf',
                    type: 'application/pdf',
                } as any);
            }
        }
        if (floorName) formData.append('floor_name', floorName);
        return api.post(`/upload/drawing/${projectId}`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 15 * 60 * 1000,
        });
    },

    // Get distinct non-null values from a column of the uploaded Excel file
    getColumnValues: (projectId: string, fileId: string, column: string) =>
        api.get(`/upload/column-values/${projectId}`, { params: { file_id: fileId, column } }),

    getDrawingImageUrl: (drawingId: string) => {
        // Use synchronous token accessor for URL generation
        // On web: reads from localStorage
        // On mobile: reads from in-memory cache (kept in sync by async tokenStore methods)
        const token = tokenStore.getSync();
        const base = `${getBaseUrl()}/api/upload/drawing-image/${drawingId}`;
        return token ? `${base}?token=${encodeURIComponent(token)}` : base;
    },

    getDrawings: (projectId: string) =>
        api.get(`/upload/drawings/${projectId}`),

    exportExcel: (projectId: string) => {
        const token = tokenStore.getSync();
        const base = `${getBaseUrl()}/api/upload/export/${projectId}`;
        return token ? `${base}?token=${encodeURIComponent(token)}` : base;
    },
};

// ── Asset APIs ──
export const assetApi = {
    getTree: (projectId: string) =>
        api.get(`/assets/${projectId}/tree`, { timeout: 2 * 60 * 1000 }),

    bootstrap: (projectId: string) =>
        api.get(`/assets/${projectId}/bootstrap`, { timeout: 2 * 60 * 1000 }),

    list: (projectId: string, filters?: Record<string, string>) =>
        api.get(`/assets/${projectId}/list`, { params: filters }),

    get: (projectId: string, assetId: string) =>
        api.get(`/assets/${projectId}/asset/${assetId}`),

    getMapping: (projectId: string) =>
        api.get(`/assets/${projectId}/mapping`),

    updateHierarchy: (projectId: string, hierarchyColumns: string[]) =>
        api.put(`/assets/${projectId}/hierarchy`, { hierarchy_columns: hierarchyColumns }),

    updateStatusColors: (projectId: string, statusColors: Record<string, string>) =>
        api.put(`/assets/${projectId}/status-colors`, { status_colors: statusColors }),

    getMappedPoints: (projectId: string, drawingId: string) =>
        api.get(`/assets/${projectId}/mapped-points/${drawingId}`),

    updateStatus: (projectId: string, assetId: string, updates: Record<string, string>) =>
        api.put(`/assets/${projectId}/status/${assetId}`, { updates }, withOfflineQueue()),

    bulkUpdateStatus: (projectId: string, assetIds: string[], updates: Record<string, string>) =>
        api.put(`/assets/${projectId}/bulk-status`, {
            asset_ids: assetIds,
            updates,
        }, withOfflineQueue({ timeout: 120000 })),

    pixelMap: (projectId: string, drawingId: string) =>
        api.post(`/assets/${projectId}/pixel-map/${drawingId}`),

    getStats: (projectId: string) =>
        api.get(`/assets/${projectId}/stats`),

    // ── Stage tasks (per-status assignments) ──
    listMyStageTasks: (projectId: string) =>
        api.get(`/assets/${projectId}/stage-tasks/my`),

    listStageTasks: (projectId: string, params?: { status_column?: string; assigned_to_email?: string }) =>
        api.get(`/assets/${projectId}/stage-tasks`, { params }),

    assetDrawings: (projectId: string, assetIds: string[]) =>
        api.post(`/assets/${projectId}/asset-drawings`, { asset_ids: assetIds }),

    stageTasksCalendar: (projectId: string) =>
        api.get(`/assets/${projectId}/stage-tasks/calendar`),

    // ── Stage overview (admin reporting) ──
    stageOverviewCards: (projectId: string) =>
        api.get(`/assets/${projectId}/stage-overview`),

    stageOverviewDetail: (projectId: string, statusColumn: string, params?: { filter?: 'all' | 'finished' | 'due' | 'overdue' | 'unassigned'; search?: string; offset?: number; limit?: number }) =>
        api.get(`/assets/${projectId}/stage-overview/${encodeURIComponent(statusColumn)}`, { params }),

    stagePageBreakdown: (projectId: string) =>
        api.get(`/assets/${projectId}/stage-page-breakdown`),

    createStageTask: (projectId: string, payload: { status_column: string; asset_ids: string[]; assigned_to_email?: string; assign_date?: string; due_date?: string; note?: string; completed_by_email?: string | null; completed_at?: string | null }) =>
        api.post(`/assets/${projectId}/stage-tasks`, payload, withOfflineQueue()),

    updateStageTask: (projectId: string, taskId: string, payload: { assigned_to_email?: string; assign_date?: string; due_date?: string; note?: string; completed_by_email?: string | null; completed_at?: string | null }) =>
        api.patch(`/assets/${projectId}/stage-tasks/${taskId}`, payload, withOfflineQueue()),

    completeStageTask: (projectId: string, taskId: string, payload: { completed_by_email: string | null; completed_at: string | null }) =>
        api.patch(`/assets/${projectId}/stage-tasks/${taskId}/complete`, payload, withOfflineQueue()),

    completeByAsset: (projectId: string, payload: { asset_id: string; status_column: string; completed_by_email: string | null; completed_at: string | null }) =>
        api.post(`/assets/${projectId}/stage-tasks/complete-by-asset`, payload, withOfflineQueue()),

    bulkCompleteByAsset: (projectId: string, payload: { asset_ids: string[]; status_column: string; completed_by_email: string | null; completed_at: string | null; force?: boolean }) =>
        api.post(`/assets/${projectId}/stage-tasks/bulk-complete-by-asset`, payload, withOfflineQueue({ timeout: 120000 })),

    deleteStageTask: (projectId: string, taskId: string) =>
        api.delete(`/assets/${projectId}/stage-tasks/${taskId}`),

    updateAssetDates: (projectId: string, assetId: string, payload: { assign_date?: string | null; due_date?: string | null }) =>
        api.patch(`/assets/${projectId}/asset/${assetId}/dates`, payload, withOfflineQueue()),

    updateAssetNote: (projectId: string, assetId: string, note: string | null) =>
        api.patch(`/assets/${projectId}/asset/${assetId}/note`, { note }, withOfflineQueue()),

    listAssetMessages: (projectId: string, assetId: string) =>
        api.get(`/assets/${projectId}/asset/${assetId}/messages`),

    postAssetMessage: (projectId: string, assetId: string, content: string) =>
        api.post(`/assets/${projectId}/asset/${assetId}/messages`, { content }, withOfflineQueue()),

    deleteAssetMessage: (projectId: string, assetId: string, messageId: string) =>
        api.delete(`/assets/${projectId}/asset/${assetId}/messages/${messageId}`),
};

// ── Admin APIs (global admin only) ──
export const adminApi = {
    // Auth
    getMe: () => api.get('/auth/me', { timeout: 2 * 60 * 1000 }),

    // User management
    listUsers: () => api.get('/admin/users'),
    inviteUser: (email: string, full_name?: string, is_global_admin = false) =>
        api.post('/admin/users', { email, full_name, is_global_admin, is_active: true }),
    updateUser: (userId: string, data: { full_name?: string; is_active?: boolean; is_global_admin?: boolean }) =>
        api.patch(`/admin/users/${userId}`, data),
    deleteUser: (userId: string) => api.delete(`/admin/users/${userId}`),

    // Bulk import users (Excel/CSV with email + username)
    importUsersPreview: async (file: any) => {
        const formData = new FormData();
        if (Platform.OS === 'web') {
            formData.append('file', file);
        } else {
            formData.append('file', {
                uri: file.uri,
                name: file.name || 'users.xlsx',
                type: file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            } as any);
        }
        return api.post(`/admin/users/import/preview`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 5 * 60 * 1000,
        });
    },
    importUsersConfirm: async (file_id: string) => {
        const formData = new FormData();
        formData.append('file_id', file_id);
        return api.post(`/admin/users/import/confirm`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 15 * 60 * 1000,
        });
    },

    // Project management
    listProjects: () => api.get('/admin/projects'),
    listProjectMembers: (projectId: string) => api.get(`/admin/projects/${projectId}/members`),
    addProjectMember: (projectId: string, email: string, role: 'admin' | 'member' = 'member') =>
        api.put(`/admin/projects/${projectId}/members`, { email, role }),
    removeProjectMember: (projectId: string, email: string) =>
        api.delete(`/admin/projects/${projectId}/members/${encodeURIComponent(email)}`),
};

export default api;
