const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const path = require('path');
const config = require('./config/env');
const db = require('./config/database');
const { httpLogger } = require('./middleware/logger');
const { ensureUploadDir } = require('./services/imageUpload');
const { verifyCsrfIfCookieAuth } = require('./utils/cookies');
const { isSupabaseAuthEnabled } = require('./config/supabase');

// Initialize Express app
const app = express();

// Trust reverse proxy (Render, Vercel, Nginx) so rate limiting and req.ip work accurately
app.set('trust proxy', 1);

// ================================
// MIDDLEWARE
// ================================

// Security headers (allow cross-origin image loads for /uploads while enforcing frame/referrer/mime protections)
app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: config.NODE_ENV === 'production'
        ? { maxAge: 31536000, includeSubDomains: true, preload: true }
        : false,
}));

// Explicit CORS allowlist (never allow arbitrary third-party origins with credentials)
const rawAllowedOrigins = [
    config.frontendUrls.user,
    config.frontendUrls.admin,
    config.frontendUrls.extraAllowedOrigins,
    'https://margrakshak-citizen.vercel.app',
    'https://margrakshak-admin.vercel.app',
    'http://localhost:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:3001',
].filter(Boolean);

const allowedOrigins = Array.from(new Set(
    rawAllowedOrigins
        .flatMap(url => (url.includes(',') ? url.split(',') : [url]))
        .map(url => url.trim().replace(/\/+$/, ''))
        .filter(Boolean)
));

function isAllowedOrigin(origin) {
    if (!origin) return true; // Mobile apps, curl, or server-to-server requests without Origin header
    const normalizedOrigin = origin.replace(/\/+$/, '');
    if (allowedOrigins.includes(normalizedOrigin)) {
        return true;
    }

    try {
        const parsed = new URL(normalizedOrigin);
        // Allow only MargRakshak Vercel preview/production subdomains (not arbitrary third-party *.vercel.app apps)
        if (
            parsed.protocol === 'https:' &&
            (/^margrakshak-[a-z0-9-]+\.vercel\.app$/i.test(parsed.hostname) ||
             /^[a-z0-9-]+-roshans-projects-[a-z0-9-]+\.vercel\.app$/i.test(parsed.hostname))
        ) {
            return true;
        }
        // Allow localhost / 127.0.0.1 on non-production environments
        if (
            config.NODE_ENV !== 'production' &&
            (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
        ) {
            return true;
        }
    } catch (e) {
        return false;
    }

    return false;
}

app.use(cors({
    origin: (origin, callback) => {
        if (isAllowedOrigin(origin)) {
            return callback(null, true);
        }
        const err = new Error(`Origin ${origin} is not allowed by CORS`);
        err.status = 403;
        return callback(err);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Requested-With'],
    exposedHeaders: ['X-RateLimit-Remaining', 'X-RateLimit-Reset'],
}));

// Cookie & body parsers
app.use(cookieParser());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// HTTP request logger
app.use(httpLogger);

// CSRF defense for cookie-authenticated mutations
app.use('/api/', verifyCsrfIfCookieAuth);

// Global API rate limiting
const limiter = rateLimit({
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.maxRequests,
    message: { success: false, message: 'Too many requests from this IP, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false,
});
app.use('/api/', limiter);

// Dedicated brute-force protection for authentication endpoints
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20, // 20 attempts per 15 min per IP
    message: { success: false, message: 'Too many authentication attempts. Please try again after 15 minutes.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// Strict rate limit for OTP / password reset endpoints
const passwordResetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 8,
    message: { success: false, message: 'Too many password reset attempts. Please wait 15 minutes.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// AI & Chatbot rate limit to prevent API quota abuse
const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: { success: false, message: 'AI request limit reached. Please try again shortly.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// Serve uploaded files statically
app.use('/uploads', express.static(path.join(__dirname, config.upload.directory)));

// ================================
// ROUTES
// ================================

// Root route - API info
app.get('/', (req, res) => {
    res.json({
        success: true,
        name: 'MargRakshak Road Hazard Reporting Platform - API',
        version: '2.0.0',
        supabaseAuthEnabled: isSupabaseAuthEnabled(),
        endpoints: {
            health: '/health',
            userAuth: '/api/auth',
            reports: '/api/reports',
            adminAuth: '/api/admin/auth',
            adminDashboard: '/api/admin/dashboard',
            adminReports: '/api/admin/reports',
        },
        timestamp: new Date().toISOString(),
    });
});

// Health check
app.get('/health', (req, res) => {
    res.json({
        success: true,
        message: 'Server is running',
        supabaseAuthEnabled: isSupabaseAuthEnabled(),
        timestamp: new Date().toISOString(),
    });
});

// Auth rate limiters
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/google', authLimiter);
app.use('/api/auth/supabase-session', authLimiter);
app.use('/api/admin/auth/login', authLimiter);

app.use('/api/auth/forgot-password', passwordResetLimiter);
app.use('/api/auth/verify-reset-token', passwordResetLimiter);
app.use('/api/auth/reset-password', passwordResetLimiter);
app.use('/api/admin/auth/forgot-password', passwordResetLimiter);
app.use('/api/admin/auth/verify-reset-token', passwordResetLimiter);
app.use('/api/admin/auth/reset-password', passwordResetLimiter);

// User routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/auth', require('./routes/passwordReset'));  // forgot-password & reset-password
app.use('/api/reports', require('./routes/reports'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/chatbot', aiLimiter, require('./routes/chatbot'));
app.use('/api/ai', aiLimiter, require('./routes/ai'));
app.use('/api/sensor', require('./routes/sensor'));

// Admin routes (separate from user routes)
app.use('/api/admin/auth', require('./routes/admin/auth'));
app.use('/api/admin/auth', require('./routes/admin/passwordReset')); // admin forgot-password & reset-password
app.use('/api/admin/dashboard', require('./routes/admin/dashboard'));
app.use('/api/admin/reports', require('./routes/admin/reports'));
app.use('/api/admin/audit', require('./routes/admin/audit'));

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: 'Route not found',
    });
});

// Global error handler
app.use((err, req, res, next) => {
    console.error('Global error handler:', err.message || err);

    const status = err.status || 500;
    const message =
        config.NODE_ENV === 'production' && status >= 500
            ? 'Internal server error'
            : (err.message || 'Internal server error');

    res.status(status).json({
        success: false,
        message,
        ...(config.NODE_ENV === 'development' && { stack: err.stack }),
    });
});

// ================================
// SERVER INITIALIZATION
// ================================

const startServer = async () => {
    const MAX_RETRIES = 3;
    const RETRY_DELAY_MS = 5000;

    // Ensure upload directory exists
    await ensureUploadDir();
    console.log('✓ Upload directory ready');

    // Test database connection with retries
    let dbConnected = false;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
            await db.query('SELECT NOW()');
            console.log('✓ Database connection successful');
            dbConnected = true;
            break;
        } catch (error) {
            console.error(`Database connection attempt ${attempt}/${MAX_RETRIES} failed:`, error.message);
            if (attempt < MAX_RETRIES) {
                console.log(`Retrying in ${RETRY_DELAY_MS / 1000}s...`);
                await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
            }
        }
    }

    if (!dbConnected) {
        console.warn('⚠ Could not connect to database after retries. Starting server anyway — some endpoints may fail.');
    }

    // Create HTTP server and attach WebSocket
    const http = require('http');
    const wsService = require('./services/websocket');
    const server = http.createServer(app);
    wsService.attach(server);

    // Make wsService available to routes
    app.set('wsService', wsService);

    // Start server
    const PORT = config.PORT;
    server.listen(PORT, () => {
        console.log(`
╔════════════════════════════════════════════════╗
║  MargRakshak Platform - Backend API            ║
║  Environment: ${config.NODE_ENV.padEnd(31)} ║
║  Port: ${PORT.toString().padEnd(39)} ║
║  Supabase Auth: ${(isSupabaseAuthEnabled() ? 'Enabled' : 'DB Fallback').padEnd(29)} ║
║  User Frontend: ${config.frontendUrls.user.padEnd(27)} ║
║  Admin Frontend: ${config.frontendUrls.admin.padEnd(26)} ║
║  WebSocket: ws://localhost:${(PORT + '/ws').padEnd(19)} ║
╚════════════════════════════════════════════════╝
      `);
        console.log('Server is ready to accept connections');
    });
};


// Graceful shutdown
process.on('SIGTERM', async () => {
    console.log('\nSIGTERM signal received: closing HTTP server');
    await db.shutdown();
    process.exit(0);
});

process.on('SIGINT', async () => {
    console.log('\nSIGINT signal received: closing HTTP server');
    await db.shutdown();
    process.exit(0);
});

// Start the server unless explicitly skipped for unit tests
if (process.env.SKIP_SERVER_LISTEN !== 'true') {
    startServer();
}

module.exports = app;
