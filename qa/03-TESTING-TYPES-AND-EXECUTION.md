# Testing Types & Execution Report — MargRakshak v2.0.0

**Document ID:** `MR-TER-2026-001`  
**Execution Date:** `2026-12-21`  
**Executed Automated Suites:**
1. **End-to-End Multi-Type QA Suite:** `node qa/scripts/run-qa-suite.js` (**29 / 29 Checks Passed, 0 Failed**)
2. **Jest + Supertest API Regression Suite:** `npm --prefix backend test -- --forceExit` (**1/1 Suite, 4/4 Tests Passed, 4.12 s**)
3. **Production Build & TypeScript Static Analysis:** `next build` (Citizen 12/12 routes, Admin 9/9 routes) & `tsc --noEmit`

---

## 1. Testing Pyramid & Types Applied

| # | Testing Type | Purpose & Technique | Execution Evidence | Outcome |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **Smoke Testing** | Verify critical build stability (`/health`, DB connection, seed issue types) before full execution | `SMK-01`, `SMK-02` in `run-qa-suite.js`; Jest health test; live Render `GET /` `200` | **Pass** |
| **2** | **Sanity Testing** | Targeted re-verification after focused changes (shared mobile number registration, duplicate email vs phone field error, navbar button alignment) | `SAN-01` verified 2 distinct emails sharing `9876511111` both return HTTP `201` | **Pass** |
| **3** | **Functional Testing** | Verify business requirements (Registration, Login, Report CRUD, Filtering, Notifications, Admin delete) including positive & negative flows | `FNC-01`..`FNC-04`, `TC-AUTH-*`, `TC-RPT-*`, `TC-ADM-*` | **Pass** |
| **4** | **Boundary Value Analysis (BVA) & EP** | Test edge boundaries (`password` 7 vs 8 chars, `phone` 9 vs 10 digits, `lat` `91.5` vs `[-90,90]`, `description` 9 vs 10 chars) | `BVA-01`..`BVA-04` all returned `400` validation rejections | **Pass** |
| **5** | **Integration & API Contract Testing** | Verify REST JSON schemas (Joi), PostgreSQL transactions (`reports` + `status_history`), Supabase GoTrue sync, `admin_audit_logs`, & WebSocket `/ws` | `INT-01`..`INT-04` + live Supabase `auth.users`/`public.users` sync test | **Pass** |
| **6** | **End-to-End (E2E) Workflow Testing** | Full multi-role journey: Citizen submits hazard -> Admin updates status + responds -> Audit log written -> Citizen sees history & notifications -> Super Admin deletes artifact | `E2E-01`, `E2E-02`, `E2E-03` + Jest multi-step E2E test | **Pass** |
| **7** | **Regression Testing** | Automated Jest + Supertest + Node checks run after changes to confirm no regressions in auth, cookie security, or existing endpoints | `npm --prefix backend test` (`4/4`), `REG-01`, `next build` on both portals | **Pass** |
| **8** | **Usability & Responsive UI Testing** | Mobile (`360px`), Tablet (`768px`), Desktop (`1440px`) layout guards, single-line Sign In placement, zero horizontal overflow, PWA install branding (`MargRakshak`) | `USB-01` (`manifest.json`), CSS `@layer components`, `overflow-x: hidden`, `whitespace-nowrap` | **Pass** |
| **9** | **Accessibility Testing (WCAG Basics)** | Semantic form `<label>` associations, icon control `aria-label`s (`Toggle navigation menu`, `Notifications`, `Saarthi AI Assistant`), Light/Dark contrast | `A11Y-01` verified across `frontend-user` components | **Pass** |
| **10** | **Non-Functional: Security Testing** | OWASP Top 10 checks: CORS allowlist (`403` evil origin), CSRF double-submit (`403`), `HttpOnly; Secure; SameSite=None` cookies, SHA-256 refresh hashes, replay `TOKEN_REUSE_DETECTED`, RBAC isolation (`401`), IDOR (`403`), SQLi payload, non-image `.txt` upload block, CSP/HSTS/XFO | `SEC-01`..`SEC-05`, `SEC-UP-01`, plus live Render & Vercel header audit | **Pass** |
| **11** | **Non-Functional: Performance & Load Testing** | Concurrency burst testing (`25` parallel DB queries, `50` parallel `/health` requests) measuring `p50`, `p95`, `max`, throughput, and `5xx` error rate | `PRF-01`, `PRF-02` (caught & resolved `BUG-013` DB pool saturation before final pass!) | **Pass** |
| **12** | **Compatibility (Cross-Browser Auth)** | Dual-mode session architecture supporting Chrome/Edge/Firefox (`HttpOnly` cookies) and Safari ITP / Brave Shields (`sessionStorage` + Bearer + single-flight refresh) | Live probe verified both `authMode="cookie"` and `authMode="bearer"` paths on `/api/auth/me` | **Pass** |

---

## 2. Detailed Automated Execution Output (`qa/scripts/run-qa-suite.js`)

**Summary:** `29 / 29` automated checks **PASSED** (`0 Failed`) in latest run after fixing `BUG-013` (`DB_POOL_MAX=8`, `connectionTimeoutMillis=15000`).

| Check ID | Category | Description | Observed Result |
| :--- | :--- | :--- | :--- |
| `SMK-01` | Smoke | API `/health` returns 200 & service status | **PASS** |
| `SMK-02` | Smoke | Supabase PostgreSQL connection & 6 seed `issue_types` | **PASS** (`issue_types=6`) |
| `FNC-01` | Functional | Citizen registration succeeds with valid details | **PASS** (`201`) |
| `SAN-01` | Sanity | Different unique email allowed to reuse same mobile number | **PASS** (`201`) |
| `FNC-02` | Functional | Duplicate email rejected with `field=email` | **PASS** (`400`) |
| `FNC-03` | Functional | Citizen login returns user profile, tokens & `HttpOnly` cookies | **PASS** (`200`) |
| `BVA-01` | BVA | Password 7 chars (below min 8) rejected by Joi schema | **PASS** (`400`) |
| `BVA-02` | BVA | Phone 9 digits (below exact 10) rejected by Joi schema | **PASS** (`400`) |
| `BVA-03` | BVA | Latitude `91.5` (`> 90` boundary) rejected | **PASS** (`400`) |
| `BVA-04` | BVA | Description 9 chars (`< 10` min) rejected | **PASS** (`400`) |
| `SEC-UP-01` | Security | Non-image MIME upload (`.txt`) blocked by Multer filter | **PASS** (`400`) |
| `E2E-01` | E2E | Citizen submits hazard report & receives confirmation notification | **PASS** (`201`) |
| `INT-01` | Integration | Citizen `GET /api/reports/my` returns submitted report | **PASS** (`200`) |
| `INT-02` | Integration | Public heatmap lists hazard without leaking citizen PII | **PASS** (`200`, no PII) |
| `E2E-02` | E2E | Admin updates report status (`status_history`) & sends official response | **PASS** (`200`) |
| `E2E-03` | E2E | Citizen observes status history & unread notifications | **PASS** (`unread >= 2`) |
| `INT-03` | Integration | Admin action recorded in `admin_audit_logs` | **PASS** (`200`) |
| `SEC-01` | Security | Strict CORS allowlist (`403` evil origin) & Helmet headers (`XFO=DENY`, `nosniff`) | **PASS** |
| `SEC-02` | Security | Double-submit CSRF blocks cookie POST without header (`403`) | **PASS** |
| `SEC-03` | Security | User vs Admin JWT isolation enforced (`401` cross-portal) | **PASS** |
| `SEC-04` | Security | IDOR protection blocks Citizen B from Citizen A's report (`403`) | **PASS** |
| `REG-01` | Regression | Refresh token rotation & replay family revocation (`TOKEN_REUSE_DETECTED`) | **PASS** |
| `SEC-05` | Security | Parameterized queries neutralize SQLi payload in login (`401`) | **PASS** |
| `INT-04` | Integration | WebSocket `/ws` authenticates citizen JWT (`AUTH_SUCCESS`) | **PASS** |
| `USB-01` | Usability | PWA manifest enforces strict `"MargRakshak"` install name | **PASS** |
| `A11Y-01` | Accessibility | Responsive CSS guards, ARIA labels & single-line mobile Sign In | **PASS** |
| `PRF-01` | Performance | 25 concurrent DB-backed `GET /api/reports/public/map` requests | **PASS** (`p50=72.01ms`, `p95=1607.41ms`, `max=2650.99ms`, `9.4 req/s`, `5xx=0`) |
| `PRF-02` | Performance | 50 concurrent `GET /health` requests | **PASS** (`p50=33.17ms`, `p95=34.08ms`, `max=34.2ms`, `1294.7 req/s`, `5xx=0`) |
| `FNC-04` | Functional | Super Admin `DELETE /api/admin/reports/:id` removes report cleanly | **PASS** (`200`) |

---

## 3. Case Study: Load Testing Finding (`BUG-013`)
* **Before Fix:** Firing 25 parallel requests to `/api/reports/public/map` with `pg.Pool({ max: 20, connectionTimeoutMillis: 5000 })` caused connection storm timeouts (`500 Connection terminated due to connection timeout`) against Supabase's remote transaction pooler.
* **Root Cause:** `20` simultaneous cold TLS handshakes saturated Supabase Pooler's connection setup window within 5 seconds.
* **Fix Applied ([backend/config/env.js](../backend/config/env.js)):** Tuned `DB_POOL_MAX` default to `8` and increased `connectionTimeoutMillis` to `15000ms` so `pg-pool` reuses warm pooled connections cleanly and queues bursts safely.
* **Retest Result (`PRF-01`):** `25/25` concurrent DB-backed requests returned HTTP `200` with **`0` 5xx errors**, `p50=72.01ms`.

---

## 4. Test Case Summary Metrics
* **Total Documented Test Cases (`02-TEST-CASES.md`):** `47`
* **Passed:** `45` (`95.7%`)
* **Failed (Known Low-Severity Static Analysis):** `1` (`TC-UI-005` / `BUG-011` — pre-existing Recharts `Tooltip` type mismatch in `frontend-user/src/app/dashboard/page.tsx:196`)
* **Blocked (Optional Environment Config):** `1` (`TC-PWD-003` / `BUG-012` — optional SMTP `EMAIL_USER`/`EMAIL_PASSWORD` not set in staging; Supabase recovery link fallback is active)
* **Critical / High Open Bugs:** `0`
