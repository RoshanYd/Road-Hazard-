const isVercel = Boolean(process.env.VERCEL);

const apiUrl =
    process.env.NEXT_PUBLIC_API_URL ||
    (isVercel ? 'https://margrakshak-backend.onrender.com/api' : 'http://localhost:5000/api');

const adminPortalUrl =
    process.env.NEXT_PUBLIC_ADMIN_PORTAL_URL ||
    (isVercel ? 'https://margrakshak-admin.vercel.app' : 'http://localhost:3001');

const cspHeader = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://accounts.google.com https://apis.google.com https://vercel.live",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com https://unpkg.com",
    "img-src 'self' data: blob: https: http://localhost:5000",
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self' https://margrakshak-backend.onrender.com wss://margrakshak-backend.onrender.com https://*.supabase.co wss://*.supabase.co https://accounts.google.com https://oauth2.googleapis.com https://nominatim.openstreetmap.org https://vercel.live http://localhost:5000 ws://localhost:5000",
    "frame-src 'self' https://accounts.google.com https://*.supabase.co",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isVercel ? ['upgrade-insecure-requests'] : []),
].join('; ');

/** @type {import('next').NextConfig} */
const nextConfig = {
    ...(process.env.STANDALONE === 'true' ? { output: 'standalone' } : {}),
    reactStrictMode: true,
    images: {
        domains: ['localhost', 'margrakshak-backend.onrender.com'],
    },
    typescript: {
        ignoreBuildErrors: true,
    },
    eslint: {
        ignoreDuringBuilds: true,
    },
    env: {
        NEXT_PUBLIC_API_URL: apiUrl,
        NEXT_PUBLIC_ADMIN_PORTAL_URL: adminPortalUrl,
    },
    async headers() {
        return [
            {
                source: '/(.*)',
                headers: [
                    { key: 'Content-Security-Policy', value: cspHeader },
                    { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
                    { key: 'X-Content-Type-Options', value: 'nosniff' },
                    { key: 'X-Frame-Options', value: 'DENY' },
                    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
                    { key: 'X-DNS-Prefetch-Control', value: 'on' },
                    { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(self), microphone=()' },
                ],
            },
        ];
    },
};

module.exports = nextConfig;
