# MargRakshak — Software Quality Assurance & Testing Portfolio

Welcome to the **MargRakshak QA Suite**! This directory contains a complete, end-to-end **Software Testing Life Cycle (STLC)** showcase built directly for the MargRakshak Road Hazard Reporting Platform — designed for large-scale reliability and Associate QA / Quality Engineer technical interviews.

---

## 📁 QA Deliverables Index

| Artifact | Purpose | Format |
| :--- | :--- | :--- |
| **[01-TEST-PLAN.md](./01-TEST-PLAN.md)** | IEEE 829 Master Test Plan (Scope, 12 Testing Types, Entry/Exit Criteria, Risks, Requirements Traceability Matrix) | Markdown |
| **[02-TEST-CASES.md](./02-TEST-CASES.md)** & **[02-TEST-CASES.csv](./02-TEST-CASES.csv)** | 47 detailed Test Cases across Auth, Reports, Heatmap, Admin RBAC, WebSockets, Security, Usability, Accessibility & Performance | Markdown + Jira/TestRail CSV |
| **[03-TESTING-TYPES-AND-EXECUTION.md](./03-TESTING-TYPES-AND-EXECUTION.md)** | Execution report & metrics across Smoke, Sanity, Functional, BVA/EP, Integration, E2E, Regression, Usability, Accessibility, Security, Load & Cross-Browser Testing | Markdown |
| **[04-BUG-TRACKING.md](./04-BUG-TRACKING.md)** & **[04-BUG-TRACKER.csv](./04-BUG-TRACKER.csv)** | Defect Life Cycle, Severity/Priority Matrix, & 13 real bugs caught during development & testing (with root cause, commit hashes, & retest status) | Markdown + CSV |
| **[scripts/run-qa-suite.js](./scripts/run-qa-suite.js)** | Automated Node.js multi-type QA suite (29 live API/DB/Security/Usability/Load assertions with auto-cleanup) | Executable Script |
| **[../backend/tests/qa.regression.test.js](../backend/tests/qa.regression.test.js)** | Automated Jest + Supertest API & security regression suite with code coverage | Jest Suite |

---

## ▶️ How to Run the Automated QA Suites

### 1. Run End-to-End Multi-Type QA Suite (29 Checks)
Tests Smoke, Functional, Sanity (shared mobile numbers), BVA/EP, E2E Citizen->Admin lifecycle, Security (CORS, CSRF, IDOR, SQLi, RBAC, Multer upload filter, Refresh Replay), WebSockets, Usability/A11y checks, and Concurrency Load (`25` DB queries + `50` `/health` bursts):
```bash
node qa/scripts/run-qa-suite.js
```

### 2. Run Jest + Supertest Regression Suite (with Coverage)
```bash
npm --prefix backend test -- --forceExit
```

### 3. Run Frontend Production Builds & Type Checks
```bash
npm --prefix frontend-user run build
npm --prefix frontend-admin run build
./frontend-admin/node_modules/.bin/tsc -p frontend-admin/tsconfig.json --noEmit
```

---

## 🎯 Associate QA Interview Highlights

1. **Full STLC Ownership:** Authored IEEE 829 Test Plan + Requirements Traceability Matrix (`REQ-001`–`REQ-012`), 47 test cases in Markdown & CSV, executable automated suites, and a 13-bug Jira-style defect tracker.
2. **Real Defect Discovery via Non-Functional Testing:** Concurrency testing (`PRF-01`, 25 simultaneous DB requests) exposed `BUG-013` (Supabase connection pool TLS timeout at `max: 20, 5s`), leading to pool tuning (`max: 8, 15s`) and reducing 5xx errors from failures down to **`0%`**.
3. **Security & Cross-Browser Depth:** Tested and verified OWASP controls — strict CORS allowlist (`BUG-003`), `HttpOnly; Secure; SameSite=None` cookies with Safari ITP `Bearer` fallback, double-submit CSRF, SHA-256 refresh token rotation + `TOKEN_REUSE_DETECTED` family revocation, OTP brute-force lockout (`BUG-004`), and RBAC isolation.
4. **Honest Quality Gates:** Separates verified passes (`45/47`), blocked environment dependencies (`BUG-012` optional SMTP creds), and tracked low-severity technical debt (`BUG-011` Recharts TypeScript type).
