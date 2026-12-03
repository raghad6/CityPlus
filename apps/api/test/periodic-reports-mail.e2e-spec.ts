import * as bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { ProjectEventsService } from '../src/project-events/project-events.service';
import {
  clearMailpit,
  downloadMailpitAttachment,
  getMailpitMessage,
  listMailpitMessages,
} from './mailpit-helper';
import { createTestApp, resetTestDb, TestAppContext } from './test-db';

const STRONG_PASS = 'Str0ng!ReportPass1';

function extractCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const tokenCookie = list.find((c) => c.startsWith('cityplus_token='));
  if (!tokenCookie) throw new Error('Expected cityplus_token cookie');
  return tokenCookie.split(';')[0];
}

describe('Emailed Weekly & Monthly Periodic Reports — Item 3.5 (Live Mailpit e2e)', () => {
  let ctx: TestAppContext;
  let events: ProjectEventsService;
  let tenantAId: string;
  let tenantBId: string;
  let adminACookie: string;
  let staffACookie: string;
  let adminBCookie: string;

  beforeAll(async () => {
    process.env.SMTP_HOST = process.env.SMTP_HOST || '127.0.0.1';
    process.env.SMTP_PORT = process.env.SMTP_PORT || '1025';
    process.env.SMTP_SECURE = 'false';
    process.env.WEB_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:3000';

    ctx = await createTestApp();
    events = ctx.app.get(ProjectEventsService);
    await resetTestDb(ctx.prisma);
    await clearMailpit();

    const hash = await bcrypt.hash(STRONG_PASS, 10);

    const tenantA = await ctx.prisma.tenant.create({
      data: {
        name: 'بلدية دورا',
        nameEn: 'Dura Municipality',
        slug: 'dura-reports',
        planYear: 2025,
        reportEmailEnabled: true,
        reportRecipientEmails: [],
      },
    });
    const tenantB = await ctx.prisma.tenant.create({
      data: {
        name: 'بلدية الخليل',
        nameEn: 'Hebron Municipality',
        slug: 'hebron-reports',
        planYear: 2025,
        reportEmailEnabled: false,
        reportRecipientEmails: ['hebron-exec@reports.test'],
      },
    });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    const deptA = await ctx.prisma.department.create({
      data: { tenantId: tenantAId, name: 'قسم الهندسة', nameEn: 'Engineering' },
    });

    await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Admin A',
        email: 'admin-a@reports.test',
        passwordHash: hash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });
    await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Staff A',
        email: 'staff-a@reports.test',
        passwordHash: hash,
        role: 'STAFF',
        status: 'ACTIVE',
      },
    });
    await ctx.prisma.user.create({
      data: {
        tenantId: tenantBId,
        name: 'Admin B',
        email: 'admin-b@reports.test',
        passwordHash: hash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });

    await ctx.prisma.project.create({
      data: {
        tenantId: tenantAId,
        departmentId: deptA.id,
        programName: 'برنامج البنية التحتية',
        componentName: 'مشروع تعبيد الطرق',
        planYear: 2025,
        status: 'IN_PROGRESS',
        completionPercent: 60,
        totalCostK: 500,
        yearCostK: 200,
        spentK: 120,
      },
    });

    const login = async (email: string) => {
      const res = await request(ctx.app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: STRONG_PASS })
        .expect(200);
      return extractCookie(res);
    };

    adminACookie = await login('admin-a@reports.test');
    staffACookie = await login('staff-a@reports.test');
    adminBCookie = await login('admin-b@reports.test');
  });

  afterAll(async () => {
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('GET /settings and PATCH /settings validate and persist reportRecipientEmails and reportEmailEnabled', async () => {
    const server = ctx.app.getHttpServer();

    const initial = await request(server).get('/settings').set('Cookie', adminACookie).expect(200);
    expect(initial.body.reportRecipientEmails).toEqual([]);
    expect(initial.body.reportEmailEnabled).toBe(true);

    // Invalid email rejected with 400
    await request(server)
      .patch('/settings')
      .set('Cookie', adminACookie)
      .send({ reportRecipientEmails: ['not-an-email'] })
      .expect(400);

    // STAFF is forbidden (403)
    await request(server)
      .patch('/settings')
      .set('Cookie', staffACookie)
      .send({ reportEmailEnabled: false })
      .expect(403);

    // Valid update persists and normalizes duplicates/casing
    const updated = await request(server)
      .patch('/settings')
      .set('Cookie', adminACookie)
      .send({
        reportRecipientEmails: ['Mayor@Dura.ps', 'council@dura.ps', 'mayor@dura.ps'],
        reportEmailEnabled: true,
      })
      .expect(200);
    expect(updated.body.reportRecipientEmails).toEqual(['mayor@dura.ps', 'council@dura.ps']);
    expect(updated.body.reportEmailEnabled).toBe(true);
  });

  it('scheduled weeklyReports() and monthlyReports() email configured recipients with valid .xlsx attachments and respect reportEmailEnabled', async () => {
    await clearMailpit();

    // Trigger both scheduled jobs
    await events.weeklyReports();
    await events.monthlyReports();

    // Tenant A has reportEmailEnabled=true with 2 configured recipients → 2 weekly + 2 monthly = 4 emails.
    // Tenant B has reportEmailEnabled=false → 0 emails even though its summaries were generated!
    const messages = await listMailpitMessages();
    expect(messages).toHaveLength(4);
    expect(messages.every((m) => !m.To.some((t) => t.Address === 'hebron-exec@reports.test'))).toBe(true);

    const recipients = messages.flatMap((m) => m.To.map((t) => t.Address));
    expect(recipients.filter((r) => r === 'mayor@dura.ps')).toHaveLength(2);
    expect(recipients.filter((r) => r === 'council@dura.ps')).toHaveLength(2);

    // Verify weekly and monthly emails both carry valid Excel (.xlsx) attachments readable by ExcelJS
    const weeklyMsg = messages.find((m) => m.Subject.includes('التقرير الأسبوعي'))!;
    const monthlyMsg = messages.find((m) => m.Subject.includes('التقرير الشهري'))!;
    expect(weeklyMsg).toBeDefined();
    expect(monthlyMsg).toBeDefined();

    for (const summary of [weeklyMsg, monthlyMsg]) {
      const detail = await getMailpitMessage(summary.ID);
      expect(detail.HTML).toContain('dir="rtl"');
      expect(detail.HTML).toContain('بلدية دورا');
      expect(detail.HTML).toContain('Dura Municipality');
      expect(detail.Attachments.length).toBeGreaterThanOrEqual(1);

      const xlsxAtt = detail.Attachments.find((a) => a.FileName.endsWith('.xlsx'))!;
      expect(xlsxAtt).toBeDefined();
      expect(xlsxAtt.Size).toBeGreaterThan(500);

      const buf = await downloadMailpitAttachment(detail.ID, xlsxAtt.PartID);
      // Verify PK zip header + ExcelJS parses workbook sheets cleanly
      expect(buf.subarray(0, 2).toString('utf8')).toBe('PK');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as any);
      const sheetNames = wb.worksheets.map((ws) => ws.name);
      expect(sheetNames).toContain('الملخص');
      expect(sheetNames).toContain('حسب الحالة');
    }

    // Verify EmailDeliveryLog rows in PostgreSQL
    const weeklyLogs = await ctx.prisma.emailDeliveryLog.findMany({
      where: { tenantId: tenantAId, type: 'SUMMARY_WEEKLY', status: 'SENT' },
    });
    const monthlyLogs = await ctx.prisma.emailDeliveryLog.findMany({
      where: { tenantId: tenantAId, type: 'SUMMARY_MONTHLY', status: 'SENT' },
    });
    const tenantBLogs = await ctx.prisma.emailDeliveryLog.findMany({
      where: { tenantId: tenantBId },
    });
    expect(weeklyLogs).toHaveLength(2);
    expect(monthlyLogs).toHaveLength(2);
    expect(tenantBLogs).toHaveLength(0);
  });

  it('POST /summaries/:id/send enforces ADMIN RBAC + tenant isolation and falls back to active tenant ADMINs when reportRecipientEmails is empty', async () => {
    await clearMailpit();
    const server = ctx.app.getHttpServer();

    // Clear configured recipients so sendSummaryEmail falls back to active ADMIN users
    await request(server)
      .patch('/settings')
      .set('Cookie', adminACookie)
      .send({ reportRecipientEmails: [] })
      .expect(200);

    const summariesA = await ctx.prisma.summaryReport.findMany({
      where: { tenantId: tenantAId, kind: 'WEEKLY' },
    });
    expect(summariesA.length).toBeGreaterThanOrEqual(1);
    const summaryId = summariesA[0].id;

    // STAFF gets 403
    await request(server).post(`/summaries/${summaryId}/send`).set('Cookie', staffACookie).expect(403);

    // Tenant B ADMIN gets 404 (cross-tenant isolation)
    await request(server).post(`/summaries/${summaryId}/send`).set('Cookie', adminBCookie).expect(404);

    // Tenant A ADMIN triggers send on demand (200)
    const sendRes = await request(server)
      .post(`/summaries/${summaryId}/send`)
      .set('Cookie', adminACookie)
      .expect(200);

    expect(sendRes.body).toEqual({
      ok: true,
      recipients: ['admin-a@reports.test'],
      sent: 1,
      failed: 0,
    });

    const messages = await listMailpitMessages();
    expect(messages).toHaveLength(1);
    expect(messages[0].To.map((t) => t.Address)).toEqual(['admin-a@reports.test']);

    const detail = await getMailpitMessage(messages[0].ID);
    expect(detail.Attachments.some((a) => a.FileName.endsWith('.xlsx'))).toBe(true);
  });
});
