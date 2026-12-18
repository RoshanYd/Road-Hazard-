import { create } from 'zustand';
import axios from 'axios';
import {
    adminAuthAPI,
    setAdminSessionTokens,
    getAdminAccessToken,
    getAdminRefreshFallback,
    clearAdminSessionTokens,
} from '../lib/api';
import toast from 'react-hot-toast';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

interface AdminUser {
    id: string;
    name: string;
    email: string;
    role: 'officer' | 'manager' | 'super_admin';
}

interface AuthState {
    user: AdminUser | null;
    accessToken: string | null;
    isLoading: boolean;
    isAuthenticated: boolean;
    authMode: 'cookie' | 'bearer' | null;

    // Actions
    login: (email: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
    loadUser: () => Promise<void>;
}

async function finalizeAdminSession(
    set: any,
    {
        admin,
        accessToken,
        refreshToken,
        csrfToken,
    }: { admin: AdminUser; accessToken: string; refreshToken?: string; csrfToken?: string }
) {
    setAdminSessionTokens({
        accessToken,
        refreshToken: refreshToken || null,
        csrfToken: csrfToken || null,
        persistFallback: true,
    });

    if (typeof window !== 'undefined') {
        try {
            window.sessionStorage.setItem('mr_admin_user', JSON.stringify(admin));
            window.localStorage.removeItem('adminUser');
        } catch {
            // ignore
        }
    }

    let cookieAccepted = false;
    try {
        const probe = await axios.get(`${API_URL}/admin/auth/me`, { withCredentials: true });
        cookieAccepted = Boolean(probe.data?.success);
    } catch {
        cookieAccepted = false;
    }

    if (cookieAccepted) {
        setAdminSessionTokens({
            accessToken,
            refreshToken: null,
            csrfToken: csrfToken || null,
            persistFallback: false,
        });
    }

    set({
        user: admin,
        accessToken,
        isAuthenticated: true,
        isLoading: false,
        authMode: cookieAccepted ? 'cookie' : 'bearer',
    });
}

export const useAuthStore = create<AuthState>((set) => ({
    user: null,
    accessToken: null,
    isLoading: false,
    isAuthenticated: false,
    authMode: null,

    loadUser: async () => {
        if (typeof window === 'undefined') return;

        try {
            const cachedUser = window.sessionStorage.getItem('mr_admin_user');
            const cachedAccess = getAdminAccessToken();
            if (cachedUser && cachedAccess) {
                set({
                    user: JSON.parse(cachedUser),
                    accessToken: cachedAccess,
                    isAuthenticated: true,
                });
            }
        } catch {
            // ignore
        }

        try {
            const res = await adminAuthAPI.me();
            if (res.data?.success && res.data?.admin) {
                const accessToken = getAdminAccessToken();
                try {
                    window.sessionStorage.setItem('mr_admin_user', JSON.stringify(res.data.admin));
                } catch {
                    // ignore
                }
                set({
                    user: res.data.admin,
                    accessToken,
                    isAuthenticated: true,
                    authMode: res.data.authMode || 'cookie',
                });
                return;
            }
        } catch {
            try {
                const refreshFallback = getAdminRefreshFallback();
                const refRes = await axios.post(
                    `${API_URL}/admin/auth/refresh`,
                    refreshFallback ? { refreshToken: refreshFallback } : {},
                    { withCredentials: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } }
                );
                if (refRes.data?.accessToken) {
                    setAdminSessionTokens({
                        accessToken: refRes.data.accessToken,
                        refreshToken: refRes.data.refreshToken || null,
                        csrfToken: refRes.data.csrfToken || null,
                        persistFallback: Boolean(refreshFallback),
                    });
                    const meRes = await adminAuthAPI.me();
                    if (meRes.data?.success && meRes.data?.admin) {
                        set({
                            user: meRes.data.admin,
                            accessToken: refRes.data.accessToken,
                            isAuthenticated: true,
                            authMode: meRes.data.authMode || 'cookie',
                        });
                        return;
                    }
                }
            } catch {
                // fall through to clear
            }
        }

        clearAdminSessionTokens();
        set({
            user: null,
            accessToken: null,
            isAuthenticated: false,
            authMode: null,
        });
    },

    login: async (email: string, password: string) => {
        set({ isLoading: true });
        try {
            const response = await adminAuthAPI.login({ email, password });
            await finalizeAdminSession(set, response.data);
            toast.success(`Welcome back, ${response.data.admin.name}!`);
        } catch (error: any) {
            set({ isLoading: false });
            const message = error.response?.data?.message || 'Login failed';
            toast.error(message);
            throw error;
        }
    },

    logout: async () => {
        const refreshFallback = getAdminRefreshFallback();
        try {
            await adminAuthAPI.logout(refreshFallback);
        } catch (error) {
            console.error('Logout error:', error);
        } finally {
            clearAdminSessionTokens();
            set({
                user: null,
                accessToken: null,
                isAuthenticated: false,
                authMode: null,
            });
            toast.success('Logged out successfully');
        }
    },
}));
