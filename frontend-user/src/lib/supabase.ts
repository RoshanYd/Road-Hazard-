import { createClient, SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

// In-memory fallback for strict privacy/incognito modes where both localStorage and sessionStorage throw
const memoryStorage = new Map<string, string>();

const crossBrowserStorage = {
    getItem(key: string): string | null {
        if (typeof window === 'undefined') return null;
        try {
            return window.localStorage.getItem(key);
        } catch {
            try {
                return window.sessionStorage.getItem(key);
            } catch {
                return memoryStorage.get(key) ?? null;
            }
        }
    },
    setItem(key: string, value: string): void {
        if (typeof window === 'undefined') return;
        try {
            window.localStorage.setItem(key, value);
        } catch {
            try {
                window.sessionStorage.setItem(key, value);
            } catch {
                memoryStorage.set(key, value);
            }
        }
    },
    removeItem(key: string): void {
        if (typeof window === 'undefined') return;
        try {
            window.localStorage.removeItem(key);
        } catch {
            // ignore
        }
        try {
            window.sessionStorage.removeItem(key);
        } catch {
            // ignore
        }
        memoryStorage.delete(key);
    },
};

export function isSupabaseClientConfigured(): boolean {
    return Boolean(supabaseUrl && supabaseAnonKey);
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
    if (!isSupabaseClientConfigured()) return null;
    if (!cachedClient) {
        cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
            auth: {
                flowType: 'pkce',
                autoRefreshToken: true,
                persistSession: true,
                detectSessionInUrl: true,
                storage: crossBrowserStorage,
                storageKey: 'margrakshak-sb-auth',
            },
        });
    }
    return cachedClient;
}
