const { createClient } = require('@supabase/supabase-js');
const config = require('./env');
const db = require('./database');

const supabaseUrl = config.supabase.url;
const anonKey = config.supabase.anonKey;
const serviceRoleKey = config.supabase.serviceRoleKey;

// Admin client (server-only, never exposed to browser)
const supabaseAdmin =
  supabaseUrl && serviceRoleKey
    ? createClient(supabaseUrl, serviceRoleKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    : null;

// Public/anon client for signUp/signInWithPassword/refreshSession when needed
const supabasePublic =
  supabaseUrl && anonKey
    ? createClient(supabaseUrl, anonKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    : null;

/**
 * Returns true if Supabase Auth can verify tokens and authenticate users.
 */
function isSupabaseAuthEnabled() {
  return Boolean(supabaseAdmin || supabasePublic);
}

/**
 * Returns true if Admin Service Role operations (createUser/getUserById/etc.) are available.
 */
function isSupabaseAdminEnabled() {
  return Boolean(supabaseAdmin);
}

/**
 * Authoritatively verify a Supabase Auth access JWT via Supabase GoTrue API.
 * Checks cryptographic signature, expiry, revocation, and user ban/deletion status.
 * @param {string} accessToken
 * @returns {Promise<import('@supabase/supabase-js').User | null>}
 */
async function verifySupabaseAccessToken(accessToken) {
  if (!accessToken) return null;
  const client = supabaseAdmin || supabasePublic;
  if (!client) return null;

  try {
    const { data, error } = await client.auth.getUser(accessToken);
    if (error || !data?.user) {
      return null;
    }
    return data.user;
  } catch (err) {
    console.warn('Supabase token verification error:', err.message);
    return null;
  }
}

/**
 * Sync an authenticated Supabase user into public.users while preserving existing UUIDs and reports.
 * @param {import('@supabase/supabase-js').User} sbUser
 * @param {{ name?: string, phone?: string }} [overrides]
 */
async function syncSupabaseUserToDb(sbUser, overrides = {}) {
  if (!sbUser || !sbUser.email) {
    throw new Error('Verified Supabase user with email is required');
  }

  const email = sbUser.email.trim().toLowerCase();
  const provider =
    sbUser.app_metadata?.provider ||
    (Array.isArray(sbUser.identities) && sbUser.identities[0]?.provider) ||
    'email';

  const derivedName =
    overrides.name ||
    sbUser.user_metadata?.full_name ||
    sbUser.user_metadata?.name ||
    email.split('@')[0];

  const derivedPhone = overrides.phone || sbUser.phone || sbUser.user_metadata?.phone || null;
  const isVerified = Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at);

  // 1. Lookup by supabase_uid or case-insensitive email
  const existing = await db.query(
    `SELECT id, name, email, phone, status, email_verified, supabase_uid, auth_provider
     FROM users
     WHERE supabase_uid = $1 OR LOWER(email) = $2
     LIMIT 1`,
    [sbUser.id, email]
  );

  if (existing.rows.length > 0) {
    const user = existing.rows[0];
    if (user.status !== 'active') {
      const err = new Error('Account is suspended or deactivated');
      err.status = 403;
      throw err;
    }

    // Link supabase_uid and update verification/login metadata if needed
    const updated = await db.query(
      `UPDATE users
       SET supabase_uid = COALESCE(supabase_uid, $1),
           email_verified = CASE WHEN $2 THEN true ELSE email_verified END,
           auth_provider = COALESCE(auth_provider, $3),
           last_login = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4
       RETURNING id, name, email, phone, status, email_verified, supabase_uid, auth_provider`,
      [sbUser.id, isVerified, provider, user.id]
    );
    return updated.rows[0];
  }

  // 2. Insert new citizen record using sbUser.id as UUID primary key
  const inserted = await db.query(
    `INSERT INTO users (id, supabase_uid, name, email, phone, password_hash, email_verified, status, auth_provider, last_login)
     VALUES ($1, $1, $2, $3, $4, $5, $6, 'active', $7, CURRENT_TIMESTAMP)
     RETURNING id, name, email, phone, status, email_verified, supabase_uid, auth_provider`,
    [sbUser.id, derivedName, email, derivedPhone, 'SUPABASE_AUTH_MANAGED', isVerified, provider]
  );

  return inserted.rows[0];
}

module.exports = {
  supabaseAdmin,
  supabasePublic,
  isSupabaseAuthEnabled,
  isSupabaseAdminEnabled,
  verifySupabaseAccessToken,
  syncSupabaseUserToDb,
};
