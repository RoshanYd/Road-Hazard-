const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { performance } = require('perf_hooks');

const ROOT = path.resolve(__dirname, '../..');
require(path.join(ROOT, 'backend/node_modules/dotenv')).config({
    path: path.join(ROOT, 'backend/.env'),
});
const { Pool } = require(path.join(ROOT, 'backend/node_modules/pg'));
const WebSocket = require(path.join(ROOT, 'backend/node_modules/ws'));

process.env.SKIP_SERVER_LISTEN = 'true';
const app = require(path.join(ROOT, 'backend/server.js'));
const wsService = require(path.join(ROOT, 'backend/services/websocket.js'));

const results = [];
function record(category, id, name, status, details = '') {
    results.push({ category, id, name, status, details });
    const icon = status === 'PASS' ? '✓' : status === 'SKIP' ? '○' : '✗';
    console.log(`  [${status}] ${icon} ${id}: ${name}${details ? ` — ${details}` : ''}`);
}

function extractCookies(res) {
    const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    const jar = {};
    for (const line of raw) {
        const [nv] = line.split(';');
        const idx = nv.indexOf('=');
        if (idx > 0) {
            jar[nv.slice(0, idx).trim()] = decodeURIComponent(nv.slice(idx + 1).trim());
        }
    }
    return { raw, jar };
}

function cookieHeader(jar) {
    return Object.entries(jar)
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ');
}

function percentile(arr, p) {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Number(sorted[idx].toFixed(2));
}

(async () => {
    const server = http.createServer(app);
    wsService.attach(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const BASE = `http://127.0.0.1:${port}/api`;
    const ORIGIN_URL = `http://127.0.0.1:${port}`;

    const pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false },
    });

    const ts = Date.now();
    const email1 = `qa_suite_1_${ts}@example.com`;
    const email2 = `qa_suite_2_${ts}@example.com`;
    const sharedPhone = '9876511111';
    const password = 'QaUser@2026';

    let user1 = null;
    let user1Token = null;
    let user1Refresh = null;
    let user1Jar = {};
    let adminToken = null;
    let adminJar = {};
    let createdReportId = null;
    let savedReportIdForCleanup = null;

    try {
        console.log(`\n=== MargRakshak End-to-End QA Suite (Port ${port}) ===\n`);

        // -------------------------------------------------------------
        // 1. SMOKE TESTING
        // -------------------------------------------------------------
        console.log('1. Smoke Testing');
        const healthRes = await fetch(`${ORIGIN_URL}/health`);
        const healthData = await healthRes.json();
        assert.strictEqual(healthRes.status, 200);
        assert.strictEqual(healthData.success, true);
        record('Smoke', 'SMK-01', 'API /health returns 200 & service status', 'PASS', `supabaseAuthEnabled=${healthData.supabaseAuthEnabled}`);

        const dbCheck = await pool.query('SELECT COUNT(*) AS issue_types FROM public.issue_types');
        assert.ok(Number(dbCheck.rows[0].issue_types) >= 6);
        record('Smoke', 'SMK-02', 'Supabase PostgreSQL connection & seed issue_types verified', 'PASS', `issue_types=${dbCheck.rows[0].issue_types}`);

        // -------------------------------------------------------------
        // 2. FUNCTIONAL & SANITY TESTING
        // -------------------------------------------------------------
        console.log('\n2. Functional & Sanity Testing');
        const reg1 = await fetch(`${BASE}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'QA Citizen One', email: email1, phone: sharedPhone, password }),
        });
        assert.strictEqual(reg1.status, 201);
        record('Functional', 'FNC-01', 'Citizen registration succeeds with valid details', 'PASS');

        // Sanity: Same mobile number with different unique email
        const reg2 = await fetch(`${BASE}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'QA Citizen Two', email: email2, phone: sharedPhone, password }),
        });
        assert.strictEqual(reg2.status, 201);
        record('Sanity', 'SAN-01', 'Different unique email allowed to reuse same mobile number', 'PASS');

        // Negative: Duplicate email (case-insensitive)
        const regDup = await fetch(`${BASE}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'QA Dup', email: email1.toUpperCase(), phone: '9000000001', password }),
        });
        const regDupData = await regDup.json();
        assert.strictEqual(regDup.status, 400);
        assert.strictEqual(regDupData.field, 'email');
        record('Functional', 'FNC-02', 'Duplicate email registration rejected cleanly with field=email', 'PASS');

        // Citizen Login
        const loginRes = await fetch(`${BASE}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email1, password }),
        });
        const loginData = await loginRes.json();
        assert.strictEqual(loginRes.status, 200);
        user1 = loginData.user;
        user1Token = loginData.accessToken;
        user1Refresh = loginData.refreshToken;
        user1Jar = extractCookies(loginRes).jar;
        record('Functional', 'FNC-03', 'Citizen login returns user profile, tokens & HttpOnly cookies', 'PASS');

        // -------------------------------------------------------------
        // 3. BOUNDARY VALUE ANALYSIS (BVA) & NEGATIVE VALIDATION
        // -------------------------------------------------------------
        console.log('\n3. Boundary Value Analysis (BVA) & Equivalence Partitioning');
        const weakPwd = await fetch(`${BASE}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Weak Pwd', email: `weak_${ts}@example.com`, phone: '9876543210', password: 'Aa1@xyz' }), // 7 chars (boundary -1)
        });
        assert.strictEqual(weakPwd.status, 400);
        record('BVA', 'BVA-01', 'Password 7 chars (below min 8) rejected by Joi schema', 'PASS');

        const badPhone = await fetch(`${BASE}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Bad Phone', email: `bphone_${ts}@example.com`, phone: '123456789', password }), // 9 digits
        });
        assert.strictEqual(badPhone.status, 400);
        record('BVA', 'BVA-02', 'Phone 9 digits (below exact 10) rejected by Joi schema', 'PASS');

        const badLat = await fetch(`${BASE}/reports`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${user1Token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                issue_type_id: 1,
                location_lat: 91.5, // boundary > 90
                location_lng: 77.2,
                description: 'Deep pothole blocking left lane traffic',
                severity: 'high',
            }),
        });
        assert.strictEqual(badLat.status, 400);
        record('BVA', 'BVA-03', 'Latitude 91.5 (> 90 boundary) rejected on report submission', 'PASS');

        const shortDesc = await fetch(`${BASE}/reports`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${user1Token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                issue_type_id: 1,
                location_lat: 28.6139,
                location_lng: 77.209,
                description: 'Too short', // 9 chars < 10
                severity: 'high',
            }),
        });
        assert.strictEqual(shortDesc.status, 400);
        record('BVA', 'BVA-04', 'Description 9 chars (< 10 min) rejected on report submission', 'PASS');

        // Multipart invalid MIME type upload check
        const badForm = new FormData();
        badForm.append('issue_type_id', '1');
        badForm.append('location_lat', '28.6139');
        badForm.append('location_lng', '77.2090');
        badForm.append('description', 'Testing malicious mime type rejection');
        badForm.append('severity', 'medium');
        badForm.append('images', new Blob(['#!/bin/sh\necho pwn'], { type: 'text/plain' }), 'payload.txt');
        const badUpload = await fetch(`${BASE}/reports`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${user1Token}` },
            body: badForm,
        });
        assert.strictEqual(badUpload.status, 400);
        record('Security', 'SEC-UP-01', 'Non-image MIME upload (.txt) blocked by Multer filter', 'PASS');

        // -------------------------------------------------------------
        // 4. END-TO-END (E2E) WORKFLOW & INTEGRATION TESTING
        // -------------------------------------------------------------
        console.log('\n4. End-to-End (E2E) Workflow & API Integration Testing');
        const reportRes = await fetch(`${BASE}/reports`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${user1Token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                issue_type_id: 1,
                location_lat: 19.076,
                location_lng: 72.8777,
                address: 'QA Test Junction',
                city: 'Mumbai',
                state: 'Maharashtra',
                pincode: '400001',
                description: 'Large crater pothole near pedestrian crossing (QA E2E test)',
                severity: 'high',
            }),
        });
        const reportData = await reportRes.json();
        assert.strictEqual(reportRes.status, 201);
        createdReportId = reportData.report.id;
        savedReportIdForCleanup = createdReportId;
        record('E2E', 'E2E-01', 'Citizen submits hazard report & receives confirmation notification', 'PASS', `reportId=${createdReportId}`);

        // Citizen views own reports
        const myReports = await fetch(`${BASE}/reports/my`, {
            headers: { Authorization: `Bearer ${user1Token}` },
        });
        const myData = await myReports.json();
        assert.strictEqual(myReports.status, 200);
        assert.ok(myData.reports.some((r) => r.id === createdReportId));
        record('Integration', 'INT-01', 'Citizen GET /api/reports/my returns submitted report', 'PASS');

        // Public map check (must not expose user_email or phone!)
        const pubMap = await fetch(`${BASE}/reports/public/map`);
        const pubMapData = await pubMap.json();
        assert.strictEqual(pubMap.status, 200);
        const mapped = pubMapData.reports.find((r) => r.id === createdReportId);
        assert.ok(mapped);
        assert.strictEqual(mapped.user_email, undefined, 'Public map must never leak reporter email');
        assert.strictEqual(mapped.user_phone, undefined, 'Public map must never leak reporter phone');
        record('Integration', 'INT-02', 'Public heatmap lists hazard without leaking citizen PII', 'PASS');

        // Admin Login & Triage
        const adminLoginRes = await fetch(`${BASE}/admin/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'admin.gov.in', password: 'admin123' }),
        });
        assert.strictEqual(adminLoginRes.status, 200);
        const adminLoginData = await adminLoginRes.json();
        adminToken = adminLoginData.accessToken;
        adminJar = extractCookies(adminLoginRes).jar;

        const statusUpdateRes = await fetch(`${BASE}/admin/reports/${createdReportId}/status`, {
            method: 'PUT',
            headers: {
                Authorization: `Bearer ${adminToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ status: 'in_progress', comment: 'QA crew dispatched' }),
        });
        assert.strictEqual(statusUpdateRes.status, 200);

        const respondRes = await fetch(`${BASE}/admin/reports/${createdReportId}/respond`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${adminToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ message: 'Repair crew scheduled for tonight by Municipal Ward.' }),
        });
        assert.strictEqual(respondRes.status, 200);
        record('E2E', 'E2E-02', 'Admin updates report status (transactional history) & sends official response', 'PASS');

        // Citizen verifies status history + unread notifications
        const detailRes = await fetch(`${BASE}/reports/${createdReportId}`, {
            headers: { Authorization: `Bearer ${user1Token}` },
        });
        const detailData = await detailRes.json();
        assert.strictEqual(detailRes.status, 200);
        assert.strictEqual(detailData.report.status, 'in_progress');
        assert.ok(detailData.history.length >= 1);

        const notifRes = await fetch(`${BASE}/notifications/unread-count`, {
            headers: { Authorization: `Bearer ${user1Token}` },
        });
        const notifData = await notifRes.json();
        assert.ok(notifData.count >= 2);
        record('E2E', 'E2E-03', 'Citizen observes status history & unread notifications created by Admin actions', 'PASS', `unread=${notifData.count}`);

        // Admin audit log verification
        const auditRes = await fetch(`${BASE}/admin/audit?resource_id=${createdReportId}`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        const auditData = await auditRes.json();
        assert.strictEqual(auditRes.status, 200);
        assert.ok(auditData.auditLogs.some((l) => l.resource_id === createdReportId));
        record('Integration', 'INT-03', 'Admin action recorded in admin_audit_logs table', 'PASS');

        // -------------------------------------------------------------
        // 5. REGRESSION & SECURITY TESTING
        // -------------------------------------------------------------
        console.log('\n5. Regression & Security Testing');
        const corsAllowed = await fetch(`${BASE}/reports/public/map`, {
            headers: { Origin: 'https://margrakshak-citizen.vercel.app' },
        });
        assert.strictEqual(corsAllowed.status, 200);
        assert.strictEqual(corsAllowed.headers.get('access-control-allow-origin'), 'https://margrakshak-citizen.vercel.app');
        assert.strictEqual(corsAllowed.headers.get('x-frame-options'), 'DENY');
        assert.strictEqual(corsAllowed.headers.get('x-content-type-options'), 'nosniff');

        const corsBlocked = await fetch(`${BASE}/reports/public/map`, {
            headers: { Origin: 'https://evil-attacker.com' },
        });
        assert.strictEqual(corsBlocked.status, 403);
        record('Security', 'SEC-01', 'Strict CORS allowlist & Helmet headers (XFO=DENY, nosniff)', 'PASS');

        // CSRF rejection on cookie mutation
        const csrfFail = await fetch(`${BASE}/auth/logout-all`, {
            method: 'POST',
            headers: { Cookie: cookieHeader(user1Jar) },
        });
        assert.strictEqual(csrfFail.status, 403);
        record('Security', 'SEC-02', 'Double-submit CSRF blocks cookie-authenticated POST without header', 'PASS');

        // Cross-privilege isolation
        const adminOnUser = await fetch(`${BASE}/auth/me`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        const userOnAdmin = await fetch(`${BASE}/admin/reports`, {
            headers: { Authorization: `Bearer ${user1Token}` },
        });
        assert.strictEqual(adminOnUser.status, 401);
        assert.strictEqual(userOnAdmin.status, 401);
        record('Security', 'SEC-03', 'User vs Admin JWT isolation enforced across portals', 'PASS');

        // Cross-user IDOR check (user2 tries to view user1's report)
        const login2 = await fetch(`${BASE}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email2, password }),
        });
        const login2Data = await login2.json();
        const idorRes = await fetch(`${BASE}/reports/${createdReportId}`, {
            headers: { Authorization: `Bearer ${login2Data.accessToken}` },
        });
        assert.strictEqual(idorRes.status, 403);
        record('Security', 'SEC-04', 'IDOR protection blocks Citizen B from reading Citizen A report (403)', 'PASS');

        // Refresh rotation + reuse family revocation
        const refRes = await fetch(`${BASE}/auth/refresh`, {
            method: 'POST',
            headers: { Cookie: cookieHeader(user1Jar), 'X-CSRF-Token': user1Jar.mr_csrf_token },
        });
        const refData = await refRes.json();
        assert.strictEqual(refRes.status, 200);
        const reuseRes = await fetch(`${BASE}/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken: user1Refresh }),
        });
        assert.strictEqual(reuseRes.status, 401);
        assert.strictEqual((await reuseRes.json()).code, 'TOKEN_REUSE_DETECTED');
        record('Regression', 'REG-01', 'Refresh token rotation & replay family revocation verified', 'PASS');

        // SQL Injection probe in query param / login
        const sqliLogin = await fetch(`${BASE}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: "' OR 1=1 --", password: 'Password@123' }),
        });
        assert.strictEqual(sqliLogin.status, 401);
        record('Security', 'SEC-05', 'Parameterized queries neutralize SQL injection payload in login', 'PASS');

        // WebSocket JWT auth check
        await new Promise((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
            const t = setTimeout(() => { ws.close(); reject(new Error('WS timeout')); }, 5000);
            ws.on('open', () => ws.send(JSON.stringify({ type: 'AUTH', token: refData.accessToken })));
            ws.on('message', (raw) => {
                const msg = JSON.parse(raw.toString());
                if (msg.type === 'AUTH_SUCCESS') {
                    clearTimeout(t);
                    ws.close();
                    resolve();
                }
            });
        });
        record('Integration', 'INT-04', 'WebSocket /ws authenticates citizen JWT and binds connection', 'PASS');

        // -------------------------------------------------------------
        // 6. USABILITY, RESPONSIVE UI & ACCESSIBILITY AUDITS (CODE + LIVE ASSETS)
        // -------------------------------------------------------------
        console.log('\n6. Usability, Accessibility & Responsive Audits');
        const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend-user/public/manifest.json'), 'utf8'));
        assert.strictEqual(manifest.name, 'MargRakshak');
        assert.strictEqual(manifest.short_name, 'MargRakshak');
        assert.strictEqual(manifest.display, 'standalone');
        record('Usability', 'USB-01', 'PWA manifest enforces strict "MargRakshak" device install name', 'PASS');

        const homeTsx = fs.readFileSync(path.join(ROOT, 'frontend-user/src/app/page.tsx'), 'utf8');
        assert.ok(homeTsx.includes('whitespace-nowrap'), 'Sign In button uses whitespace-nowrap');
        assert.ok(homeTsx.includes('aria-label="Toggle navigation menu"'), 'Mobile hamburger has aria-label');
        const globalsCss = fs.readFileSync(path.join(ROOT, 'frontend-user/src/styles/globals.css'), 'utf8');
        assert.ok(globalsCss.includes('overflow-x: hidden'), 'Horizontal overflow guard present on body');
        assert.ok(globalsCss.includes('@layer components'), 'CSS layer ordering prevents utility override regressions');
        record('Accessibility', 'A11Y-01', 'Responsive CSS guards, ARIA labels & single-line mobile Sign In verified', 'PASS');

        // -------------------------------------------------------------
        // 7. NON-FUNCTIONAL: PERFORMANCE & CONCURRENCY LOAD TESTING
        // -------------------------------------------------------------
        console.log('\n7. Non-Functional Performance & Concurrency Load Testing');
        const concurrency = 25;
        const latencies = [];
        const tStart = performance.now();
        const responses = await Promise.all(
            Array.from({ length: concurrency }, async () => {
                const s = performance.now();
                const r = await fetch(`${BASE}/reports/public/map`);
                const e = performance.now();
                latencies.push(e - s);
                return r.status;
            })
        );
        const totalMs = performance.now() - tStart;
        const errors5xx = responses.filter((s) => s >= 500).length;
        assert.strictEqual(errors5xx, 0, `Expected 0 5xx responses, got ${errors5xx}`);
        const p50 = percentile(latencies, 50);
        const p95 = percentile(latencies, 95);
        const maxMs = percentile(latencies, 100);
        const rps = ((concurrency / totalMs) * 1000).toFixed(1);
        record(
            'Performance',
            'PRF-01',
            `${concurrency} concurrent DB-backed GET /api/reports/public/map requests`,
            'PASS',
            `p50=${p50}ms, p95=${p95}ms, max=${maxMs}ms, throughput=${rps} req/s, 5xx=${errors5xx}`
        );

        const healthConcurrency = 50;
        const hLatencies = [];
        const hStart = performance.now();
        const hResps = await Promise.all(
            Array.from({ length: healthConcurrency }, async () => {
                const s = performance.now();
                const r = await fetch(`${ORIGIN_URL}/health`);
                const e = performance.now();
                hLatencies.push(e - s);
                return r.status;
            })
        );
        const hTotalMs = performance.now() - hStart;
        const h5xx = hResps.filter((s) => s >= 500).length;
        assert.strictEqual(h5xx, 0);
        record(
            'Performance',
            'PRF-02',
            `${healthConcurrency} concurrent GET /health requests`,
            'PASS',
            `p50=${percentile(hLatencies, 50)}ms, p95=${percentile(hLatencies, 95)}ms, max=${percentile(hLatencies, 100)}ms, throughput=${((healthConcurrency / hTotalMs) * 1000).toFixed(1)} req/s, 5xx=${h5xx}`
        );

        // Admin delete report (cleanup via API to also verify DELETE endpoint!)
        const delRes = await fetch(`${BASE}/admin/reports/${createdReportId}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.strictEqual(delRes.status, 200);
        createdReportId = null;
        record('Functional', 'FNC-04', 'Super Admin DELETE /api/admin/reports/:id removes report cleanly', 'PASS');

        console.log('\n=== SUMMARY ===');
        const passed = results.filter((r) => r.status === 'PASS').length;
        const failed = results.filter((r) => r.status === 'FAIL').length;
        console.log(`Total Checks: ${results.length} | Passed: ${passed} | Failed: ${failed}`);
        assert.strictEqual(failed, 0);
    } catch (err) {
        console.error('\nQA SUITE FAILED:', err);
        process.exitCode = 1;
    } finally {
        if (createdReportId) {
            await pool.query('DELETE FROM public.reports WHERE id = $1', [createdReportId]).catch(() => {});
        }
        // Wait briefly for async res.on('finish') auditLogger writes before cleanup
        await new Promise((r) => setTimeout(r, 250));
        if (savedReportIdForCleanup) {
            await pool.query('DELETE FROM public.admin_audit_logs WHERE resource_id = $1', [savedReportIdForCleanup]).catch(() => {});
        }
        await pool.query(`DELETE FROM public.reports WHERE description LIKE '%QA E2E test%'`).catch(() => {});
        await pool.query(`DELETE FROM public.users WHERE email LIKE 'qa_suite_%'`).catch(() => {});
        await pool.query("DELETE FROM public.refresh_tokens WHERE admin_id IS NOT NULL AND created_at > NOW() - INTERVAL '5 minutes'").catch(() => {});
        await pool.end();
        wsService.shutdown();
        server.close();
        process.exit(process.exitCode || 0);
    }
})();
