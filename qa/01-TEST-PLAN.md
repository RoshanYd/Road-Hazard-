# Master Test Plan — MargRakshak (मार्ग रक्षक) Road Hazard Reporting Platform

**Document ID:** `MR-TP-2026-001`  
**Version:** `2.0`  
**Application Under Test (AUT):** MargRakshak Full-Stack Platform (Citizen Portal, Admin Command Portal, Express API, WebSocket Server, Supabase PostgreSQL & GoTrue Auth)  
**Author / QA Lead:** Associate QA Portfolio  
**Target Environments:**
- **Production API (Render):** `https://margrakshak-backend.onrender.com`
- **Production Citizen Portal (Vercel):** `https://margrakshak-citizen.vercel.app`
- **Production Admin Portal (Vercel):** `https://margrakshak-admin.vercel.app`
- **Local Staging:** Backend `http://localhost:5000`, Citizen `http://localhost:3000`, Admin `http://localhost:3001`

---

## 1. Introduction & Objectives

### 1.1 Purpose
This Master Test Plan defines the end-to-end Software Testing Life Cycle (STLC) strategy, test scope, resource matrix, environment requirements, risk mitigations, entry/exit gates, and traceability standards for **MargRakshak** — a civic road hazard reporting and municipal triage platform built to scale using Docker and Kubernetes Horizontal Pod Autoscaling (HPA).

### 1.2 Quality Objectives
1. Verify **100% functional correctness** across Citizen registration (including shared mobile number support with unique emails), login, Google OAuth (PKCE/GSI), hazard submission, heatmap visualization, real-time notifications, and Admin triage/resolution workflows.
2. Validate **end-to-end security** aligned with OWASP Top 10 (CORS allowlists, CSRF protection, `HttpOnly; Secure; SameSite=None` cookies, SHA-256 refresh token rotation & reuse detection, RBAC permission isolation, CSP/HSTS headers, rate limiting, and SQL injection/XSS resilience).
3. Ensure **cross-browser authentication** compatibility (Chrome, Edge, Firefox, Safari/iOS ITP, Brave Shields, private/incognito sessions) and **responsive usability** across Mobile (`360px`), Tablet (`768px`), and Desktop (`1440px`).
4. Establish measurable **non-functional benchmarks** for latency, concurrency throughput, error rate (`0%` unexpected `5xx`), and PWA installability under strict **MargRakshak** branding.

---

## 2. Scope of Testing

### 2.1 In-Scope Modules
| Module | Components & Endpoints Covered |
| :--- | :--- |
| **Citizen Authentication** | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/google`, `POST /api/auth/supabase-session`, `GET /api/auth/me`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `POST /api/auth/logout-all`, `/auth/callback` PKCE |
| **Password Recovery** | `POST /api/auth/forgot-password`, `/verify-reset-token`, `/reset-password` and Admin equivalents (`/api/admin/auth/*`) |
| **Citizen Hazard Reports** | `POST /api/reports` (multipart upload up to 5 images), `GET /api/reports/my`, `GET /api/reports/:id`, `GET /api/reports/public/map` |
| **AI & Real-Time Services** | `POST /api/ai/classify` (Gemini Vision), `POST /api/chatbot/message` (Saarthi/Groq), `POST /api/sensor/event`, `/ws` WebSocket notifications, `GET/PUT /api/notifications` |
| **Admin Portal & RBAC** | `POST /api/admin/auth/login`, `GET /api/admin/reports`, `PUT /api/admin/reports/:id/status`, `PUT /api/admin/reports/:id/assign`, `POST /api/admin/reports/:id/respond`, `DELETE /api/admin/reports/:id`, `GET /api/admin/dashboard/stats`, `GET /api/admin/audit` |
| **UI / PWA / Infrastructure** | Next.js 14 Citizen & Admin responsive layouts, Light/Dark Theme toggle, `manifest.json` PWA installation, Docker/K8s manifests, Security response headers |

### 2.2 Out-of-Scope / External Dependencies
- Third-party upstream SLA internals of Google Cloud OAuth, Gemini Vision AI, Groq LLM inference, and Render/Vercel platform hardware.
- SMS/Email carrier delivery when SMTP (`EMAIL_USER`/`EMAIL_PASSWORD`) or Twilio credentials are intentionally left unconfigured in staging/dev (verified via fallback handling and documented in Bug Tracker).
- Native iOS/Android App Store binaries (covered via PWA standalone installation).

---

## 3. Test Strategy & Testing Types Applied

MargRakshak follows a structured **Testing Pyramid** combined with functional and non-functional validation:

1. **Smoke Testing:** Rapid build-verification tests (`/health`, DB connectivity, critical routes HTTP `200`, frontend Next.js production builds) before deep testing.
2. **Sanity Testing:** Targeted re-verification after hotfixes (e.g., shared mobile number registration, `Register` duplicate-field mapping, Navbar alignment).
3. **Functional Testing:** End-to-end verification of all user stories against acceptance criteria (positive & negative flows).
4. **Boundary Value Analysis (BVA) & Equivalence Partitioning (EP):** Edge inputs for passwords (`7` vs `8` chars), phones (`9`/`10`/`11` digits), GPS coordinates (`-90..90`, `-180..180`), description length (`9` vs `10` chars), pincode (`6` digits), file MIME types, and file size limits (`5 MB`).
5. **Integration & API Contract Testing:** REST schema validation (Joi), PostgreSQL transactions (`reports` + `status_history` + `notifications`), Supabase GoTrue sync, and WebSocket JWT handshake.
6. **End-to-End (E2E) Workflow Testing:** Multi-actor flows (Citizen submits hazard -> Admin reviews, updates status, responds -> Audit log recorded -> Citizen sees status history & notification -> Super Admin deletes test artifact).
7. **Regression Testing:** Automated Jest + Supertest & Node QA suite executed after every code commit to ensure new features never break auth isolation, cookies, or existing endpoints.
8. **Usability & Responsive UI Testing:** Viewport layout checks (`360px` mobile, `768px` tablet, `1440px` desktop), PWA `manifest.json` branding (`MargRakshak` strictly), touch targets, and error clarity.
9. **Accessibility Testing (WCAG 2.1 Basics):** Semantic landmarks, `aria-label` attributes on icon controls, form input labels, and keyboard navigation support.
10. **Non-Functional — Security Testing:** OWASP checks (CORS origin enforcement, CSRF validation, `HttpOnly`/`Secure`/`SameSite=None` flags, SHA-256 token hashing, replay family revocation, RBAC privilege boundary, SQLi/XSS payload sanitization, rate-limit headers, CSP/HSTS/XFO).
11. **Non-Functional — Performance & Concurrency Load Testing:** Concurrent request bursts (`10`, `25`, `50` parallel users) tracking `p50`, `p95`, `max` response times and error rates.
12. **Compatibility Testing:** Cross-browser dual-mode session probe (`HttpOnly` cookie transport on Chrome/Edge/Firefox + `sessionStorage` Bearer fallback on Safari ITP / Brave / strict privacy modes).

---

## 4. Entry, Exit & Suspension Criteria

### 4.1 Entry Criteria
- Feature code is committed cleanly with no hardcoded credentials.
- Backend database pool connects to Supabase PostgreSQL and schema migrations (`upgrade_auth_security.js`) are applied.
- Both `frontend-user` and `frontend-admin` compile cleanly (`next build` exit code `0`).

### 4.2 Exit Criteria
- **100%** of Critical/High priority test cases (`P1`) executed with **0 open Blocker/Critical defects**.
- All automated Regression, Security, Functional, and API Integration checks pass with `0%` unexpected `5xx` errors.
- Known non-blocking/config items are logged transparently in `04-BUG-TRACKING.md` with clear severity, priority, and workarounds.
- Test database is restored to a clean baseline (no stray synthetic test users/reports left behind).

### 4.3 Suspension & Resumption Criteria
- **Suspend** testing if database pool connectivity fails, a P0 crash prevents server boot, or rate limiting blocks the QA runner mid-suite without isolation.
- **Resume** after root-cause fix is deployed, smoke test passes, and defect status moves to `Fixed -> Ready for Retest`.

---

## 5. Test Environments & Tooling Matrix

| Layer | Tools & Configurations |
| :--- | :--- |
| **API & Regression Automation** | Jest `29.7.0`, Supertest `6.3.3`, Node.js `v22.14.0` custom QA runner (`qa/scripts/run-qa-suite.js`) |
| **Database Verification** | PostgreSQL (`pg` driver) via Supabase Session/Transaction Pooler (`SSL`) |
| **WebSocket Verification** | `ws` client testing `/ws` JWT & cookie handshake |
| **Security & Load Verification** | Custom concurrency harness + HTTP header/cookie/CSRF/CORS/rate-limit probes |
| **Frontend Build & Type Verification** | `next build` (Next.js `14.2.35`), TypeScript `tsc --noEmit` (`5.9.3`) |
| **Browser & Viewport Matrix** | Chrome (Desktop & Android), Edge, Firefox, Safari (iOS ITP simulation), Responsive `360px` / `768px` / `1440px` |

---

## 6. Risk Assessment & Mitigation

| Risk ID | Risk Description | Impact | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- | :--- |
| **RSK-01** | Safari ITP / Brave blocks cross-site `SameSite=None` cookies between Vercel and Render | High | High | Implemented dual-mode auth: probes `/me` with `withCredentials: true`, falls back to `sessionStorage` + Bearer + single-flight refresh lock |
| **RSK-02** | Render free-tier cold start or IPv6-only DB DNS failure | Critical | Medium | Switched to IPv4 Supabase pooler URL; added DB retry logic and `/health` readiness check |
| **RSK-03** | Chrome Safe Browsing flags `.vercel.app` preview URLs using government/Aadhaar phrasing | High | Medium | Removed sensitive ID phrasing, standardized MargRakshak civic branding, enforced CSP/HSTS/XFO headers |
| **RSK-04** | Refresh token theft or replay attack | Critical | Low | SHA-256 hashed DB tokens, rotation on every refresh, and full `token_family` revocation on replay (`TOKEN_REUSE_DETECTED`) |
| **RSK-05** | Shared mobile numbers across family members cause registration failures | Medium | High | Removed unique phone constraint from registration while strictly enforcing unique `LOWER(email)` |

---

## 7. Requirements Traceability Matrix (RTM)

| Req ID | Business Requirement | Module | Linked Test Case IDs |
| :--- | :--- | :--- | :--- |
| **REQ-001** | Citizens can register with unique email; same mobile number may be shared across accounts | Citizen Auth | `TC-AUTH-001`, `TC-AUTH-002`, `TC-AUTH-003`, `TC-AUTH-004` |
| **REQ-002** | Citizens & Admins log in securely with isolated JWT secrets and cross-browser session transport | Auth & Security | `TC-AUTH-005`, `TC-AUTH-006`, `TC-SEC-001`, `TC-SEC-005` |
| **REQ-003** | Citizens can authenticate via Google OAuth (Supabase PKCE or GSI fallback) | Citizen Auth | `TC-AUTH-007`, `TC-AUTH-008` |
| **REQ-004** | Refresh tokens rotate on use and revoke the entire session family if replayed | Security | `TC-SEC-003`, `TC-SEC-004`, `TC-AUTH-009` |
| **REQ-005** | Password reset OTPs are never leaked in responses and lock out after 5 failed attempts | Password Reset | `TC-PWD-001`, `TC-PWD-002`, `TC-PWD-003` |
| **REQ-006** | Citizens can submit road hazard reports with validated GPS, severity, description, and images | Reports | `TC-RPT-001`..`TC-RPT-006` |
| **REQ-007** | Public heatmap returns active hazards without exposing citizen PII | Heatmap | `TC-MAP-001`, `TC-MAP-002` |
| **REQ-008** | Admins triage, update status (transactional audit trail), assign, respond, and delete reports per RBAC | Admin Portal | `TC-ADM-001`..`TC-ADM-007` |
| **REQ-009** | Real-time notifications & WebSocket alerts push status updates to report owners | Notifications/WS | `TC-NTF-001`, `TC-NTF-002`, `TC-NTF-003` |
| **REQ-010** | UI renders cleanly without horizontal overflow or element overlap across Mobile/Tablet/Desktop | Usability/UI | `TC-UI-001`..`TC-UI-005` |
| **REQ-011** | PWA installs strictly under the name **MargRakshak** | Branding/PWA | `TC-UI-006` |
| **REQ-012** | API enforces security headers, CORS allowlist, rate limits, and handles concurrent traffic cleanly | Non-Functional | `TC-SEC-006`..`TC-SEC-010`, `TC-PERF-001`..`TC-PERF-004` |
