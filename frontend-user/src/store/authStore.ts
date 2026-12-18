import { create } from 'zustand';
import axios from 'axios';
import {
    authAPI,
    setClientSessionTokens,
    getClientAccessToken,
    getClientRefreshFallback,
    clearClientSessionTokens,
} from '../lib/api';
import { getSupabaseClient } from '../lib/supabase';
import toast from 'react-hot-toast';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

interface User {
    id: string;
    name: string;
    email: string;
    phone?: string;
    email_verified?: boolean;
    auth_provider?: string;
}

interface AuthState {
    user: User | null;
    accessToken: string | null;
    isLoading: boolean;
    isAuthenticated: boolean;
    authMode: 'cookie' | 'bearer' | null;

    // Actions
    login: (email: string, password: string) => Promise<void>;
    loginWithGoogle: (credential: string) => Promise<void>;
    loginWithSupabaseToken: (supabaseAccessToken: string) => Promise<void>;
    register: (name: string, email: string, password: string, phone: string) => Promise<void>;
    logout: () => Promise<void>;
    logoutAll: () => Promise<void>;
    loadUser: () => Promise<void>;
}

/**
 * Verify if browser persisted cross-site HttpOnly cookies; if blocked (e.g. Safari ITP / Brave),
 * keep sessionStorage refresh fallback active so auth still works seamlessly across all browsers.
 */
async function finalizeDualModeSession(
    set: any,
    {
        user,
        accessToken,
        refreshToken,
        csrfToken,
    }: { user: User; accessToken: string; refreshToken?: string; csrfToken?: string }
) {
    setClientSessionTokens({
        accessToken,
        refreshToken: refreshToken || null,
        csrfToken: csrfToken || null,
        persistFallback: true,
    });

    if (typeof window !== 'undefined') {
        try {
            window.sessionStorage.setItem('mr_user', JSON.stringify(user));
            window.localStorage.removeItem('user');
        } catch {
            // ignore
        }
    }

    // Probe cookie persistence cleanly without Bearer header
    let cookieAccepted = false;
    try {
        const probe = await axios.get(`${API_URL}/auth/me`, { withCredentials: true });
        cookieAccepted = Boolean(probe.data?.success);
    } catch {
        cookieAccepted = false;
    }

    if (cookieAccepted) {
        // Cookies work in this browser: remove refresh token from JS-accessible storage
        setClientSessionTokens({
            accessToken,
            refreshToken: null,
            csrfToken: csrfToken || null,
            persistFallback: false,
        });
    }

    set({
        user,
        accessToken,
        isAuthenticated: true,
        isLoading: false,
        authMode: cookieAccepted ? 'cookie' : 'bearer',
    });
}

export const useAuthStore = create<AuthState>((set, get) => ({
    user: null,
    accessToken: null,
    isLoading: false,
    isAuthenticated: false,
    authMode: null,

    loadUser: async () => {
        if (typeof window === 'undefined') return;

        // 1. Optimistic instant hydration from sessionStorage if available in current tab
        try {
            const cachedUser = window.sessionStorage.getItem('mr_user');
            const cachedAccess = getClientAccessToken();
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

        // 2. Authoritative session check (HttpOnly cookie first, or Bearer/refresh fallback)
        try {
            const res = await authAPI.me();
            if (res.data?.success && res.data?.user) {
                const accessToken = getClientAccessToken();
                try {
                    window.sessionStorage.setItem('mr_user', JSON.stringify(res.data.user));
                } catch {
                    // ignore
                }
                set({
                    user: res.data.user,
                    accessToken,
                    isAuthenticated: true,
                    authMode: res.data.authMode || 'cookie',
                });
                return;
            }
        } catch {
            // Cookie/access token unavailable or expired -> try refresh endpoint directly
            try {
                const refreshFallback = getClientRefreshFallback();
                const refRes = await axios.post(
                    `${API_URL}/auth/refresh`,
                    refreshFallback ? { refreshToken: refreshFallback } : {},
                    { withCredentials: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } }
                );
                if (refRes.data?.accessToken) {
                    setClientSessionTokens({
                        accessToken: refRes.data.accessToken,
                        refreshToken: refRes.data.refreshToken || null,
                        csrfToken: refRes.data.csrfToken || null,
                        persistFallback: Boolean(refreshFallback),
                    });
                    const meRes = await authAPI.me();
                    if (meRes.data?.success && meRes.data?.user) {
                        set({
                            user: meRes.data.user,
                            accessToken: refRes.data.accessToken,
                            isAuthenticated: true,
                            authMode: meRes.data.authMode || 'cookie',
                        });
                        return;
                    }
                }
            } catch {
                // 3. Finally check if Supabase browser PKCE session exists (e.g. Safari reload across tabs)
                const supabase = getSupabaseClient();
                if (supabase) {
                    try {
                        const { data } = await supabase.auth.getSession();
                        const sbToken = data?.session?.access_token;
                        if (sbToken) {
                            const exRes = await authAPI.supabaseSession(sbToken);
                            if (exRes.data?.success) {
                                await finalizeDualModeSession(set, exRes.data);
                                return;
                            }
                        }
                    } catch {
                        // ignore
                    }
                }
            }
        }

        // No valid session found
        clearClientSessionTokens();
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
            const response = await authAPI.login({ email, password });
            await finalizeDualModeSession(set, response.data);
            toast.success('Login successful!');
        } catch (error: any) {
            set({ isLoading: false });
            const message = error.response?.data?.message || 'Login failed';
            toast.error(message);
            throw error;
        }
    },

    loginWithGoogle: async (credential: string) => {
        set({ isLoading: true });
        try {
            const response = await authAPI.googleLogin(credential);
            await finalizeDualModeSession(set, response.data);
            toast.success(`Welcome, ${response.data.user.name}!`);
        } catch (error: any) {
            set({ isLoading: false });
            const message = error.response?.data?.message || 'Google login failed';
            toast.error(message);
            throw error;
        }
    },

    loginWithSupabaseToken: async (supabaseAccessToken: string) => {
        set({ isLoading: true });
        try {
            const response = await authAPI.supabaseSession(supabaseAccessToken);
            await finalizeDualModeSession(set, response.data);
            toast.success(`Welcome, ${response.data.user.name}!`);
        } catch (error: any) {
            set({ isLoading: false });
            const message = error.response?.data?.message || 'Authentication failed';
            toast.error(message);
            throw error;
        }
    },

    register: async (name: string, email: string, password: string, phone: string) => {
        set({ isLoading: true });
        try {
            await authAPI.register({ name, email, password, phone });
            set({ isLoading: false });
            toast.success('Registration successful! Please login.');
        } catch (error: any) {
            set({ isLoading: false });
            const message = error.response?.data?.message || error.response?.data?.errors?.[0]?.message || 'Registration failed';
            toast.error(message);
            throw error;
        }
    },

    logout: async () => {
        const refreshFallback = getClientRefreshFallback();
        try {
            await authAPI.logout(refreshFallback);
            const supabase = getSupabaseClient();
            if (supabase) {
                await supabase.auth.signOut().catch(() => {});
            }
        } catch (error) {
            console.error('Logout error:', error);
        } finally {
            clearClientSessionTokens();
            set({
                user: null,
                accessToken: null,
                isAuthenticated: false,
                authMode: null,
            });
            toast.success('Logged out successfully');
        }
    },

    logoutAll: async () => {
        try {
            await authAPI.logoutAll();
            const supabase = getSupabaseClient();
            if (supabase) {
                await supabase.auth.signOut({ scope: 'global' }).catch(() => {});
            }
            toast.success('Signed out from all devices');
        } catch (error) {
            console.error('Logout all error:', error);
            toast.error('Failed to sign out from all devices');
        } finally {
            clearClientSessionTokens();
            set({
                user: null,
                accessToken: null,
                isAuthenticated: false,
                authMode: null,
            });
        }
    },
}));
