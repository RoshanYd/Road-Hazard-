'use client';

import { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { getSupabaseClient } from '../../../lib/supabase';
import { useAuthStore } from '../../../store/authStore';

function AuthCallbackContent() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { loginWithSupabaseToken } = useAuthStore();
    const [statusMessage, setStatusMessage] = useState('Completing secure authentication...');
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    useEffect(() => {
        let active = true;

        async function handleCallback() {
            try {
                const errorDesc = searchParams.get('error_description') || searchParams.get('error');
                if (errorDesc) {
                    throw new Error(errorDesc);
                }

                const supabase = getSupabaseClient();
                if (!supabase) {
                    throw new Error('Supabase Auth is not configured for this environment.');
                }

                const code = searchParams.get('code');
                const nextPath = searchParams.get('next') || '/dashboard';
                const type = searchParams.get('type');

                // Exchange PKCE authorization code when present; handle already-exchanged case gracefully
                if (code) {
                    const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
                    if (exchangeError) {
                        // Check if detectSessionInUrl already completed the exchange
                        const { data: existing } = await supabase.auth.getSession();
                        if (!existing?.session) {
                            throw exchangeError;
                        }
                    }
                }

                const { data, error: sessionErr } = await supabase.auth.getSession();
                if (sessionErr || !data?.session?.access_token) {
                    throw new Error('Could not establish a verified authentication session.');
                }

                // Handle Supabase password recovery redirects cleanly
                if (type === 'recovery' || nextPath.includes('/forgot-password')) {
                    if (active) {
                        setStatusMessage('Verification complete. Redirecting to password reset...');
                        router.replace('/forgot-password?mode=recovery');
                    }
                    return;
                }

                setStatusMessage('Syncing secure session...');
                await loginWithSupabaseToken(data.session.access_token);

                if (active) {
                    router.replace(nextPath.startsWith('/') ? nextPath : '/dashboard');
                }
            } catch (err: any) {
                console.error('Auth callback error:', err);
                if (active) {
                    setErrorMessage(err?.message || 'Authentication failed. Please try signing in again.');
                }
            }
        }

        handleCallback();
        return () => {
            active = false;
        };
    }, [searchParams, router, loginWithSupabaseToken]);

    return (
        <div className="min-h-screen flex items-center justify-center bg-gov-50 dark:bg-gov-950 px-4 font-sans">
            <div className="max-w-md w-full bg-white dark:bg-gov-900 rounded-2xl shadow-gov-xl border border-gov-200 dark:border-gov-800 p-8 text-center">
                <img
                    src="/margrakshak-logo.webp"
                    alt="MargRakshak"
                    className="w-16 h-16 rounded-xl mx-auto mb-5 shadow-gov object-cover"
                />

                {errorMessage ? (
                    <>
                        <h1 className="text-xl font-bold text-danger-600 dark:text-danger-400 mb-2">
                            Sign-In Could Not Be Completed
                        </h1>
                        <p className="text-sm text-gov-600 dark:text-gov-400 mb-6 break-words">
                            {errorMessage}
                        </p>
                        <Link href="/login" className="btn btn-primary w-full justify-center">
                            Return to Citizen Login
                        </Link>
                    </>
                ) : (
                    <>
                        <div className="w-10 h-10 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
                        <h1 className="text-lg font-bold text-gov-900 dark:text-white mb-1">
                            MargRakshak Secure Auth
                        </h1>
                        <p className="text-sm text-gov-600 dark:text-gov-400">
                            {statusMessage}
                        </p>
                    </>
                )}
            </div>
        </div>
    );
}

export default function AuthCallbackPage() {
    return (
        <Suspense
            fallback={
                <div className="min-h-screen flex items-center justify-center bg-gov-50 dark:bg-gov-950">
                    <div className="w-10 h-10 border-4 border-primary-600 border-t-transparent rounded-full animate-spin" />
                </div>
            }
        >
            <AuthCallbackContent />
        </Suspense>
    );
}
