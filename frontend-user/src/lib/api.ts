import axios from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

// In-memory token store (primary) + sessionStorage backup (survives reload when Safari/Brave blocks 3rd-party cookies)
let memoryAccessToken: string | null = null;
let memoryRefreshToken: string | null = null;
let memoryCsrfToken: string | null = null;

function readCookie(name: string): string | null {
    if (typeof document === 'undefined') return null;
    const prefix = `${name}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
        const trimmed = part.trim();
        if (trimmed.startsWith(prefix)) {
            return decodeURIComponent(trimmed.slice(prefix.length));
        }
    }
    return null;
}

export function setClientSessionTokens({
    accessToken,
    refreshToken,
    csrfToken,
    persistFallback = false,
}: {
    accessToken?: string | null;
    refreshToken?: string | null;
    csrfToken?: string | null;
    persistFallback?: boolean;
}) {
    if (accessToken !== undefined) {
        memoryAccessToken = accessToken;
    }
    if (refreshToken !== undefined) {
        memoryRefreshToken = refreshToken;
    }
    if (csrfToken !== undefined) {
        memoryCsrfToken = csrfToken;
    }

    if (typeof window !== 'undefined') {
        try {
            if (accessToken) {
                window.sessionStorage.setItem('mr_access_token', accessToken);
            } else if (accessToken === null) {
                window.sessionStorage.removeItem('mr_access_token');
            }
            if (persistFallback && refreshToken) {
                window.sessionStorage.setItem('mr_refresh_fallback', refreshToken);
            } else if (refreshToken === null) {
                window.sessionStorage.removeItem('mr_refresh_fallback');
            }
            // Clean legacy localStorage token keys for XSS hygiene
            window.localStorage.removeItem('accessToken');
            window.localStorage.removeItem('refreshToken');
        } catch {
            // Ignore storage restrictions in private browsing
        }
    }
}

export function getClientAccessToken(): string | null {
    if (memoryAccessToken) return memoryAccessToken;
    if (typeof window !== 'undefined') {
        try {
            return window.sessionStorage.getItem('mr_access_token') || window.localStorage.getItem('accessToken');
        } catch {
            return null;
        }
    }
    return null;
}

export function getClientRefreshFallback(): string | null {
    if (memoryRefreshToken) return memoryRefreshToken;
    if (typeof window !== 'undefined') {
        try {
            return window.sessionStorage.getItem('mr_refresh_fallback') || window.localStorage.getItem('refreshToken');
        } catch {
            return null;
        }
    }
    return null;
}

export function clearClientSessionTokens() {
    memoryAccessToken = null;
    memoryRefreshToken = null;
    memoryCsrfToken = null;
    if (typeof window !== 'undefined') {
        try {
            window.sessionStorage.removeItem('mr_access_token');
            window.sessionStorage.removeItem('mr_refresh_fallback');
            window.sessionStorage.removeItem('mr_user');
            window.localStorage.removeItem('accessToken');
            window.localStorage.removeItem('refreshToken');
            window.localStorage.removeItem('user');
        } catch {
            // ignore
        }
    }
}

// Create axios instance with dual-mode cross-browser credential support
const api = axios.create({
    baseURL: API_URL,
    withCredentials: true,
    headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
    },
});

// Request interceptor - attach Bearer fallback + CSRF double-submit header
api.interceptors.request.use(
    (config) => {
        const token = getClientAccessToken();
        if (token && !config.headers.Authorization) {
            config.headers.Authorization = `Bearer ${token}`;
        }

        const method = (config.method || 'get').toUpperCase();
        if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
            const csrf = readCookie('mr_csrf_token') || memoryCsrfToken;
            if (csrf) {
                config.headers['X-CSRF-Token'] = csrf;
            }
            config.headers['X-Requested-With'] = 'XMLHttpRequest';
        }
        return config;
    },
    (error) => Promise.reject(error)
);

// Single-flight refresh lock to prevent concurrent refresh-token rotation races
let refreshPromise: Promise<string | null> | null = null;

async function performTokenRefresh(): Promise<string | null> {
    const refreshToken = getClientRefreshFallback();
    const csrf = readCookie('mr_csrf_token') || memoryCsrfToken;

    const response = await axios.post(
        `${API_URL}/auth/refresh`,
        refreshToken ? { refreshToken } : {},
        {
            withCredentials: true,
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
            },
        }
    );

    const { accessToken, refreshToken: newRefresh, csrfToken: newCsrf } = response.data || {};
    setClientSessionTokens({
        accessToken: accessToken || null,
        refreshToken: newRefresh || null,
        csrfToken: newCsrf || null,
        persistFallback: Boolean(getClientRefreshFallback() || newRefresh),
    });
    return accessToken || null;
}

// Response interceptor - single-flight refresh on expired access token
api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const originalRequest = error.config;
        const status = error.response?.status;
        const code = error.response?.data?.code;
        const url = originalRequest?.url || '';

        const isAuthEndpoint =
            url.includes('/auth/login') ||
            url.includes('/auth/register') ||
            url.includes('/auth/refresh') ||
            url.includes('/auth/google') ||
            url.includes('/auth/supabase-session');

        if (status === 401 && !originalRequest._retry && !isAuthEndpoint && (code === 'TOKEN_EXPIRED' || getClientRefreshFallback())) {
            originalRequest._retry = true;

            try {
                if (!refreshPromise) {
                    refreshPromise = performTokenRefresh().finally(() => {
                        refreshPromise = null;
                    });
                }

                const newAccessToken = await refreshPromise;
                if (newAccessToken) {
                    originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
                }
                return api(originalRequest);
            } catch (refreshError) {
                clearClientSessionTokens();
                if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
                    window.location.href = '/login';
                }
                return Promise.reject(refreshError);
            }
        }

        return Promise.reject(error);
    }
);

// API methods
export const authAPI = {
    register: (data: any) => api.post('/auth/register', data),
    login: (data: any) => api.post('/auth/login', data),
    googleLogin: (credential: string) => api.post('/auth/google', { credential }),
    supabaseSession: (accessToken: string) => api.post('/auth/supabase-session', { access_token: accessToken }),
    me: () => api.get('/auth/me'),
    logout: (refreshToken?: string | null) => api.post('/auth/logout', refreshToken ? { refreshToken } : {}),
    logoutAll: () => api.post('/auth/logout-all'),
};

export const reportAPI = {
    submit: (formData: FormData) =>
        api.post('/reports', formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
        }),
    getMyReports: (params?: any) => api.get('/reports/my', { params }),
    getReport: (id: string) => api.get(`/reports/${id}`),
    getPublicReports: (params?: any) => api.get('/reports/public/map', { params }),
};

export const notificationAPI = {
    getNotifications: (params?: any) => api.get('/notifications', { params }),
    getUnreadCount: () => api.get('/notifications/unread-count'),
    markAsRead: (id: string) => api.put(`/notifications/${id}/read`),
    markAllAsRead: () => api.put('/notifications/mark-all-read'),
};

export const aiAPI = {
    classifyImage: (image: string) => api.post('/ai/classify', { image }),
};

export default api;
