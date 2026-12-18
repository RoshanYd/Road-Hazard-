/**
 * Migration: Upgrade authentication & security schema
 * - Adds supabase_uid, auth_provider, last_login to public.users
 * - Allows nullable password_hash for OAuth / Supabase-managed users
 * - Adds session metadata (token_family, ip_address, user_agent, last_used_at) to refresh_tokens
 * - Updates password_reset_tokens to support admin_id, nullable user_id, and OTP attempt lockout
 */
const db = require('../config/database');

async function migrate() {
    console.log('Running migration: upgrade_auth_security...');

    await db.query(`
        -- 1. Users table enhancements for Supabase Auth & OAuth
        ALTER TABLE users ADD COLUMN IF NOT EXISTS supabase_uid UUID UNIQUE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider VARCHAR(50) DEFAULT 'email';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login TIMESTAMPTZ;
        ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_users_supabase_uid ON users(supabase_uid);
        CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email));

        -- 2. Refresh tokens enhancements for rotation & auditability
        ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS token_family UUID;
        ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS ip_address INET;
        ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS user_agent TEXT;
        ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;
        CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(token_family);

        -- 3. Password reset tokens enhancements (support admins & attempt limits)
        ALTER TABLE password_reset_tokens ALTER COLUMN user_id DROP NOT NULL;
        ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS admin_id UUID REFERENCES admins(id) ON DELETE CASCADE;
        ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
        CREATE INDEX IF NOT EXISTS idx_prt_admin_id ON password_reset_tokens(admin_id);
    `);

    console.log('✓ Auth & security schema upgrade complete');
    process.exit(0);
}

migrate().catch((err) => {
    console.error('Auth security migration failed:', err);
    process.exit(1);
});
