'use client';

import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { getSupabaseClient, isSupabaseClientConfigured } from '../lib/supabase';

interface GoogleSignInButtonProps {
    onSuccess: (credential: string) => Promise<void>;
    disabled?: boolean;
}

declare global {
    interface Window {
        google?: {
            accounts: {
                id: {
                    initialize: (config: any) => void;
                    renderButton: (parent: HTMLElement, options: any) => void;
                    prompt: () => void;
                };
            };
        };
    }
}

export default function GoogleSignInButton({ onSuccess, disabled }: GoogleSignInButtonProps) {
    const googleButtonRef = useRef<HTMLDivElement>(null);
    const [isLoading, setIsLoading] = useState(false);
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    const supabaseConfigured = isSupabaseClientConfigured();

    // Responsive Google GSI fallback when Supabase OAuth is not configured yet
    useEffect(() => {
        if (supabaseConfigured || !clientId || typeof window === 'undefined') return;

        function initializeGoogleGSI() {
            if (!window.google?.accounts?.id || !googleButtonRef.current) return;

            const containerWidth = googleButtonRef.current.parentElement?.clientWidth || 320;
            const buttonWidth = Math.max(240, Math.min(380, containerWidth));

            window.google.accounts.id.initialize({
                client_id: clientId,
                callback: async (response: { credential?: string }) => {
                    if (response.credential) {
                        try {
                            setIsLoading(true);
                            await onSuccess(response.credential);
                        } catch {
                            setIsLoading(false);
                        }
                    }
                },
                auto_select: false,
                cancel_on_tap_outside: true,
            });

            googleButtonRef.current.innerHTML = '';
            window.google.accounts.id.renderButton(googleButtonRef.current, {
                type: 'standard',
                theme: 'outline',
                size: 'large',
                text: 'continue_with',
                shape: 'rectangular',
                logo_alignment: 'left',
                width: buttonWidth,
            });
        }

        const existingScript = document.getElementById('google-gsi-client');
        if (!existingScript) {
            const script = document.createElement('script');
            script.id = 'google-gsi-client';
            script.src = 'https://accounts.google.com/gsi/client';
            script.async = true;
            script.defer = true;
            script.onload = initializeGoogleGSI;
            document.body.appendChild(script);
        } else if (window.google?.accounts?.id) {
            initializeGoogleGSI();
        }
    }, [supabaseConfigured, clientId, onSuccess]);

    const handleSupabaseGoogleOAuth = async () => {
        const supabase = getSupabaseClient();
        if (!supabase) {
            if (!clientId) {
                toast(
                    'Google Sign-In is not configured yet. Set NEXT_PUBLIC_SUPABASE_URL & NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_GOOGLE_CLIENT_ID).',
                    { icon: 'ℹ️', duration: 5000 }
                );
            }
            return;
        }

        try {
            setIsLoading(true);
            const redirectTo = `${window.location.origin}/auth/callback?next=/dashboard`;
            const { error } = await supabase.auth.signInWithOAuth({
                provider: 'google',
                options: {
                    redirectTo,
                    queryParams: {
                        access_type: 'offline',
                        prompt: 'select_account',
                    },
                },
            });
            if (error) {
                throw error;
            }
        } catch (err: any) {
            setIsLoading(false);
            toast.error(err?.message || 'Unable to start Google Sign-In');
        }
    };

    // Primary cross-browser PKCE OAuth button when Supabase Auth is configured
    if (supabaseConfigured) {
        return (
            <button
                type="button"
                onClick={handleSupabaseGoogleOAuth}
                disabled={disabled || isLoading}
                className="w-full flex items-center justify-center gap-3 px-4 py-3 border border-gov-300 dark:border-gov-700 rounded-xl bg-white dark:bg-gov-900 text-gov-800 dark:text-gov-100 hover:bg-gov-50 dark:hover:bg-gov-800 font-semibold text-sm transition-all shadow-xs hover:shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
            >
                {isLoading ? (
                    <div className="w-5 h-5 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" />
                ) : (
                    <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                        <path
                            fill="#4285F4"
                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                            fill="#34A853"
                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                            fill="#FBBC05"
                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                        />
                        <path
                            fill="#EA4335"
                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                        />
                    </svg>
                )}
                <span>{isLoading ? 'Redirecting to Google...' : 'Continue with Google'}</span>
            </button>
        );
    }

    return (
        <div className="w-full">
            {clientId ? (
                <div className="w-full flex justify-center min-h-[44px] relative overflow-hidden">
                    {isLoading && (
                        <div className="absolute inset-0 bg-white/70 dark:bg-gov-900/70 backdrop-blur-xs flex items-center justify-center rounded-lg z-10">
                            <div className="w-5 h-5 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" />
                        </div>
                    )}
                    <div ref={googleButtonRef} className="w-full flex justify-center" />
                </div>
            ) : (
                <button
                    type="button"
                    onClick={handleSupabaseGoogleOAuth}
                    disabled={disabled || isLoading}
                    className="w-full flex items-center justify-center gap-3 px-4 py-3 border border-gov-300 dark:border-gov-700 rounded-xl bg-white dark:bg-gov-900 text-gov-800 dark:text-gov-100 hover:bg-gov-50 dark:hover:bg-gov-800 font-semibold text-sm transition-all shadow-xs hover:shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
                >
                    <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                        <path
                            fill="#4285F4"
                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                            fill="#34A853"
                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                            fill="#FBBC05"
                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                        />
                        <path
                            fill="#EA4335"
                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                        />
                    </svg>
                    <span>Continue with Google</span>
                </button>
            )}
        </div>
    );
}
