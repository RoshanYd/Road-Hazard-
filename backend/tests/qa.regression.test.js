const request = require('supertest');
const path = require('path');

process.env.SKIP_SERVER_LISTEN = 'true';
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const app = require('../server');
const db = require('../config/database');
const wsService = require('../services/websocket');

describe('MargRakshak QA API & Security Regression Suite', () => {
    const ts = Date.now();
    const emailA = `jest_qa_a_${ts}@example.com`;
    const emailB = `jest_qa_b_${ts}@example.com`;
    const sharedPhone = '9876599999';
    const password = 'JestUser@2026';

    let userAToken;
    let adminToken;
    let reportId;
    let createdReportIdForAudit;

    afterAll(async () => {
        await new Promise((r) => setTimeout(r, 300));
        if (reportId) {
            await db.query('DELETE FROM public.reports WHERE id = $1', [reportId]).catch(() => {});
        }
        if (createdReportIdForAudit) {
            await db.query('DELETE FROM public.admin_audit_logs WHERE resource_id = $1', [createdReportIdForAudit]).catch(() => {});
        }
        await db.query('DELETE FROM public.users WHERE email IN ($1, $2)', [emailA, emailB]).catch(() => {});
        await db.query("DELETE FROM public.refresh_tokens WHERE admin_id IS NOT NULL AND created_at > NOW() - INTERVAL '2 minutes'").catch(() => {});
        wsService.shutdown();
        await db.shutdown();
    });

    test('Smoke: GET /health returns 200 and server metadata', async () => {
        const res = await request(app).get('/health');
        expect(res.statusCode).toBe(200);
        expect(res.body.success).toBe(true);
    });

    test('Functional: Allows multiple unique emails with same mobile number', async () => {
        const r1 = await request(app)
            .post('/api/auth/register')
            .send({ name: 'Jest User A', email: emailA, phone: sharedPhone, password });
        expect(r1.statusCode).toBe(201);

        const r2 = await request(app)
            .post('/api/auth/register')
            .send({ name: 'Jest User B', email: emailB, phone: sharedPhone, password });
        expect(r2.statusCode).toBe(201);

        const rDup = await request(app)
            .post('/api/auth/register')
            .send({ name: 'Jest Dup', email: emailA.toUpperCase(), phone: '9111111111', password });
        expect(rDup.statusCode).toBe(400);
        expect(rDup.body.field).toBe('email');
    });

    test('Security: Blocks arbitrary third-party CORS origin', async () => {
        const res = await request(app)
            .get('/api/reports/public/map')
            .set('Origin', 'https://malicious-site.example');
        expect(res.statusCode).toBe(403);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    test('Functional & E2E: Citizen login, submit report, Admin status update, cleanup', async () => {
        const loginRes = await request(app)
            .post('/api/auth/login')
            .send({ email: emailA, password });
        expect(loginRes.statusCode).toBe(200);
        expect(loginRes.body.accessToken).toBeTruthy();
        expect(loginRes.headers['set-cookie'].some((c) => c.includes('mr_user_access') && c.includes('HttpOnly'))).toBe(true);
        userAToken = loginRes.body.accessToken;

        const submitRes = await request(app)
            .post('/api/reports')
            .set('Authorization', `Bearer ${userAToken}`)
            .send({
                issue_type_id: 1,
                location_lat: 28.6139,
                location_lng: 77.209,
                city: 'New Delhi',
                state: 'Delhi',
                pincode: '110001',
                description: 'Automated Jest regression test road hazard report',
                severity: 'medium',
            });
        expect(submitRes.statusCode).toBe(201);
        reportId = submitRes.body.report.id;
        createdReportIdForAudit = reportId;

        const adminLogin = await request(app)
            .post('/api/admin/auth/login')
            .send({ email: 'admin.gov.in', password: 'admin123' });
        expect(adminLogin.statusCode).toBe(200);
        adminToken = adminLogin.body.accessToken;

        // Privilege boundary check
        const badCross = await request(app)
            .get('/api/admin/reports')
            .set('Authorization', `Bearer ${userAToken}`);
        expect(badCross.statusCode).toBe(401);

        const updateRes = await request(app)
            .put(`/api/admin/reports/${reportId}/status`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'under_review', comment: 'Jest automated triage check' });
        expect(updateRes.statusCode).toBe(200);

        const delRes = await request(app)
            .delete(`/api/admin/reports/${reportId}`)
            .set('Authorization', `Bearer ${adminToken}`);
        expect(delRes.statusCode).toBe(200);
        reportId = null;
    });
});
