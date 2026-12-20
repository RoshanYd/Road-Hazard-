const crypto = require('crypto');
const db = require('../config/database');
const config = require('../config/env');
const { hashPassword } = require('./hash');
const { hashToken } = require('./cookies');
const { sendEmail } = require('../services/notifications');
const { supabaseAdmin, supabasePublic, isSupabaseAdminEnabled, isSupabaseAuthEnabled } = require('../config/supabase');

const MAX_OTP_ATTEMPTS = 5;
const STRONG_PASSWORD_REGEX = /(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])/;

function buildOtpHash(roleType, email, otp) {
    return hashToken(`${roleType}:${email.toLowerCase().trim()}:${otp.trim()}`);
}

function getRoleConfig(roleType) {
    if (roleType === 'admin') {
        return {
            table: 'admins',
            fkCol: 'admin_id',
            activeCheck: 'is_active = true',
            label: 'Admin',
        };
    }
    return {
        table: 'users',
        fkCol: 'user_id',
        activeCheck: "status = 'active'",
        label: 'Citizen',
    };
}

/**
 * Request a password reset OTP (never leaks OTP in HTTP response).
 */
async function handleForgotPassword(req, res, roleType) {
    try {
        const { email } = req.body;
        if (!email || typeof email !== 'string') {
            return res.status(400).json({ success: false, message: 'Email is required' });
        }

        const normalizedEmail = email.toLowerCase().trim();
        const cfg = getRoleConfig(roleType);

        // Generic success message prevents user/email enumeration
        const genericResponse = {
            success: true,
            message: 'If an active account with that email exists, password reset instructions have been sent.',
            expiresIn: '15 minutes',
        };

        const accountRes = await db.query(
            `SELECT id, name, email${roleType === 'user' ? ', supabase_uid' : ''}
             FROM ${cfg.table}
             WHERE LOWER(email) = $1 AND ${cfg.activeCheck}
             LIMIT 1`,
            [normalizedEmail]
        );

        if (accountRes.rows.length === 0) {
            return res.json(genericResponse);
        }

        const account = accountRes.rows[0];

        // If citizen email delivery isn't configured locally, try Supabase's built-in recovery email
        const emailConfigured = Boolean(config.email.user && config.email.password);
        if (roleType === 'user' && !emailConfigured && isSupabaseAuthEnabled() && supabasePublic) {
            // Ensure legacy citizen exists in Supabase auth.users before requesting recovery email
            if (!account.supabase_uid && isSupabaseAdminEnabled()) {
                const tempPwd = crypto.randomBytes(24).toString('hex') + 'Aa1!';
                const { data: sbCreated } = await supabaseAdmin.auth.admin.createUser({
                    email: normalizedEmail,
                    password: tempPwd,
                    email_confirm: true,
                    user_metadata: { name: account.name, full_name: account.name },
                }).catch(() => ({ data: null }));
                if (sbCreated?.user?.id) {
                    await db.query(
                        'UPDATE users SET supabase_uid = $1, email_verified = true WHERE id = $2',
                        [sbCreated.user.id, account.id]
                    ).catch(() => {});
                }
            }
            const redirectBase = (req.headers.origin || config.frontendUrls.user || 'http://localhost:3000').replace(/\/+$/, '');
            await supabasePublic.auth.resetPasswordForEmail(normalizedEmail, {
                redirectTo: `${redirectBase}/auth/callback?next=/forgot-password`,
            }).catch((err) => {
                console.warn('Supabase recovery email skipped:', err.message);
            });
        }

        // Invalidate existing unused OTPs for this account
        await db.query(
            `UPDATE password_reset_tokens SET used = true WHERE ${cfg.fkCol} = $1 AND used = false`,
            [account.id]
        );

        // Generate 6-digit OTP and store only its salted SHA-256 hash
        const otp = crypto.randomInt(100000, 1000000).toString();
        const otpHash = buildOtpHash(roleType, normalizedEmail, otp);
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

        await db.query(
            `INSERT INTO password_reset_tokens (${cfg.fkCol}, token, expires_at, attempts)
             VALUES ($1, $2, $3, 0)`,
            [account.id, otpHash, expiresAt]
        );

        if (emailConfigured) {
            await sendEmail(
                account.email,
                `MargRakshak ${cfg.label} Password Reset OTP`,
                `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
                    <h2 style="color:#0e2450;">MargRakshak Password Reset</h2>
                    <p>Hello ${account.name},</p>
                    <p>Your one-time verification code is:</p>
                    <div style="font-size:28px;font-weight:bold;letter-spacing:6px;background:#f1f5f9;padding:12px 20px;border-radius:8px;text-align:center;color:#0e2450;">${otp}</div>
                    <p style="font-size:13px;color:#64748b;margin-top:16px;">This code expires in 15 minutes. If you did not request this, you can safely ignore this email.</p>
                </div>`
            );
        } else if (config.NODE_ENV === 'development') {
            console.info(`[DEV ONLY] Password reset OTP generated for ${cfg.label} (${account.email})`);
        }

        return res.json(genericResponse);
    } catch (error) {
        console.error(`Forgot password error (${roleType}):`, error.message);
        return res.status(500).json({ success: false, message: 'Something went wrong. Please try again.' });
    }
}

/**
 * Verify OTP with brute-force lockout protection.
 */
async function handleVerifyOtp(req, res, roleType) {
    try {
        const { email, token } = req.body;
        if (!email || !token) {
            return res.status(400).json({ success: false, message: 'Email and OTP are required' });
        }

        const normalizedEmail = email.toLowerCase().trim();
        const cfg = getRoleConfig(roleType);
        const otpHash = buildOtpHash(roleType, normalizedEmail, token);

        const activeRes = await db.query(
            `SELECT prt.id, prt.token, prt.expires_at, prt.attempts, acc.email, acc.name
             FROM password_reset_tokens prt
             JOIN ${cfg.table} acc ON acc.id = prt.${cfg.fkCol}
             WHERE LOWER(acc.email) = $1 AND prt.used = false
             ORDER BY prt.created_at DESC
             LIMIT 1`,
            [normalizedEmail]
        );

        if (activeRes.rows.length === 0) {
            return res.status(400).json({ success: false, message: 'Invalid or incorrect OTP.' });
        }

        const row = activeRes.rows[0];

        if (new Date(row.expires_at) < new Date()) {
            await db.query('UPDATE password_reset_tokens SET used = true WHERE id = $1', [row.id]);
            return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new one.' });
        }

        if (row.attempts >= MAX_OTP_ATTEMPTS) {
            await db.query('UPDATE password_reset_tokens SET used = true WHERE id = $1', [row.id]);
            return res.status(429).json({
                success: false,
                message: 'Too many invalid OTP attempts. Please request a new OTP.',
            });
        }

        if (row.token !== otpHash) {
            const nextAttempts = row.attempts + 1;
            await db.query(
                'UPDATE password_reset_tokens SET attempts = $1, used = $2 WHERE id = $3',
                [nextAttempts, nextAttempts >= MAX_OTP_ATTEMPTS, row.id]
            );
            return res.status(400).json({ success: false, message: 'Invalid or incorrect OTP.' });
        }

        return res.json({
            success: true,
            email: row.email,
            name: row.name,
        });
    } catch (error) {
        console.error(`Verify OTP error (${roleType}):`, error.message);
        return res.status(500).json({ success: false, message: 'Something went wrong.' });
    }
}

/**
 * Consume OTP, update password, revoke all active refresh tokens, and sync Supabase Auth if applicable.
 */
async function handleResetPassword(req, res, roleType) {
    try {
        const { email, token, password } = req.body;
        if (!email || !token || !password) {
            return res.status(400).json({ success: false, message: 'Email, OTP, and new password are required.' });
        }

        if (password.length < 8) {
            return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
        }
        if (!STRONG_PASSWORD_REGEX.test(password)) {
            return res.status(400).json({
                success: false,
                message: 'Password must include uppercase, lowercase, number and special character (@$!%*?&).',
            });
        }

        const normalizedEmail = email.toLowerCase().trim();
        const cfg = getRoleConfig(roleType);
        const otpHash = buildOtpHash(roleType, normalizedEmail, token);

        const activeRes = await db.query(
            `SELECT prt.id, prt.${cfg.fkCol} AS account_id, prt.token, prt.expires_at, prt.attempts
             FROM password_reset_tokens prt
             JOIN ${cfg.table} acc ON acc.id = prt.${cfg.fkCol}
             WHERE LOWER(acc.email) = $1 AND prt.used = false
             ORDER BY prt.created_at DESC
             LIMIT 1`,
            [normalizedEmail]
        );

        if (activeRes.rows.length === 0) {
            return res.status(400).json({ success: false, message: 'Invalid or incorrect OTP.' });
        }

        const row = activeRes.rows[0];

        if (new Date(row.expires_at) < new Date()) {
            await db.query('UPDATE password_reset_tokens SET used = true WHERE id = $1', [row.id]);
            return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new one.' });
        }

        if (row.attempts >= MAX_OTP_ATTEMPTS) {
            await db.query('UPDATE password_reset_tokens SET used = true WHERE id = $1', [row.id]);
            return res.status(429).json({ success: false, message: 'Too many invalid attempts. Please request a new OTP.' });
        }

        if (row.token !== otpHash) {
            const nextAttempts = row.attempts + 1;
            await db.query(
                'UPDATE password_reset_tokens SET attempts = $1, used = $2 WHERE id = $3',
                [nextAttempts, nextAttempts >= MAX_OTP_ATTEMPTS, row.id]
            );
            return res.status(400).json({ success: false, message: 'Invalid or incorrect OTP.' });
        }

        const passwordHash = await hashPassword(password);

        await db.transaction(async (client) => {
            await client.query(
                `UPDATE ${cfg.table} SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
                [passwordHash, row.account_id]
            );
            await client.query(
                'UPDATE password_reset_tokens SET used = true WHERE id = $1',
                [row.id]
            );
            await client.query(
                `UPDATE refresh_tokens SET revoked = true, revoked_at = CURRENT_TIMESTAMP WHERE ${cfg.fkCol} = $1 AND revoked = false`,
                [row.account_id]
            );
        });

        // Sync password change to Supabase Auth for citizen accounts
        if (roleType === 'user' && isSupabaseAdminEnabled()) {
            const uRes = await db.query('SELECT supabase_uid FROM users WHERE id = $1', [row.account_id]);
            const sbUid = uRes.rows[0]?.supabase_uid;
            if (sbUid) {
                await supabaseAdmin.auth.admin.updateUserById(sbUid, { password }).catch((err) => {
                    console.warn('Supabase password sync warning:', err.message);
                });
            }
        }

        return res.json({
            success: true,
            message: 'Password reset successfully. Please login with your new password.',
        });
    } catch (error) {
        console.error(`Reset password error (${roleType}):`, error.message);
        return res.status(500).json({ success: false, message: 'Something went wrong. Please try again.' });
    }
}

module.exports = {
    handleForgotPassword,
    handleVerifyOtp,
    handleResetPassword,
};
