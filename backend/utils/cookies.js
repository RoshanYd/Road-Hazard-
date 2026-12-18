const crypto = require('crypto');
const config = require('../config/env');

const COOKIE_NAMES = {
  user: {
    access: 'mr_user_access',
    refresh: 'mr_user_refresh',
  },
  admin: {
    access: 'mr_admin_access',
    refresh: 'mr_admin_refresh',
  },
  csrf: 'mr_csrf_token',
};

function isSecureContext(req) {
  if (config.NODE_ENV === 'production') return true;
  if (req?.secure) return true;
  const proto = req?.headers?.['x-forwarded-proto'];
  return typeof proto === 'string' && proto.split(',')[0].trim() === 'https';
}

function getCookieOptions(req, { httpOnly = true, maxAgeMs }) {
  const secure = isSecureContext(req);
  return {
    httpOnly,
    secure,
    // Cross-site Vercel (*.vercel.app) -> Render (*.onrender.com) requires SameSite=None + Secure in prod;
    // in local HTTP development SameSite=Lax works without HTTPS.
    sameSite: secure ? 'none' : 'lax',
    path: '/',
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}

/**
 * SHA-256 hash for refresh tokens and reset OTPs before DB storage.
 */
function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function generateCsrfToken() {
  return crypto.randomBytes(24).toString('hex');
}

/**
 * Issue HttpOnly session cookies + readable double-submit CSRF cookie.
 */
function setSessionCookies(res, req, roleType, { accessToken, refreshToken }) {
  const names = COOKIE_NAMES[roleType];
  if (!names) throw new Error(`Unknown roleType for cookies: ${roleType}`);

  const accessMaxAge = 60 * 60 * 1000; // 1 hour cookie lifetime (JWT expiry itself enforces 15m/1h)
  const refreshMaxAge = 7 * 24 * 60 * 60 * 1000; // 7 days

  if (accessToken) {
    res.cookie(names.access, accessToken, getCookieOptions(req, { httpOnly: true, maxAgeMs: accessMaxAge }));
  }
  if (refreshToken) {
    res.cookie(names.refresh, refreshToken, getCookieOptions(req, { httpOnly: true, maxAgeMs: refreshMaxAge }));
  }

  // Rotate CSRF token on session issuance
  const csrfToken = generateCsrfToken();
  res.cookie(COOKIE_NAMES.csrf, csrfToken, getCookieOptions(req, { httpOnly: false, maxAgeMs: refreshMaxAge }));
  return csrfToken;
}

function clearSessionCookies(res, req, roleType) {
  const names = COOKIE_NAMES[roleType];
  if (!names) return;
  const opts = getCookieOptions(req, { httpOnly: true });
  delete opts.maxAge;
  res.clearCookie(names.access, opts);
  res.clearCookie(names.refresh, opts);
}

/**
 * Double-submit CSRF + custom header check for cookie-authenticated mutations.
 * Requests authenticating via `Authorization: Bearer <token>` are inherently CSRF-immune.
 */
function verifyCsrfIfCookieAuth(req, res, next) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }

  // Public unauthenticated endpoints (login/register/chatbot/forgot-password) or Bearer auth don't need session CSRF
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return next();
  }

  const hasSessionCookie = Boolean(
    req.cookies?.[COOKIE_NAMES.user.access] ||
    req.cookies?.[COOKIE_NAMES.user.refresh] ||
    req.cookies?.[COOKIE_NAMES.admin.access] ||
    req.cookies?.[COOKIE_NAMES.admin.refresh]
  );

  if (!hasSessionCookie) {
    return next();
  }

  const csrfCookie = req.cookies?.[COOKIE_NAMES.csrf];
  const csrfHeader = req.headers['x-csrf-token'];
  const requestedWith = req.headers['x-requested-with'];

  // Accept valid double-submit CSRF token OR XMLHttpRequest custom header (triggers CORS preflight)
  if ((csrfCookie && csrfHeader && csrfCookie === csrfHeader) || requestedWith === 'XMLHttpRequest') {
    return next();
  }

  return res.status(403).json({
    success: false,
    message: 'CSRF validation failed',
    code: 'CSRF_INVALID',
  });
}

module.exports = {
  COOKIE_NAMES,
  hashToken,
  generateCsrfToken,
  setSessionCookies,
  clearSessionCookies,
  verifyCsrfIfCookieAuth,
};
