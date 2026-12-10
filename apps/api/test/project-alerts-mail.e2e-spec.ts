import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { ProjectEventsService } from '../src/project-events/project-events.service';
import { clearMailpit, getMailpitMessage, listMailpitMessages } from './mailpit-helper';
import { createTestApp, resetTestDb, TestAppContext } from './test-db';

const STRONG_PASS = 'Str0ng!AlertPass1';

function extractCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const tokenCookie = list.find((c) => c.startsWith('cityplus_token='));
  if (!tokenCookie) throw new Error('Expected cityplus_token cookie');
  return tokenCookie.split(';')[0];
}

describe('Project Lifecycle Email Alerts — Item 3.4 (Live Mailpit e2e)', () => {
  let ctx: TestAppContext;
  let events: ProjectEventsService;
  let tenantAId: string;
  let tenantBId: string;
  let deptAId: string;
  let adminACookie: string;
  let assignedStaffId: string;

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
      data: { name: 'بلدية دورا', nameEn: 'Dura Municipality', slug: 'dura-alerts', planYear: 2025 },
    });
    const tenantB = await ctx.prisma.tenant.create({
      data: { name: 'بلدية أخرى', nameEn: 'Other Municipality', slug: 'other-alerts', planYear: 2025 },
    });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    const deptA = await ctx.prisma.department.create({
      data: { tenantId: tenantAId, name: 'دائرة الهندسة', nameEn: 'Engineering Department' },
    });
    deptAId = deptA.id;

    await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'مدير دورا',
        email: 'admin-a@alerts.test',
        passwordHash: hash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });
    const assignedStaff = await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'مهندس المشروع',
        email: 'assigned-staff@alerts.test',
        passwordHash: hash,
        role: 'STAFF',
        status: 'ACTIVE',
      },
    });
    assignedStaffId = assignedStaff.id;

    // Unassigned active staff (should NOT receive alerts)
    await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Unassigned Staff',
        email: 'unassigned-staff@alerts.test',
        passwordHash: hash,
        role: 'STAFF',
        status: 'ACTIVE',
      },
    });

    // Disabled staff (should NOT receive alerts even if assigned)
    await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Disabled Staff',
        email: 'disabled-staff@alerts.test',
        passwordHash: hash,
        role: 'STAFF',
        status: 'DISABLED',
      },
    });

    // Tenant B admin (strict tenant isolation — must NEVER receive Tenant A alerts)
    await ctx.prisma.user.create({
      data: {
        tenantId: tenantBId,
        name: 'Admin B',
        email: 'admin-b@alerts.test',
        passwordHash: hash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });

    const loginRes = await request(ctx.app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'admin-a@alerts.test', password: STRONG_PASS })
      .expect(200);
    adminACookie = extractCookie(loginRes);
  });

  afterAll(async () => {
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('dispatches PROJECT_STARTED email to active admin + assigned staff only, respects tenant isolation and idempotency', async () => {
    await clearMailpit();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const created = await request(ctx.app.getHttpServer())
      .post('/projects')
      .set('Cookie', adminACookie)
      .send({
        programName: 'برنامج الطرق',
        componentName: 'تأهيل شارع المدينة',
        departmentId: deptAId,
        startDate: yesterday,
        dueDate: nextMonth,
        status: 'IN_PROGRESS',
        completionPercent: 10,
        assigneeIds: [assignedStaffId],
      })
      .expect(201);

    const projectId = created.body.id;

    // Verify Mailpit received exactly 2 emails: admin-a + assigned-staff
    const messages = await listMailpitMessages();
    const recipients = messages.flatMap((m) => m.To.map((t) => t.Address)).sort();
    expect(recipients).toEqual(['admin-a@alerts.test', 'assigned-staff@alerts.test']);

    // Check bilingual Arabic RTL + English HTML content
    const detail = await getMailpitMessage(messages[0].ID);
    expect(detail.HTML).toContain('dir="rtl"');
    expect(detail.HTML).toContain('بدأ المشروع');
    expect(detail.HTML).toContain('Project started');
    expect(detail.HTML).toContain(`/projects/${projectId}`);

    // Verify EmailDeliveryLog rows in PostgreSQL
    const logs = await ctx.prisma.emailDeliveryLog.findMany({
      where: { tenantId: tenantAId, type: 'PROJECT_STARTED' },
    });
    expect(logs).toHaveLength(2);
    expect(logs.every((l) => l.status === 'SENT' && !!l.providerMessageId)).toBe(true);
    expect(logs.map((l) => l.recipient).sort()).toEqual(['admin-a@alerts.test', 'assigned-staff@alerts.test']);

    // Re-running scheduled scan must NOT duplicate alerts (idempotency via startNotifiedAt)
    await events.scanAll();
    const messagesAfterRescan = await listMailpitMessages();
    expect(messagesAfterRescan).toHaveLength(2);
  });

  it('dispatches PROJECT_DUE email via scheduled ProjectEventsService scan and avoids duplicates', async () => {
    await clearMailpit();
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);

    // Seed project directly in DB (already past start window > 7d, dueDate within recent 7d)
    const proj = await ctx.prisma.project.create({
      data: {
        tenantId: tenantAId,
        programName: 'برنامج المياه',
        componentName: 'توسعة شبكة المياه',
        planYear: 2025,
        startDate: twentyDaysAgo,
        startNotifiedAt: twentyDaysAgo,
        dueDate: twoDaysAgo,
        status: 'IN_PROGRESS',
        completionPercent: 75,
        assignments: { create: [{ userId: assignedStaffId }] },
      },
    });

    await events.scanAll();

    const messages = await listMailpitMessages();
    const recipients = messages.flatMap((m) => m.To.map((t) => t.Address)).sort();
    expect(recipients).toEqual(['admin-a@alerts.test', 'assigned-staff@alerts.test']);

    const detail = await getMailpitMessage(messages[0].ID);
    expect(detail.HTML).toContain('انتهى موعد المشروع');
    expect(detail.HTML).toContain('End date reached');
    expect(detail.HTML).toContain(`/projects/${proj.id}`);

    const logs = await ctx.prisma.emailDeliveryLog.findMany({
      where: { tenantId: tenantAId, type: 'PROJECT_DUE' },
    });
    expect(logs).toHaveLength(2);
    expect(logs.every((l) => l.status === 'SENT')).toBe(true);

    // Second scan must NOT send duplicates
    await events.scanAll();
    expect(await listMailpitMessages()).toHaveLength(2);
  });

  it('dispatches PROJECT_COMPLETED email when a project transitions to COMPLETED via PATCH /projects/:id', async () => {
    await clearMailpit();
    const futureDue = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);

    const proj = await ctx.prisma.project.create({
      data: {
        tenantId: tenantAId,
        programName: 'برنامج الحدائق',
        componentName: 'إنشاء حديقة عامة',
        planYear: 2025,
        dueDate: futureDue,
        status: 'IN_PROGRESS',
        completionPercent: 80,
        assignments: { create: [{ userId: assignedStaffId }] },
      },
    });

    // Transition project to COMPLETED via HTTP service update
    await request(ctx.app.getHttpServer())
      .patch(`/projects/${proj.id}`)
      .set('Cookie', adminACookie)
      .send({ status: 'COMPLETED', completionPercent: 100 })
      .expect(200);

    const messages = await listMailpitMessages();
    const recipients = messages.flatMap((m) => m.To.map((t) => t.Address)).sort();
    expect(recipients).toEqual(['admin-a@alerts.test', 'assigned-staff@alerts.test']);

    const detail = await getMailpitMessage(messages[0].ID);
    expect(detail.HTML).toContain('اكتمل المشروع');
    expect(detail.HTML).toContain('Project completed');
    expect(detail.HTML).toContain(`/projects/${proj.id}`);

    const logs = await ctx.prisma.emailDeliveryLog.findMany({
      where: { tenantId: tenantAId, type: 'PROJECT_COMPLETED' },
    });
    expect(logs).toHaveLength(2);
    expect(logs.every((l) => l.status === 'SENT')).toBe(true);

    // Repeat scan does NOT duplicate completion alert
    await events.scanAll();
    expect(await listMailpitMessages()).toHaveLength(2);
  });
});
