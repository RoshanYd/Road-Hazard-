import axios from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

let memoryAdminAccessToken: string | null = null;
let memoryAdminRefreshToken: string | null = null;
let memoryAdminCsrfToken: string | null = null;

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

export function setAdminSessionTokens({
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
        memoryAdminAccessToken = accessToken;
    }
    if (refreshToken !== undefined) {
        memoryAdminRefreshToken = refreshToken;
    }
    if (csrfToken !== undefined) {
        memoryAdminCsrfToken = csrfToken;
    }

    if (typeof window !== 'undefined') {
        try {
            if (accessToken) {
                window.sessionStorage.setItem('mr_admin_access', accessToken);
            } else if (accessToken === null) {
                window.sessionStorage.removeItem('mr_admin_access');
            }
            if (persistFallback && refreshToken) {
                window.sessionStorage.setItem('mr_admin_refresh_fallback', refreshToken);
            } else if (refreshToken === null) {
                window.sessionStorage.removeItem('mr_admin_refresh_fallback');
            }
            window.localStorage.removeItem('adminAccessToken');
            window.localStorage.removeItem('adminRefreshToken');
        } catch {
            // ignore
        }
    }
}

export function getAdminAccessToken(): string | null {
    if (memoryAdminAccessToken) return memoryAdminAccessToken;
    if (typeof window !== 'undefined') {
        try {
            return window.sessionStorage.getItem('mr_admin_access') || window.localStorage.getItem('adminAccessToken');
        } catch {
            return null;
        }
    }
    return null;
}

export function getAdminRefreshFallback(): string | null {
    if (memoryAdminRefreshToken) return memoryAdminRefreshToken;
    if (typeof window !== 'undefined') {
        try {
            return window.sessionStorage.getItem('mr_admin_refresh_fallback') || window.localStorage.getItem('adminRefreshToken');
        } catch {
            return null;
        }
    }
    return null;
}

export function clearAdminSessionTokens() {
    memoryAdminAccessToken = null;
    memoryAdminRefreshToken = null;
    memoryAdminCsrfToken = null;
    if (typeof window !== 'undefined') {
        try {
            window.sessionStorage.removeItem('mr_admin_access');
            window.sessionStorage.removeItem('mr_admin_refresh_fallback');
            window.sessionStorage.removeItem('mr_admin_user');
            window.localStorage.removeItem('adminAccessToken');
            window.localStorage.removeItem('adminRefreshToken');
            window.localStorage.removeItem('adminUser');
        } catch {
            // ignore
        }
    }
}

// Create axios instance for admin with cross-browser HttpOnly cookie & Bearer support
const api = axios.create({
    baseURL: API_URL,
    withCredentials: true,
    headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
    },
});

// Request interceptor - attach Bearer fallback + CSRF token
api.interceptors.request.use(
    (config) => {
        const token = getAdminAccessToken();
        if (token && !config.headers.Authorization) {
            config.headers.Authorization = `Bearer ${token}`;
        }

        const method = (config.method || 'get').toUpperCase();
        if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
            const csrf = readCookie('mr_csrf_token') || memoryAdminCsrfToken;
            if (csrf) {
                config.headers['X-CSRF-Token'] = csrf;
            }
            config.headers['X-Requested-With'] = 'XMLHttpRequest';
        }
        return config;
    },
    (error) => Promise.reject(error)
);

// Single-flight refresh lock
let adminRefreshPromise: Promise<string | null> | null = null;

async function performAdminTokenRefresh(): Promise<string | null> {
    const refreshToken = getAdminRefreshFallback();
    const csrf = readCookie('mr_csrf_token') || memoryAdminCsrfToken;

    const response = await axios.post(
        `${API_URL}/admin/auth/refresh`,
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
    setAdminSessionTokens({
        accessToken: accessToken || null,
        refreshToken: newRefresh || null,
        csrfToken: newCsrf || null,
        persistFallback: Boolean(getAdminRefreshFallback() || newRefresh),
    });
    return accessToken || null;
}

// Response interceptor - handle single-flight token refresh
api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const originalRequest = error.config;
        const status = error.response?.status;
        const code = error.response?.data?.code;
        const url = originalRequest?.url || '';

        const isAuthEndpoint =
            url.includes('/admin/auth/login') ||
            url.includes('/admin/auth/refresh');

        if (status === 401 && !originalRequest._retry && !isAuthEndpoint && (code === 'TOKEN_EXPIRED' || getAdminRefreshFallback())) {
            originalRequest._retry = true;

            try {
                if (!adminRefreshPromise) {
                    adminRefreshPromise = performAdminTokenRefresh().finally(() => {
                        adminRefreshPromise = null;
                    });
                }

                const newAccessToken = await adminRefreshPromise;
                if (newAccessToken) {
                    originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
                }
                return api(originalRequest);
            } catch (refreshError) {
                clearAdminSessionTokens();
                if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
                    window.location.href = '/login';
                }
                return Promise.reject(refreshError);
            }
        }

        return Promise.reject(error);
    }
);

// Admin API methods
export const adminAuthAPI = {
    login: (data: any) => api.post('/admin/auth/login', data),
    me: () => api.get('/admin/auth/me'),
    logout: (refreshToken?: string | null) => api.post('/admin/auth/logout', refreshToken ? { refreshToken } : {}),
    logoutAll: () => api.post('/admin/auth/logout-all'),
};

export const adminDashboardAPI = {
    getStats: () => api.get('/admin/dashboard/stats'),
    getTrends: (params?: any) => api.get('/admin/dashboard/trends', { params }),
};

export const adminReportAPI = {
    getReports: (params?: any) => api.get('/admin/reports', { params }),
    getReport: (id: string) => api.get(`/admin/reports/${id}`),
    updateStatus: (id: string, data: any) => api.put(`/admin/reports/${id}/status`, data),
    assignReport: (id: string, data: any) => api.put(`/admin/reports/${id}/assign`, data),
    addResponse: (id: string, data: any) => api.post(`/admin/reports/${id}/respond`, data),
    deleteReport: (id: string) => api.delete(`/admin/reports/${id}`),
};

export const adminAuditAPI = {
    getAuditLogs: (params?: any) => api.get('/admin/audit', { params }),
};

export default api;
