const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../config/database');
const config = require('../config/env');
const { hashPassword, comparePassword } = require('../utils/hash');
const { generateUserTokens, verifyToken } = require('../utils/jwt');
const { validate, userRegistrationSchema, loginSchema } = require('../utils/validation');
const { verifyUserToken } = require('../middleware/auth');
const {
    COOKIE_NAMES,
    hashToken,
    setSessionCookies,
    clearSessionCookies,
} = require('../utils/cookies');
const {
    supabaseAdmin,
    supabasePublic,
    isSupabaseAuthEnabled,
    isSupabaseAdminEnabled,
    verifySupabaseAccessToken,
    syncSupabaseUserToDb,
} = require('../config/supabase');

function getClientMeta(req) {
    const rawIp = req.ip || req.headers['x-forwarded-for'] || null;
    const ip = typeof rawIp === 'string' ? rawIp.split(',')[0].trim() : null;
    const userAgent = (req.headers['user-agent'] || '').slice(0, 500) || null;
    return { ip, userAgent };
}

/**
 * Issue backend access/refresh tokens, persist hashed refresh token, and set HttpOnly cookies.
 */
async function issueUserSession(req, res, user, { tokenFamily = uuidv4(), message = 'Login successful' } = {}) {
    const { accessToken, refreshToken } = generateUserTokens(user.id);
    const { ip, userAgent } = getClientMeta(req);

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    await db.query(
        `INSERT INTO refresh_tokens (user_id, token, expires_at, token_family, ip_address, user_agent, last_used_at)
         VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
        [user.id, hashToken(refreshToken), expiresAt, tokenFamily, ip, userAgent]
    );

    const csrfToken = setSessionCookies(res, req, 'user', { accessToken, refreshToken });

    return res.json({
        success: true,
        message,
        user: {
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            email_verified: Boolean(user.email_verified),
            auth_provider: user.auth_provider || 'email',
        },
        accessToken,
        refreshToken,
        csrfToken,
    });
}

/**
 * @route   POST /api/auth/register
 * @desc    Register a new citizen (via Supabase Auth when configured, synced with public.users)
 * @access  Public
 */
router.post('/register', validate(userRegistrationSchema), async (req, res) => {
    try {
        const { name, phone, password } = req.body;
        const email = req.body.email.trim().toLowerCase();

        // Check if user already exists (email)
        const existingUser = await db.query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
        if (existingUser.rows.length > 0) {
            return res.status(400).json({
                success: false,
                field: 'email',
                message: 'An account with this email already exists. Please sign in.',
            });
        }

        // Check if phone already registered
        if (phone) {
            const existingPhone = await db.query('SELECT id FROM users WHERE phone = $1', [phone]);
            if (existingPhone.rows.length > 0) {
                return res.status(400).json({
                    success: false,
                    field: 'phone',
                    message: 'An account with this phone number already exists.',
                });
            }
        }

        let user;

        if (isSupabaseAdminEnabled()) {
            const { data, error } = await supabaseAdmin.auth.admin.createUser({
                email,
                password,
                email_confirm: true,
                user_metadata: { name, full_name: name, phone: phone || null },
            });

            if (error) {
                const msg = error.message || 'Registration failed';
                const lower = msg.toLowerCase();
                const isDup = lower.includes('already') || lower.includes('exists') || lower.includes('registered');
                return res.status(isDup ? 400 : 500).json({
                    success: false,
                    ...(isDup ? { field: lower.includes('phone') ? 'phone' : 'email' } : {}),
                    message: msg,
                });
            }

            try {
                user = await syncSupabaseUserToDb(data.user, { name, phone });
            } catch (syncErr) {
                // Roll back newly created Supabase Auth user if local DB insert fails
                await supabaseAdmin.auth.admin.deleteUser(data.user.id).catch(() => {});
                throw syncErr;
            }
        } else if (isSupabaseAuthEnabled() && supabasePublic) {
            const { data, error } = await supabasePublic.auth.signUp({
                email,
                password,
                options: {
                    data: { name, full_name: name, phone: phone || null },
                },
            });

            if (error) {
                return res.status(400).json({
                    success: false,
                    message: error.message || 'Registration failed',
                });
            }

            if (data?.user) {
                user = await syncSupabaseUserToDb(data.user, { name, phone });
            }
        }

        if (!user) {
            const passwordHash = await hashPassword(password);
            const verificationToken = uuidv4();

            const result = await db.query(
                `INSERT INTO users (name, email, phone, password_hash, verification_token, auth_provider)
                 VALUES ($1, $2, $3, $4, $5, 'email')
                 RETURNING id, name, email, phone, email_verified, auth_provider, created_at`,
                [name, email, phone || null, passwordHash, verificationToken]
            );
            user = result.rows[0];
        }

        res.status(201).json({
            success: true,
            message: 'User registered successfully.',
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
            },
        });
    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({
            success: false,
            message: 'Registration failed',
        });
    }
});

/**
 * @route   POST /api/auth/login
 * @desc    Login citizen (Supabase Auth primary + automatic legacy bcrypt migration + HttpOnly cookies)
 * @access  Public
 */
router.post('/login', validate(loginSchema), async (req, res) => {
    try {
        const email = req.body.email.trim().toLowerCase();
        const { password } = req.body;

        let user = null;

        // 1. Authenticate with Supabase GoTrue Auth if configured
        if (isSupabaseAuthEnabled() && supabasePublic) {
            const { data, error } = await supabasePublic.auth.signInWithPassword({
                email,
                password,
            });

            if (!error && data?.user) {
                user = await syncSupabaseUserToDb(data.user);
                return issueUserSession(req, res, user, { message: 'Login successful' });
            }
        }

        // 2. Check local DB record (handles pre-Supabase users and migrates them seamlessly)
        const result = await db.query(
            `SELECT id, name, email, phone, password_hash, status, email_verified, supabase_uid, auth_provider
             FROM users WHERE LOWER(email) = $1 LIMIT 1`,
            [email]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email or password',
            });
        }

        user = result.rows[0];

        if (user.status !== 'active') {
            return res.status(403).json({
                success: false,
                message: 'Account is suspended',
            });
        }

        if (!user.password_hash || user.password_hash === 'SUPABASE_AUTH_MANAGED') {
            return res.status(401).json({
                success: false,
                message: 'Please sign in with Google or reset your password.',
            });
        }

        const isValidPassword = await comparePassword(password, user.password_hash);
        if (!isValidPassword) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email or password',
            });
        }

        // Transparently migrate verified legacy user into Supabase Auth if enabled
        if (isSupabaseAdminEnabled() && !user.supabase_uid) {
            try {
                const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
                    email,
                    password,
                    email_confirm: true,
                    user_metadata: { name: user.name, full_name: user.name, phone: user.phone || null },
                });
                if (!createErr && created?.user) {
                    await db.query(
                        'UPDATE users SET supabase_uid = $1, email_verified = true, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                        [created.user.id, user.id]
                    );
                    user.supabase_uid = created.user.id;
                    user.email_verified = true;
                }
            } catch (migErr) {
                console.warn('Supabase auto-migration skipped:', migErr.message);
            }
        }

        await db.query('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1', [user.id]);
        return issueUserSession(req, res, user, { message: 'Login successful' });
    } catch (error) {
        if (error.status === 403) {
            return res.status(403).json({ success: false, message: error.message });
        }
        console.error('Login error:', error);
        res.status(500).json({
            success: false,
            message: config.NODE_ENV === 'production' ? 'Login failed' : `Login failed: ${error.message}`,
        });
    }
});

/**
 * @route   POST /api/auth/supabase-session
 * @desc    Exchange a verified Supabase PKCE OAuth/Recovery access token for HttpOnly session cookies
 * @access  Public
 */
router.post('/supabase-session', async (req, res) => {
    try {
        const accessToken = req.body.access_token || req.body.accessToken;
        if (!accessToken) {
            return res.status(400).json({
                success: false,
                message: 'Supabase access token is required',
            });
        }

        if (!isSupabaseAuthEnabled()) {
            return res.status(503).json({
                success: false,
                message: 'Supabase Auth is not configured on the server yet',
            });
        }

        const sbUser = await verifySupabaseAccessToken(accessToken);
        if (!sbUser || !sbUser.email) {
            return res.status(401).json({
                success: false,
                message: 'Invalid or expired Supabase session token',
            });
        }

        const user = await syncSupabaseUserToDb(sbUser);
        return issueUserSession(req, res, user, { message: 'Authentication successful' });
    } catch (error) {
        if (error.status === 403) {
            return res.status(403).json({ success: false, message: error.message });
        }
        console.error('Supabase session exchange error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to verify Supabase session',
        });
    }
});

/**
 * @route   POST /api/auth/google
 * @desc    Authenticate or register citizen via Google ID token (GSI fallback)
 * @access  Public
 */
router.post('/google', async (req, res) => {
    try {
        const { credential } = req.body;

        if (!credential) {
            return res.status(400).json({
                success: false,
                message: 'Google credential token is required',
            });
        }

        const googleRes = await fetch(
            `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
        );

        if (!googleRes.ok) {
            return res.status(401).json({
                success: false,
                message: 'Invalid or expired Google authentication token',
            });
        }

        const payload = await googleRes.json();

        // Strict issuer check
        if (payload.iss !== 'accounts.google.com' && payload.iss !== 'https://accounts.google.com') {
            return res.status(401).json({
                success: false,
                message: 'Invalid Google token issuer',
            });
        }

        // Strict expiry check
        if (payload.exp && Number(payload.exp) * 1000 < Date.now()) {
            return res.status(401).json({
                success: false,
                message: 'Google token has expired',
            });
        }

        // Ensure email exists and is verified by Google
        if (!payload.email || (payload.email_verified !== 'true' && payload.email_verified !== true)) {
            return res.status(400).json({
                success: false,
                message: 'Google account email is not verified',
            });
        }

        // Validate audience against GOOGLE_CLIENT_ID
        const expectedAud = process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
        if (expectedAud && payload.aud !== expectedAud) {
            return res.status(401).json({
                success: false,
                message: 'Google token audience mismatch',
            });
        }

        const email = payload.email.trim().toLowerCase();
        const name = payload.name || payload.email.split('@')[0];

        const existingUser = await db.query(
            'SELECT id, name, email, phone, status, email_verified, supabase_uid, auth_provider FROM users WHERE LOWER(email) = $1',
            [email]
        );

        let user;

        if (existingUser.rows.length > 0) {
            user = existingUser.rows[0];

            if (user.status !== 'active') {
                return res.status(403).json({
                    success: false,
                    message: 'Account is suspended or deactivated',
                });
            }

            await db.query(
                `UPDATE users
                 SET email_verified = true,
                     auth_provider = COALESCE(auth_provider, 'google'),
                     last_login = CURRENT_TIMESTAMP,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1`,
                [user.id]
            );
            user.email_verified = true;
        } else {
            if (isSupabaseAdminEnabled()) {
                const { data, error } = await supabaseAdmin.auth.admin.createUser({
                    email,
                    email_confirm: true,
                    user_metadata: { name, full_name: name, avatar_url: payload.picture || null },
                    app_metadata: { provider: 'google' },
                });
                if (!error && data?.user) {
                    user = await syncSupabaseUserToDb(data.user, { name });
                }
            }

            if (!user) {
                const newUserResult = await db.query(
                    `INSERT INTO users (name, email, password_hash, email_verified, status, auth_provider, last_login)
                     VALUES ($1, $2, 'GOOGLE_OAUTH_MANAGED', true, 'active', 'google', CURRENT_TIMESTAMP)
                     RETURNING id, name, email, phone, status, email_verified, auth_provider`,
                    [name, email]
                );
                user = newUserResult.rows[0];
            }
        }

        return issueUserSession(req, res, user, { message: 'Google authentication successful' });
    } catch (error) {
        console.error('Google auth error:', error);
        res.status(500).json({
            success: false,
            message: config.NODE_ENV === 'production' ? 'Google login failed' : `Google login failed: ${error.message}`,
        });
    }
});

/**
 * @route   GET /api/auth/me
 * @desc    Verify active session (via HttpOnly cookie or Bearer header) and return user profile
 * @access  Private
 */
router.get('/me', verifyUserToken, async (req, res) => {
    const authMode = req.headers.authorization?.startsWith('Bearer ') ? 'bearer' : 'cookie';
    res.json({
        success: true,
        authMode,
        user: {
            id: req.user.id,
            name: req.user.name,
            email: req.user.email,
            phone: req.user.phone,
            email_verified: Boolean(req.user.email_verified),
            auth_provider: req.user.auth_provider || 'email',
        },
    });
});

/**
 * @route   POST /api/auth/refresh
 * @desc    Rotate refresh token (accepts HttpOnly cookie or request body) with reuse detection
 * @access  Public
 */
router.post('/refresh', async (req, res) => {
    try {
        const refreshToken = req.cookies?.[COOKIE_NAMES.user.refresh] || req.body?.refreshToken;

        if (!refreshToken) {
            return res.status(401).json({
                success: false,
                message: 'Refresh token required',
            });
        }

        // Verify cryptographic signature first
        let decoded;
        try {
            decoded = verifyToken(refreshToken, 'user');
        } catch (err) {
            clearSessionCookies(res, req, 'user');
            return res.status(401).json({
                success: false,
                message: 'Invalid or expired refresh token',
            });
        }

        const hashed = hashToken(refreshToken);

        // Lookup hashed token (also check raw token for seamless migration of pre-upgrade sessions)
        const result = await db.query(
            `SELECT rt.id, rt.user_id, rt.expires_at, rt.revoked, rt.token_family, u.status
             FROM refresh_tokens rt
             JOIN users u ON u.id = rt.user_id
             WHERE rt.token = $1 OR rt.token = $2
             LIMIT 1`,
            [hashed, refreshToken]
        );

        if (result.rows.length === 0) {
            clearSessionCookies(res, req, 'user');
            return res.status(401).json({
                success: false,
                message: 'Invalid refresh token',
            });
        }

        const tokenData = result.rows[0];

        // Reuse detection: if an already-revoked token is replayed, revoke the entire session family
        if (tokenData.revoked) {
            if (tokenData.token_family) {
                await db.query(
                    'UPDATE refresh_tokens SET revoked = true, revoked_at = CURRENT_TIMESTAMP WHERE token_family = $1 AND revoked = false',
                    [tokenData.token_family]
                );
            } else {
                await db.query(
                    'UPDATE refresh_tokens SET revoked = true, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = false',
                    [tokenData.user_id]
                );
            }
            clearSessionCookies(res, req, 'user');
            return res.status(401).json({
                success: false,
                code: 'TOKEN_REUSE_DETECTED',
                message: 'Session security check failed. Please sign in again.',
            });
        }

        if (new Date(tokenData.expires_at) < new Date()) {
            clearSessionCookies(res, req, 'user');
            return res.status(401).json({
                success: false,
                message: 'Refresh token expired',
            });
        }

        if (tokenData.status !== 'active') {
            clearSessionCookies(res, req, 'user');
            return res.status(403).json({
                success: false,
                message: 'User account is suspended',
            });
        }

        // Rotate refresh token atomically
        const { accessToken, refreshToken: newRefreshToken } = generateUserTokens(decoded.userId);
        const tokenFamily = tokenData.token_family || uuidv4();
        const { ip, userAgent } = getClientMeta(req);
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 7);

        await db.transaction(async (client) => {
            await client.query(
                'UPDATE refresh_tokens SET revoked = true, revoked_at = CURRENT_TIMESTAMP, last_used_at = CURRENT_TIMESTAMP WHERE id = $1',
                [tokenData.id]
            );
            await client.query(
                `INSERT INTO refresh_tokens (user_id, token, expires_at, token_family, ip_address, user_agent, last_used_at)
                 VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
                [tokenData.user_id, hashToken(newRefreshToken), expiresAt, tokenFamily, ip, userAgent]
            );
        });

        const csrfToken = setSessionCookies(res, req, 'user', {
            accessToken,
            refreshToken: newRefreshToken,
        });

        res.json({
            success: true,
            accessToken,
            refreshToken: newRefreshToken,
            csrfToken,
        });
    } catch (error) {
        console.error('Token refresh error:', error);
        res.status(500).json({
            success: false,
            message: 'Token refresh failed',
        });
    }
});

/**
 * @route   POST /api/auth/logout
 * @desc    Logout user (revoke refresh token & clear HttpOnly cookies)
 * @access  Public
 */
router.post('/logout', async (req, res) => {
    try {
        const refreshToken = req.cookies?.[COOKIE_NAMES.user.refresh] || req.body?.refreshToken;

        if (refreshToken) {
            await db.query(
                `UPDATE refresh_tokens
                 SET revoked = true, revoked_at = CURRENT_TIMESTAMP
                 WHERE token = $1 OR token = $2`,
                [hashToken(refreshToken), refreshToken]
            );
        }

        clearSessionCookies(res, req, 'user');

        res.json({
            success: true,
            message: 'Logout successful',
        });
    } catch (error) {
        console.error('Logout error:', error);
        res.status(500).json({
            success: false,
            message: 'Logout failed',
        });
    }
});

/**
 * @route   POST /api/auth/logout-all
 * @desc    Revoke all active citizen sessions across all devices/browsers
 * @access  Private
 */
router.post('/logout-all', verifyUserToken, async (req, res) => {
    try {
        await db.query(
            'UPDATE refresh_tokens SET revoked = true, revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked = false',
            [req.user.id]
        );

        clearSessionCookies(res, req, 'user');

        res.json({
            success: true,
            message: 'Signed out from all devices successfully',
        });
    } catch (error) {
        console.error('Logout-all error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to sign out from all devices',
        });
    }
});

module.exports = router;
