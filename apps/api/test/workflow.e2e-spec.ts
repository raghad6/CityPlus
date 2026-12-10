import ExcelJS from 'exceljs';
import request from 'supertest';
import { ProjectEventsService } from '../src/project-events/project-events.service';
import {
  buildSyntheticDuraWorkbook,
  SYNTHETIC_DEPARTMENTS,
  SYNTHETIC_DURA_EXPECTED,
} from './fixtures/dura-synthetic';
import {
  clearMailpit,
  downloadMailpitAttachment,
  getMailpitMessage,
  listMailpitMessages,
} from './mailpit-helper';
import { createTestApp, resetTestDb, TestAppContext } from './test-db';

const OWNER_PASS = 'Str0ng!OwnerPass2025';
const ADMIN_PASS = 'Str0ng!AdminPass2025';
const STAFF_PASS = 'Str0ng!StaffPass2025';
const STAFF_NEW_PASS = 'Str0ng!StaffNewPass9';
const BOOTSTRAP_TOKEN = 'cityplus-e2e-workflow-bootstrap-token-32ch';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function extractCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const tokenCookie = list.find((c) => c.startsWith('cityplus_token='));
  if (!tokenCookie) throw new Error('Expected cityplus_token cookie');
  return tokenCookie.split(';')[0];
}

function binaryParser(res: any, callback: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

function extractResetToken(html: string): string {
  const match = html.match(/\/reset-password\/([a-f0-9]{64})/i);
  if (!match) {
    throw new Error(`Could not find /reset-password/<token> link in email HTML:\n${html}`);
  }
  return match[1];
}

describe('Full Core Municipality Workflow — Item 6.2 (Live PostgreSQL + Live Mailpit e2e)', () => {
  let ctx: TestAppContext;
  let events: ProjectEventsService;
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const key of ['BOOTSTRAP_TOKEN', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'WEB_ORIGIN']) {
      savedEnv[key] = process.env[key];
    }
    process.env.BOOTSTRAP_TOKEN = BOOTSTRAP_TOKEN;
    process.env.SMTP_HOST = process.env.SMTP_HOST || '127.0.0.1';
    process.env.SMTP_PORT = process.env.SMTP_PORT || '1025';
    process.env.SMTP_SECURE = 'false';
    process.env.WEB_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:3000';

    ctx = await createTestApp();
    events = ctx.app.get(ProjectEventsService);
    await resetTestDb(ctx.prisma);
    await clearMailpit();
  });

  afterAll(async () => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('executes complete municipality lifecycle: bootstrap → tenant → settings → Excel dry-run/import/report → staff → report approval → dashboard KPIs → completion alert → weekly summary email → password reset', async () => {
    const server = ctx.app.getHttpServer();

    // -------------------------------------------------------------------------
    // 1. Owner initial bootstrap (POST /auth/setup) → login → create tenant + admin
    // -------------------------------------------------------------------------
    const setupStatusBefore = await request(server).get('/auth/setup/status').expect(200);
    expect(setupStatusBefore.body).toEqual({ needsSetup: true });

    await request(server)
      .post('/auth/setup')
      .send({
        bootstrapToken: BOOTSTRAP_TOKEN,
        name: 'Platform Owner',
        email: 'owner@cityplus-workflow.test',
        password: OWNER_PASS,
      })
      .expect(201);

    const setupStatusAfter = await request(server).get('/auth/setup/status').expect(200);
    expect(setupStatusAfter.body).toEqual({ needsSetup: false });

    const ownerLogin = await request(server)
      .post('/auth/login')
      .send({ email: 'owner@cityplus-workflow.test', password: OWNER_PASS })
      .expect(200);
    const ownerCookie = extractCookie(ownerLogin);

    const tenantRes = await request(server)
      .post('/platform/tenants')
      .set('Cookie', ownerCookie)
      .send({
        name: 'بلدية دورا النموذجية',
        nameEn: 'Synthetic Dura Municipality',
        slug: 'dura-workflow-e2e',
        city: 'دورا',
        planYear: 2025,
        seedDefaultDepartments: false,
        adminName: 'مدير الخطة البلدية',
        adminEmail: 'admin@dura-workflow.test',
        adminPassword: ADMIN_PASS,
      })
      .expect(201);
    const tenantId: string = tenantRes.body.id;
    expect(tenantId).toBeTruthy();

    // -------------------------------------------------------------------------
    // 2. Admin logs in → updates settings with reportRecipientEmails & reportEmailEnabled
    // -------------------------------------------------------------------------
    const adminLogin = await request(server)
      .post('/auth/login')
      .send({ email: 'admin@dura-workflow.test', password: ADMIN_PASS })
      .expect(200);
    const adminCookie = extractCookie(adminLogin);

    const settingsRes = await request(server)
      .patch('/settings')
      .set('Cookie', adminCookie)
      .send({
        reportRecipientEmails: ['mayor@dura-workflow.test', 'director@dura-workflow.test'],
        reportEmailEnabled: true,
      })
      .expect(200);
    expect(settingsRes.body.reportRecipientEmails).toEqual([
      'mayor@dura-workflow.test',
      'director@dura-workflow.test',
    ]);
    expect(settingsRes.body.reportEmailEnabled).toBe(true);

    // -------------------------------------------------------------------------
    // 3. Admin creates departments → Excel dry-run → live import → download validation report
    // -------------------------------------------------------------------------
    const departmentIds: string[] = [];
    for (const dept of SYNTHETIC_DEPARTMENTS) {
      const deptRes = await request(server)
        .post('/departments')
        .set('Cookie', adminCookie)
        .send({ name: dept.name, nameEn: dept.nameEn })
        .expect(201);
      departmentIds.push(deptRes.body.id);
    }

    const workbookBuf = await buildSyntheticDuraWorkbook();

    const dryRunRes = await request(server)
      .post('/projects/import?dryRun=true')
      .set('Cookie', adminCookie)
      .attach('file', workbookBuf, { filename: 'dura-workflow.xlsx', contentType: XLSX_MIME })
      .expect(201);
    expect(dryRunRes.body.dryRun).toBe(true);
    expect(dryRunRes.body.totalRows).toBe(SYNTHETIC_DURA_EXPECTED.totalRows);
    expect(dryRunRes.body.created).toBe(SYNTHETIC_DURA_EXPECTED.created);
    expect(await ctx.prisma.project.count({ where: { tenantId } })).toBe(0);

    const liveRes = await request(server)
      .post('/projects/import')
      .set('Cookie', adminCookie)
      .attach('file', workbookBuf, { filename: 'dura-workflow.xlsx', contentType: XLSX_MIME })
      .expect(201);
    expect(liveRes.body.dryRun).toBe(false);
    expect(liveRes.body.created).toBe(dryRunRes.body.created);
    expect(liveRes.body.updated).toBe(dryRunRes.body.updated);
    expect(liveRes.body.skippedTotals).toBe(dryRunRes.body.skippedTotals);
    expect(liveRes.body.rejected).toBe(dryRunRes.body.rejected);
    expect(await ctx.prisma.project.count({ where: { tenantId } })).toBe(SYNTHETIC_DURA_EXPECTED.created);

    // Download & validate the XLSX validation report
    const reportDownload = await request(server)
      .get(`/projects/import/jobs/${liveRes.body.jobId}/report?format=xlsx`)
      .set('Cookie', adminCookie)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const reportWb = new ExcelJS.Workbook();
    await reportWb.xlsx.load(reportDownload.body as any);
    expect(reportWb.worksheets.map((w) => w.name)).toEqual([
      'ملخص الاستيراد',
      'الأعمدة المطابقة',
      'الملاحظات والأخطاء',
    ]);

    // Flush any baseline lifecycle scans for already-completed imported rows before testing our target project alert
    await events.scanAll();
    await clearMailpit();

    // -------------------------------------------------------------------------
    // 4. Admin creates staff user → assigns staff to imported project (component 1.1)
    // -------------------------------------------------------------------------
    const staffRes = await request(server)
      .post('/users')
      .set('Cookie', adminCookie)
      .send({
        name: 'مهندس المتابعة الميدانية',
        email: 'staff@dura-workflow.test',
        password: STAFF_PASS,
        role: 'STAFF',
        departmentId: departmentIds[0],
      })
      .expect(201);
    const staffId: string = staffRes.body.id;

    const targetProject = await ctx.prisma.project.findFirstOrThrow({
      where: { tenantId, componentNumber: '1.1' },
    });
    expect(targetProject.status).toBe('IN_PROGRESS');

    await request(server)
      .patch(`/projects/${targetProject.id}`)
      .set('Cookie', adminCookie)
      .send({ assigneeIds: [staffId] })
      .expect(200);

    const dashboardBefore = await request(server)
      .get('/dashboard')
      .set('Cookie', adminCookie)
      .expect(200);
    const completedBefore =
      dashboardBefore.body.byStatus.find((s: any) => s.status === 'COMPLETED')?.count ?? 0;

    // -------------------------------------------------------------------------
    // 5. Staff logs in → submits progress report reaching 100% → Admin approves
    // -------------------------------------------------------------------------
    const staffLogin = await request(server)
      .post('/auth/login')
      .send({ email: 'staff@dura-workflow.test', password: STAFF_PASS })
      .expect(200);
    const staffCookie = extractCookie(staffLogin);

    const submitReportRes = await request(server)
      .post(`/projects/${targetProject.id}/reports`)
      .set('Cookie', staffCookie)
      .send({
        status: 'COMPLETED',
        completionPercent: 100,
        spentK: 45,
        activities: 'إنجاز كافة أعمال التعبيد والبنية التحتية والتسليم النهائي',
        achievementLevel: 'EXCELLENT',
        localBudgetLine: 'بند تطوير الطرق 2025',
        localContributionK: 30,
        partnerName: 'صندوق تطوير البلديات',
        partnerContributionK: 15,
      })
      .expect(201);
    expect(submitReportRes.body.status).toBe('PENDING');
    const reportId: string = submitReportRes.body.id;

    // Issue 21: Admin receives REPORT_SUBMITTED notification pointing to the pending report
    const adminNotifs = await request(server)
      .get('/notifications')
      .set('Cookie', adminCookie)
      .expect(200);
    const reportSubNotif = adminNotifs.body.find(
      (n: any) => n.type === 'REPORT_SUBMITTED' && n.link === `/admin/reports/${reportId}`,
    );
    expect(reportSubNotif).toBeDefined();

    // Dashboard shows 1 pending report before approval
    const dashboardPending = await request(server)
      .get('/dashboard')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(dashboardPending.body.totals.pendingReports).toBe(1);

    await clearMailpit();

    const approveRes = await request(server)
      .post(`/reports/${reportId}/approve`)
      .set('Cookie', adminCookie)
      .send({ note: 'تمت المراجعة والاعتماد النهائي' })
      .expect(200);
    expect(approveRes.body).toEqual({ ok: true });

    // -------------------------------------------------------------------------
    // 6. Dashboard KPIs reflect the updated project completion & approved report
    // -------------------------------------------------------------------------
    const dashboardAfter = await request(server)
      .get('/dashboard')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(dashboardAfter.body.totals.projects).toBe(SYNTHETIC_DURA_EXPECTED.created);
    expect(dashboardAfter.body.totals.pendingReports).toBe(0);
    const completedAfter =
      dashboardAfter.body.byStatus.find((s: any) => s.status === 'COMPLETED')?.count ?? 0;
    expect(completedAfter).toBe(completedBefore + 1);

    const updatedProjectRes = await request(server)
      .get(`/projects/${targetProject.id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(updatedProjectRes.body.status).toBe('COMPLETED');
    expect(updatedProjectRes.body.completionPercent).toBe(100);

    // -------------------------------------------------------------------------
    // 7. Project completion email alert arrives in Mailpit (PROJECT_COMPLETED)
    // -------------------------------------------------------------------------
    const alertMessages = await listMailpitMessages();
    const alertRecipients = alertMessages.flatMap((m) => m.To.map((t) => t.Address)).sort();
    expect(alertRecipients).toEqual(['admin@dura-workflow.test', 'staff@dura-workflow.test']);

    const alertDetail = await getMailpitMessage(alertMessages[0].ID);
    expect(alertDetail.HTML).toContain('dir="rtl"');
    expect(alertDetail.HTML).toContain('اكتمل المشروع');
    expect(alertDetail.HTML).toContain('Project completed');
    expect(alertDetail.HTML).toContain(`/projects/${targetProject.id}`);

    const completionLogs = await ctx.prisma.emailDeliveryLog.findMany({
      where: { tenantId, type: 'PROJECT_COMPLETED', status: 'SENT' },
    });
    expect(completionLogs.length).toBeGreaterThanOrEqual(2);

    // -------------------------------------------------------------------------
    // 8. Admin creates a weekly summary & sends it → arrives in Mailpit with .xlsx
    // -------------------------------------------------------------------------
    await clearMailpit();

    const today = new Date();
    const weekAgo = new Date(today.getTime() - 7 * 86400_000);
    const summaryCreateRes = await request(server)
      .post('/summaries')
      .set('Cookie', adminCookie)
      .send({
        kind: 'WEEKLY',
        from: weekAgo.toISOString().slice(0, 10),
        to: today.toISOString().slice(0, 10),
      })
      .expect(201);
    const summaryId: string = summaryCreateRes.body.id;

    const sendSummaryRes = await request(server)
      .post(`/summaries/${summaryId}/send`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(sendSummaryRes.body).toEqual({
      ok: true,
      recipients: ['mayor@dura-workflow.test', 'director@dura-workflow.test'],
      sent: 2,
      failed: 0,
    });

    const summaryMessages = await listMailpitMessages();
    expect(summaryMessages).toHaveLength(2);
    expect(summaryMessages.flatMap((m) => m.To.map((t) => t.Address)).sort()).toEqual([
      'director@dura-workflow.test',
      'mayor@dura-workflow.test',
    ]);

    const summaryDetail = await getMailpitMessage(summaryMessages[0].ID);
    const xlsxAtt = summaryDetail.Attachments.find((a) => a.FileName.endsWith('.xlsx'))!;
    expect(xlsxAtt).toBeDefined();
    const attBuf = await downloadMailpitAttachment(summaryDetail.ID, xlsxAtt.PartID);
    expect(attBuf.subarray(0, 2).toString('utf8')).toBe('PK');
    const summaryWb = new ExcelJS.Workbook();
    await summaryWb.xlsx.load(attBuf as any);
    expect(summaryWb.worksheets.map((w) => w.name)).toContain('الملخص');

    // -------------------------------------------------------------------------
    // 9. Staff requests password reset → email in Mailpit → resets password → logs in
    // -------------------------------------------------------------------------
    await clearMailpit();

    await request(server)
      .post('/auth/forgot-password')
      .send({ email: 'staff@dura-workflow.test' })
      .expect(200);

    const resetMessages = await listMailpitMessages();
    expect(resetMessages).toHaveLength(1);
    expect(resetMessages[0].To.map((t) => t.Address)).toContain('staff@dura-workflow.test');

    const resetDetail = await getMailpitMessage(resetMessages[0].ID);
    const resetToken = extractResetToken(resetDetail.HTML);

    const resetConfirm = await request(server)
      .post('/auth/reset-password')
      .send({ token: resetToken, newPassword: STAFF_NEW_PASS })
      .expect(200);
    expect(resetConfirm.body).toEqual({ ok: true });

    // Old password rejected, new strong password accepted
    await request(server)
      .post('/auth/login')
      .send({ email: 'staff@dura-workflow.test', password: STAFF_PASS })
      .expect(401);

    const newStaffLogin = await request(server)
      .post('/auth/login')
      .send({ email: 'staff@dura-workflow.test', password: STAFF_NEW_PASS })
      .expect(200);
    const newStaffCookie = extractCookie(newStaffLogin);

    const meRes = await request(server)
      .get('/auth/me')
      .set('Cookie', newStaffCookie)
      .expect(200);
    expect(meRes.body.email).toBe('staff@dura-workflow.test');
    expect(meRes.body.role).toBe('STAFF');
  }, 60_000);
});
