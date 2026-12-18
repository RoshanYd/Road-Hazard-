const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../../config/database');
const config = require('../../config/env');
const { comparePassword } = require('../../utils/hash');
const { generateAdminTokens, verifyToken } = require('../../utils/jwt');
const { validate, loginSchema } = require('../../utils/validation');
const { verifyAdminToken } = require('../../middleware/auth');
const {
    COOKIE_NAMES,
    hashToken,
    setSessionCookies,
    clearSessionCookies,
} = require('../../utils/cookies');

function getClientMeta(req) {
    const rawIp = req.ip || req.headers['x-forwarded-for'] || null;
    const ip = typeof rawIp === 'string' ? rawIp.split(',')[0].trim() : null;
    const userAgent = (req.headers['user-agent'] || '').slice(0, 500) || null;
    return { ip, userAgent };
}

/**
 * @route   POST /api/admin/auth/login
 * @desc    Admin login (hardened with HttpOnly cookies + hashed refresh token + Bearer fallback)
 * @access  Public
 */
router.post('/login', validate(loginSchema), async (req, res) => {
    try {
        const { email, password } = req.body;
        const normalized = (email || '').trim().toLowerCase();
        const altEmail = normalized === 'admin.gov.in' ? 'admin@gov.in' : (normalized === 'admin@gov.in' ? 'admin.gov.in' : normalized);

        const result = await db.query(
            `SELECT id, name, email, password_hash, role, department, permissions, is_active 
             FROM admins WHERE LOWER(email) = $1 OR LOWER(email) = $2`,
            [normalized, altEmail]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                success: false,
                message: 'Invalid credentials',
            });
        }

        const admin = result.rows[0];

        if (!admin.is_active) {
            return res.status(403).json({
                success: false,
                message: 'Account is deactivated',
            });
        }

        const isValidPassword = await comparePassword(password, admin.password_hash);
        if (!isValidPassword) {
            return res.status(401).json({
                success: false,
                message: 'Invalid credentials',
            });
        }

        const { accessToken, refreshToken } = generateAdminTokens(admin.id, admin.role);
        const tokenFamily = uuidv4();
        const { ip, userAgent } = getClientMeta(req);

        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 7);

        await db.query(
            `INSERT INTO refresh_tokens (admin_id, token, expires_at, token_family, ip_address, user_agent, last_used_at)
             VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
            [admin.id, hashToken(refreshToken), expiresAt, tokenFamily, ip, userAgent]
        );

        await db.query(
            'UPDATE admins SET last_login = CURRENT_TIMESTAMP WHERE id = $1',
            [admin.id]
        );

        const csrfToken = setSessionCookies(res, req, 'admin', { accessToken, refreshToken });

        res.json({
            success: true,
            message: 'Login successful',
            admin: {
                id: admin.id,
                name: admin.name,
                email: admin.email,
                role: admin.role,
                department: admin.department,
                permissions: admin.permissions,
            },
            accessToken,
            refreshToken,
            csrfToken,
        });
    } catch (error) {
        console.error('Admin login error:', error);
        res.status(500).json({
            success: false,
            message: config.NODE_ENV === 'production' ? 'Login failed' : `Login failed: ${error.message}`,
        });
    }
});

/**
 * @route   GET /api/admin/auth/me
 * @desc    Verify active admin session via HttpOnly cookie or Bearer header
 * @access  Private (Admin)
 */
router.get('/me', verifyAdminToken, async (req, res) => {
    const authMode = req.headers.authorization?.startsWith('Bearer ') ? 'bearer' : 'cookie';
    res.json({
        success: true,
        authMode,
        admin: {
            id: req.admin.id,
            name: req.admin.name,
            email: req.admin.email,
            role: req.admin.role,
            department: req.admin.department,
            permissions: req.admin.permissions,
        },
    });
});

/**
 * @route   POST /api/admin/auth/refresh
 * @desc    Rotate admin refresh token with reuse detection & active-status check
 * @access  Public
 */
router.post('/refresh', async (req, res) => {
    try {
        const refreshToken = req.cookies?.[COOKIE_NAMES.admin.refresh] || req.body?.refreshToken;

        if (!refreshToken) {
            return res.status(401).json({
                success: false,
                message: 'Refresh token required',
            });
        }

        let decoded;
        try {
            decoded = verifyToken(refreshToken, 'admin');
        } catch (err) {
            clearSessionCookies(res, req, 'admin');
            return res.status(401).json({
                success: false,
                message: 'Invalid or expired refresh token',
            });
        }

        const hashed = hashToken(refreshToken);

        const result = await db.query(
            `SELECT rt.id, rt.admin_id, rt.expires_at, rt.revoked, rt.token_family, a.role, a.is_active
             FROM refresh_tokens rt
             JOIN admins a ON a.id = rt.admin_id
             WHERE (rt.token = $1 OR rt.token = $2) AND rt.admin_id IS NOT NULL
             LIMIT 1`,
            [hashed, refreshToken]
        );

        if (result.rows.length === 0) {
            clearSessionCookies(res, req, 'admin');
            return res.status(401).json({
                success: false,
                message: 'Invalid refresh token',
            });
        }

        const tokenData = result.rows[0];

        if (tokenData.revoked) {
            if (tokenData.token_family) {
                await db.query(
                    'UPDATE refresh_tokens SET revoked = true, revoked_at = CURRENT_TIMESTAMP WHERE token_family = $1 AND revoked = false',
                    [tokenData.token_family]
                );
            } else {
                await db.query(
                    'UPDATE refresh_tokens SET revoked = true, revoked_at = CURRENT_TIMESTAMP WHERE admin_id = $1 AND revoked = false',
                    [tokenData.admin_id]
                );
            }
            clearSessionCookies(res, req, 'admin');
            return res.status(401).json({
                success: false,
                code: 'TOKEN_REUSE_DETECTED',
                message: 'Admin session security check failed. Please sign in again.',
            });
        }

        if (new Date(tokenData.expires_at) < new Date()) {
            clearSessionCookies(res, req, 'admin');
            return res.status(401).json({
                success: false,
                message: 'Refresh token expired',
            });
        }

        if (!tokenData.is_active) {
            clearSessionCookies(res, req, 'admin');
            return res.status(403).json({
                success: false,
                message: 'Admin account is deactivated',
            });
        }

        const { accessToken, refreshToken: newRefreshToken } = generateAdminTokens(decoded.adminId, tokenData.role);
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
                `INSERT INTO refresh_tokens (admin_id, token, expires_at, token_family, ip_address, user_agent, last_used_at)
                 VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
                [tokenData.admin_id, hashToken(newRefreshToken), expiresAt, tokenFamily, ip, userAgent]
            );
        });

        const csrfToken = setSessionCookies(res, req, 'admin', {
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
        console.error('Admin token refresh error:', error);
        res.status(500).json({
            success: false,
            message: 'Token refresh failed',
        });
    }
});

/**
 * @route   POST /api/admin/auth/logout
 * @desc    Logout admin (revoke token & clear HttpOnly cookies)
 * @access  Public
 */
router.post('/logout', async (req, res) => {
    try {
        const refreshToken = req.cookies?.[COOKIE_NAMES.admin.refresh] || req.body?.refreshToken;

        if (refreshToken) {
            await db.query(
                `UPDATE refresh_tokens
                 SET revoked = true, revoked_at = CURRENT_TIMESTAMP
                 WHERE token = $1 OR token = $2`,
                [hashToken(refreshToken), refreshToken]
            );
        }

        clearSessionCookies(res, req, 'admin');

        res.json({
            success: true,
            message: 'Logout successful',
        });
    } catch (error) {
        console.error('Admin logout error:', error);
        res.status(500).json({
            success: false,
            message: 'Logout failed',
        });
    }
});

/**
 * @route   POST /api/admin/auth/logout-all
 * @desc    Revoke all active admin sessions
 * @access  Private (Admin)
 */
router.post('/logout-all', verifyAdminToken, async (req, res) => {
    try {
        await db.query(
            'UPDATE refresh_tokens SET revoked = true, revoked_at = CURRENT_TIMESTAMP WHERE admin_id = $1 AND revoked = false',
            [req.admin.id]
        );

        clearSessionCookies(res, req, 'admin');

        res.json({
            success: true,
            message: 'Signed out from all admin sessions',
        });
    } catch (error) {
        console.error('Admin logout-all error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to sign out from all sessions',
        });
    }
});

module.exports = router;
