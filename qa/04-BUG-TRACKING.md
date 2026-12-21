# Defect Management & Bug Tracking Log — MargRakshak

**Document ID:** `MR-BUG-2026-001`  
**Total Tracked Defects:** `13` (`11 Closed / Verified`, `2 Open / Deferred`)  
**CSV Export (Jira / Bugzilla Ready):** [04-BUG-TRACKER.csv](./04-BUG-TRACKER.csv)

---

## 1. Defect Life Cycle & Triage Policy

```
New ──▶ Assigned ──▶ Open / In Progress ──▶ Fixed ──▶ Pending Retest ──▶ Verified / Closed
                                               │                             ▲
                                               └──── Reopened (if failed) ───┘
```

### Severity vs. Priority Matrix
| Classification | Definition | Target SLA |
| :--- | :--- | :--- |
| **Critical / P1** | System crash, auth failure, data breach, or deployment blocker | Fix & verify immediately (same day) |
| **High / P1** | Major functional or mobile UX defect blocking normal user journeys | Fix within current sprint |
| **Medium / P2** | Incorrect error mapping, non-critical UI defect, or build edge case | Fix prior to release candidate |
| **Low / P3** | Type annotation mismatch suppressed by build config, cosmetic improvement | Backlog / next cleanup sprint |

---

## 2. Master Bug Tracker (`BUG-001` – `BUG-013`)

### `BUG-001` — Render Deployment Crash (`Cannot find module '/opt/render/project/src/server.js'`)
* **Severity:** Critical | **Priority:** P1 | **Status:** **Closed (Verified)** | **Commit:** `86d6eb0`
* **Environment:** Render.com Linux container (`Node.js v24.22.1`)
* **Steps to Reproduce:** Deploy monorepo root on Render with `node server.js`.
* **Expected Result:** Backend API boots and responds on `/health`.
* **Actual Result:** Render threw `MODULE_NOT_FOUND` because backend code resides in `backend/server.js`.
* **Root Cause & Fix:** Added root [server.js](../server.js) entrypoint (`process.chdir('backend')`) and root `build`/`start` scripts in `package.json`. Verified live HTTP `200`.

---

### `BUG-002` — All Citizen & Admin Logins Fail on Render (IPv6-Only Supabase Host)
* **Severity:** Critical | **Priority:** P1 | **Status:** **Closed (Verified)** | **Environment:** Render + Supabase
* **Steps to Reproduce:** Attempt `POST /api/admin/auth/login` or `/api/auth/login` on Render when `DATABASE_URL` points to `db.<ref>.supabase.co:5432`.
* **Expected Result:** DB pool connects and authenticates user (`200`).
* **Actual Result:** Login fails with `ENETUNREACH` / database connection timeout.
* **Root Cause & Fix:** Direct Supabase DB host resolved IPv6-only while Render requires IPv4. Updated `DATABASE_URL` to IPv4 Supabase Pooler (`aws-1-ap-south-1.pooler.supabase.com:6543`). Verified live login `200`.

---

### `BUG-003` — Arbitrary CORS Origin Reflection with Credentials Allowed
* **Severity:** High | **Priority:** P1 | **Status:** **Closed (Verified)** | **Commit:** `288653a`
* **Testing Type Found By:** Security Audit (`test_live_auth.js`)
* **Steps to Reproduce:** Send `GET /api/reports/public/map` with header `Origin: https://evil-attacker.com`.
* **Expected Result:** Disallowed origin rejected (`403`) with no `Access-Control-Allow-Origin` header.
* **Actual Result:** Server returned `Access-Control-Allow-Origin: https://evil-attacker.com` and `Access-Control-Allow-Credentials: true`.
* **Root Cause & Fix:** Fallback line in [backend/server.js](../backend/server.js) returned `callback(null, true)` unconditionally. Replaced with strict `isAllowedOrigin()` allowlist returning `403`. Verified `TC-SEC-001`.

---

### `BUG-004` — Password Reset OTP Leaked in HTTP Response & Stored Plaintext
* **Severity:** High | **Priority:** P1 | **Status:** **Closed (Verified)** | **Commit:** `288653a`
* **Testing Type Found By:** Security Code Audit
* **Steps to Reproduce:** Inspect response JSON of `POST /api/auth/forgot-password` and `POST /api/admin/auth/forgot-password`.
* **Expected Result:** Generic `200` confirmation message without disclosing OTP; salted hash in DB; lockout after brute-force attempts.
* **Actual Result:** Response body returned `resetToken: otp` directly to any caller.
* **Root Cause & Fix:** Refactored both endpoints into [backend/utils/passwordResetHelper.js](../backend/utils/passwordResetHelper.js): removed `resetToken` from response, stored salted SHA-256 hashes, and enforced 5-attempt lockout (`TC-PWD-001`, `TC-PWD-002`).

---

### `BUG-005` — WebSocket Client Reads Wrong `localStorage` Key (`token` vs `accessToken`)
* **Severity:** Medium | **Priority:** P2 | **Status:** **Closed (Verified)** | **Commit:** `288653a`
* **Steps to Reproduce:** Log in to Citizen Portal and inspect WebSocket `/ws` `AUTH` frame in [frontend-user/src/lib/websocket.ts](../frontend-user/src/lib/websocket.ts).
* **Expected Result:** WebSocket client sends active citizen token and receives `AUTH_SUCCESS`.
* **Actual Result:** `localStorage.getItem('token')` returned `null` because auth store stored `accessToken`.
* **Root Cause & Fix:** Updated WebSocket hook to use `useAuthStore.accessToken` / `getClientAccessToken()` plus `HttpOnly` cookie handshake auto-authentication (`TC-NTF-001`).

---

### `BUG-006` — Mobile Header Overlap & Wrapped Sign-In Button on 360px Viewports
* **Severity:** High | **Priority:** P1 | **Status:** **Closed (Verified)** | **Commits:** `c94a8d6`, `d0d9f8b`
* **Testing Type Found By:** Mobile Usability Testing (Android viewport screenshots)
* **Steps to Reproduce:** Open `/dashboard` and `/` on a mobile device (`360px–400px` width).
* **Expected Result:** Brand name, controls, and Sign In button align on one line with zero overlap.
* **Actual Result:** Settings gear overlapped `"MargRakshak"` text on Dashboard; `"Sign In"` wrapped onto two lines and cramped navbar on landing page.
* **Root Cause & Fix:** Added `min-w-0` / `flex-shrink-0` header constraints, wrapped `.btn`/`.card` inside `@layer components` in `globals.css`, and placed single-line `whitespace-nowrap` Sign In button cleanly between logo and `ThemeToggle` (`TC-UI-001`, `TC-UI-002`).

---

### `BUG-007` — PWA Install Prompt Displayed Legacy `"RoadSafe"` Branding
* **Severity:** Medium | **Priority:** P2 | **Status:** **Closed (Verified)** | **Commit:** `c94a8d6`
* **Steps to Reproduce:** Open Citizen Portal in Chrome/Android and trigger "Install app" prompt.
* **Expected Result:** Device installation dialog displays `"MargRakshak"` strictly.
* **Actual Result:** Prompt showed `"RoadSafe - Road Hazard Reporter"`.
* **Root Cause & Fix:** Updated [frontend-user/public/manifest.json](../frontend-user/public/manifest.json), created [frontend-admin/public/manifest.json](../frontend-admin/public/manifest.json), and set `applicationName` in Next.js metadata (`TC-UI-006`).

---

### `BUG-008` — Duplicate Phone Number Mistakenly Shown as `"An account with this email already exists"`
* **Severity:** Medium | **Priority:** P2 | **Status:** **Closed (Verified)** | **Commits:** `3cf6c36`, `2937e88`
* **Testing Type Found By:** Functional / Negative Testing
* **Steps to Reproduce:** Register with a new email (`zekkyop@gmail.com`) and an already-registered phone (`8530259467`).
* **Expected Result:** Registration succeeds when mobile number is shared with a unique email (updated requirement), and duplicate-email errors map strictly to the Email field.
* **Actual Result:** Catch block in [register/page.tsx](../frontend-user/src/app/register/page.tsx) matched `"already exists"` generically and printed an email-exists error under Email.
* **Root Cause & Fix:** Added structured `field` property on backend `400` responses, mapped errors by exact field in UI, and later removed unique phone restriction per updated requirement (`TC-AUTH-002`, `TC-AUTH-003`).

---

### `BUG-009` — Vercel Production Fallback Hit `localhost:5000` & Chrome Flagged Preview Wording
* **Severity:** Critical | **Priority:** P1 | **Status:** **Closed (Verified)** | **Commit:** `08304b4`
* **Testing Type Found By:** Production Bundle & Header Audit
* **Steps to Reproduce:** Inspect compiled JS chunks on `margrakshak-citizen.vercel.app` and open preview registration URL in Chrome.
* **Expected Result:** Production bundle targets `https://margrakshak-backend.onrender.com/api`, includes CSP/HSTS headers, and triggers zero Safe Browsing phishing heuristics.
* **Actual Result:** Unset Vercel env var fell back to `http://localhost:5000/api`; preview URL showed `"Dangerous"` banner with Aadhaar/Ministry phrasing on a `.vercel.app` domain.
* **Root Cause & Fix:** Configured `process.env.VERCEL` fallback to Render URL in `next.config.js`, enforced CSP + HSTS + XFO + nosniff headers, and replaced government-impersonation phrasing with authentic MargRakshak civic wording (`TC-SEC-007`).

---

### `BUG-010` — Next.js `output: 'standalone'` Fails with `EPERM` Symlink Error on Windows
* **Severity:** Medium | **Priority:** P2 | **Status:** **Closed (Verified)**
* **Steps to Reproduce:** Run `npm --prefix frontend-user run build` on Windows without Developer Mode/admin privileges.
* **Expected Result:** Build completes cleanly on both Windows local machines and Linux Docker builds.
* **Actual Result:** Standalone copy step failed with `EPERM: operation not permitted, symlink`.
* **Root Cause & Fix:** Gated `output: 'standalone'` on `process.env.STANDALONE === 'true'` (enabled inside `Dockerfile`s only).

---

### `BUG-011` — TypeScript Type Error (`TS2322`) on Recharts `Tooltip` Formatter
* **Severity:** Low | **Priority:** P3 | **Status:** **Open (Backlog)**
* **Location:** [frontend-user/src/app/dashboard/page.tsx#L196](../frontend-user/src/app/dashboard/page.tsx#L196)
* **Steps to Reproduce:** Run `./frontend-user/node_modules/.bin/tsc -p frontend-user/tsconfig.json --noEmit`.
* **Expected Result:** Zero TypeScript compiler errors.
* **Actual Result:** `Type '(value: number) => [number, string]' is not assignable to type 'Formatter<ValueType, NameType>'` (`ValueType | undefined`).
* **Impact / Workaround:** Does not block production (`next build` succeeds because `typescript.ignoreBuildErrors: true`), scheduled for next UI cleanup sprint.

---

### `BUG-012` — Live 6-Digit Password Reset Email Delivery Unconfigured in Staging
* **Severity:** Medium | **Priority:** P2 | **Status:** **Open (Deferred Config)**
* **Location:** `EMAIL_USER` / `EMAIL_PASSWORD` in Render environment
* **Steps to Reproduce:** Trigger `POST /api/auth/forgot-password` when SMTP credentials are not configured.
* **Expected Result:** User receives 6-digit OTP email in inbox.
* **Actual Result:** Nodemailer logs `"Email service not configured. Skipping email"` (graceful no-op; Supabase recovery email fallback triggers for citizens if configured).
* **Resolution Path:** Add Gmail App Password credentials to Render Environment variables to activate SMTP OTP delivery.

---

### `BUG-013` — DB Connection Pool Saturation (`500 Timeout`) Under 25 Concurrent Requests
* **Severity:** High | **Priority:** P1 | **Status:** **Closed (Verified)**
* **Testing Type Found By:** Non-Functional Performance & Concurrency Load Test (`PRF-01` in `run-qa-suite.js`)
* **Steps to Reproduce:** Fire 25 parallel `GET /api/reports/public/map` requests with `pg.Pool({ max: 20, connectionTimeoutMillis: 5000 })`.
* **Expected Result:** All 25 concurrent requests succeed (`200`, `0%` `5xx`).
* **Actual Result:** Several concurrent requests returned HTTP `500` (`Error: Connection terminated due to connection timeout`) during simultaneous cold TLS handshakes to Supabase pooler.
* **Root Cause & Fix:** Tuned pool settings in [backend/config/env.js](../backend/config/env.js) (`max: parseInt(process.env.DB_POOL_MAX || '8')`, `connectionTimeoutMillis: 15000`) so `pg-pool` reuses warm connections cleanly. Retest `PRF-01` passed **25/25** (`0` `5xx`, `p50=72.01ms`).
