import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { RolesGuard } from '../src/common/roles.guard';
import { createTestApp, resetTestDb, TestAppContext } from './test-db';

const STRONG_PASS = 'Str0ng!MatrixPass1';

function extractCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const tokenCookie = list.find((c) => c.startsWith('cityplus_token='));
  if (!tokenCookie) throw new Error('Expected cityplus_token cookie');
  return tokenCookie.split(';')[0];
}

describe('RBAC Matrix & Multi-Tenant Isolation (e2e)', () => {
  let ctx: TestAppContext;

  let ownerCookie: string;
  let adminACookie: string;
  let staffA1Cookie: string;
  let staffA2Cookie: string;
  let adminBCookie: string;

  let tenantAId: string;
  let tenantBId: string;
  let deptAId: string;
  let staffA1Id: string;
  let staffA2Id: string;
  let projA1Id: string;
  let projA2Id: string;
  let staffA2PendingReportId: string;
  let staffA2ApprovedReportId: string;
  let summaryAId: string;
  let notifAId: string;

  async function loginAs(email: string): Promise<string> {
    const res = await request(ctx.app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: STRONG_PASS })
      .expect(200);
    return extractCookie(res);
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetTestDb(ctx.prisma);

    const passwordHash = await bcrypt.hash(STRONG_PASS, 10);

    // Seed SUPER_ADMIN
    await ctx.prisma.user.create({
      data: {
        name: 'Platform Owner',
        email: 'owner@rbac.test',
        passwordHash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    });

    // Seed Tenant A and Tenant B
    const tenantA = await ctx.prisma.tenant.create({
      data: { name: 'بلدية أ', nameEn: 'Municipality A', slug: 'muni-a', planYear: 2025, requireApproval: true },
    });
    const tenantB = await ctx.prisma.tenant.create({
      data: { name: 'بلدية ب', nameEn: 'Municipality B', slug: 'muni-b', planYear: 2025, requireApproval: true },
    });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    const deptA = await ctx.prisma.department.create({
      data: { tenantId: tenantAId, name: 'الهندسة أ', nameEn: 'Engineering A' },
    });
    deptAId = deptA.id;

    await ctx.prisma.department.create({
      data: { tenantId: tenantBId, name: 'الهندسة ب', nameEn: 'Engineering B' },
    });

    const adminA = await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Admin A',
        email: 'admin-a@rbac.test',
        passwordHash,
        role: 'ADMIN',
        status: 'ACTIVE',
        departmentId: deptAId,
      },
    });
    const staffA1 = await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Staff A1',
        email: 'staff-a1@rbac.test',
        passwordHash,
        role: 'STAFF',
        status: 'ACTIVE',
        departmentId: deptAId,
      },
    });
    const staffA2 = await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Staff A2',
        email: 'staff-a2@rbac.test',
        passwordHash,
        role: 'STAFF',
        status: 'ACTIVE',
        departmentId: deptAId,
      },
    });
    staffA1Id = staffA1.id;
    staffA2Id = staffA2.id;

    await ctx.prisma.user.create({
      data: {
        tenantId: tenantBId,
        name: 'Admin B',
        email: 'admin-b@rbac.test',
        passwordHash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });

    // Projects in Tenant A:
    // projA1 assigned to BOTH staffA1 and staffA2; projA2 unassigned to staffA1.
    const projA1 = await ctx.prisma.project.create({
      data: {
        tenantId: tenantAId,
        programName: 'Program A1',
        componentName: 'Assigned Project A1',
        planYear: 2025,
        departmentId: deptAId,
        status: 'IN_PROGRESS',
        completionPercent: 40,
        assignments: { create: [{ userId: staffA1Id }, { userId: staffA2Id }] },
      },
    });
    const projA2 = await ctx.prisma.project.create({
      data: {
        tenantId: tenantAId,
        programName: 'Program A2',
        componentName: 'Unassigned Project A2',
        planYear: 2025,
        departmentId: deptAId,
        status: 'NOT_STARTED',
        completionPercent: 0,
      },
    });
    projA1Id = projA1.id;
    projA2Id = projA2.id;

    // Reports by staffA2 on projA1 (one PENDING, one APPROVED)
    const pendingRep = await ctx.prisma.report.create({
      data: {
        tenantId: tenantAId,
        projectId: projA1Id,
        authorId: staffA2Id,
        status: 'PENDING',
        payload: {
          status: 'IN_PROGRESS',
          completionPercent: 60,
          spentK: 50,
          activities: 'Staff A2 confidential update',
          localContributionK: 20,
          partnerContributionK: 30,
        },
      },
    });
    const approvedRep = await ctx.prisma.report.create({
      data: {
        tenantId: tenantAId,
        projectId: projA1Id,
        authorId: staffA2Id,
        status: 'APPROVED',
        reviewerId: adminA.id,
        reviewedAt: new Date(),
        payload: {
          status: 'IN_PROGRESS',
          completionPercent: 45,
          spentK: 30,
          activities: 'Staff A2 earlier update',
          localContributionK: 10,
          partnerContributionK: 20,
        },
      },
    });
    staffA2PendingReportId = pendingRep.id;
    staffA2ApprovedReportId = approvedRep.id;

    // Summary report & notification & audit log in Tenant A
    const summaryA = await ctx.prisma.summaryReport.create({
      data: {
        tenantId: tenantAId,
        kind: 'CUSTOM',
        periodStart: new Date('2025-01-01T00:00:00Z'),
        periodEnd: new Date('2025-02-01T00:00:00Z'),
        data: { tenant: { name: 'بلدية أ', nameEn: 'Municipality A', planYear: 2025 }, totals: { projects: 2 } },
        createdById: adminA.id,
      },
    });
    summaryAId = summaryA.id;

    const notifA = await ctx.prisma.notification.create({
      data: {
        tenantId: tenantAId,
        userId: adminA.id,
        type: 'PROJECT_STARTED',
        title: 'تنبيه بلدية أ',
        titleEn: 'Tenant A Notification',
      },
    });
    notifAId = notifA.id;

    await ctx.prisma.auditLog.create({
      data: {
        tenantId: tenantAId,
        userId: adminA.id,
        action: 'project.create',
        entityType: 'Project',
        entityId: projA1Id,
        summary: 'Tenant A secret audit entry',
      },
    });

    ownerCookie = await loginAs('owner@rbac.test');
    adminACookie = await loginAs('admin-a@rbac.test');
    staffA1Cookie = await loginAs('staff-a1@rbac.test');
    staffA2Cookie = await loginAs('staff-a2@rbac.test');
    adminBCookie = await loginAs('admin-b@rbac.test');
  });

  afterAll(async () => {
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  describe('Fail-Closed RolesGuard', () => {
    it('throws ForbiddenException("Missing role policy") when route lacks @Public and @Roles', () => {
      const reflector = { getAllAndOverride: jest.fn().mockReturnValue(undefined) } as unknown as Reflector;
      const guard = new RolesGuard(reflector);
      const mockCtx = {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => ({ user: { role: 'ADMIN' } }) }),
      } as unknown as ExecutionContext;

      expect(() => guard.canActivate(mockCtx)).toThrow(ForbiddenException);
      expect(() => guard.canActivate(mockCtx)).toThrow(/Missing role policy/);
    });
  });

  describe('Unauthenticated requests (401)', () => {
    it('rejects unauthenticated access across all protected controllers', async () => {
      const server = ctx.app.getHttpServer();
      const routes = [
        '/auth/me',
        '/platform/stats',
        '/platform/tenants',
        '/audit',
        '/dashboard',
        '/dashboard/calendar',
        '/dashboard/me',
        '/departments',
        '/notifications',
        '/notifications/count',
        '/projects',
        '/projects/export',
        '/reports',
        '/settings',
        '/summaries',
        '/users',
      ];
      for (const path of routes) {
        await request(server).get(path).expect(401);
      }
      await request(server).get(`/projects/${projA1Id}/reports/context`).expect(401);
      await request(server).patch(`/reports/${staffA2PendingReportId}`).send({}).expect(401);
    });
  });

  describe('SUPER_ADMIN role boundaries', () => {
    it('can access platform and self auth endpoints', async () => {
      const server = ctx.app.getHttpServer();
      await request(server).get('/auth/me').set('Cookie', ownerCookie).expect(200);
      await request(server).get('/platform/stats').set('Cookie', ownerCookie).expect(200);
      await request(server).get('/platform/tenants').set('Cookie', ownerCookie).expect(200);
      await request(server).get(`/platform/tenants/${tenantAId}`).set('Cookie', ownerCookie).expect(200);
    });

    it('is blocked (403) from all municipality-scoped endpoints', async () => {
      const server = ctx.app.getHttpServer();
      const tenantRoutes = [
        '/audit',
        '/dashboard',
        '/dashboard/calendar',
        '/dashboard/me',
        '/departments',
        '/notifications',
        '/projects',
        '/projects/export',
        '/reports',
        '/settings',
        '/summaries',
        '/users',
      ];
      for (const path of tenantRoutes) {
        await request(server).get(path).set('Cookie', ownerCookie).expect(403);
      }
      await request(server).get(`/projects/${projA1Id}/reports/context`).set('Cookie', ownerCookie).expect(403);
      await request(server).patch(`/reports/${staffA2PendingReportId}`).set('Cookie', ownerCookie).send({}).expect(403);
    });
  });

  describe('ADMIN (Tenant A) permissions & atomic report approval', () => {
    it('is allowed own tenant endpoints and blocked (403) from platform endpoints', async () => {
      const server = ctx.app.getHttpServer();
      await request(server).get('/platform/stats').set('Cookie', adminACookie).expect(403);
      await request(server).get('/platform/tenants').set('Cookie', adminACookie).expect(403);

      await request(server).get('/auth/me').set('Cookie', adminACookie).expect(200);
      await request(server).get('/dashboard').set('Cookie', adminACookie).expect(200);
      await request(server).get('/dashboard/calendar').set('Cookie', adminACookie).expect(200);
      await request(server).get('/dashboard/me').set('Cookie', adminACookie).expect(200);

      const deps = await request(server).get('/departments').set('Cookie', adminACookie).expect(200);
      expect(deps.body[0]._count).toBeDefined();

      const projs = await request(server).get('/projects').set('Cookie', adminACookie).expect(200);
      expect(projs.body.total).toBe(2);

      const detail = await request(server).get(`/projects/${projA1Id}`).set('Cookie', adminACookie).expect(200);
      expect(detail.body.assignments.some((a: any) => a.user.email === 'staff-a2@rbac.test')).toBe(true);
      expect(detail.body.reports.length).toBeGreaterThanOrEqual(2);

      await request(server).get('/projects/export').set('Cookie', adminACookie).expect(200);
      await request(server).get('/reports').set('Cookie', adminACookie).expect(200);
      await request(server).get('/settings').set('Cookie', adminACookie).expect(200);
      await request(server).get('/summaries').set('Cookie', adminACookie).expect(200);
      await request(server).get('/users').set('Cookie', adminACookie).expect(200);
      await request(server).get('/audit').set('Cookie', adminACookie).expect(200);
      await request(server).get('/notifications').set('Cookie', adminACookie).expect(200);
    });

    it('handles concurrent POST /reports/:id/approve atomically (one 200, one 409)', async () => {
      const server = ctx.app.getHttpServer();
      // Create a fresh pending report to race on
      const freshReport = await ctx.prisma.report.create({
        data: {
          tenantId: tenantAId,
          projectId: projA2Id,
          authorId: staffA2Id,
          status: 'PENDING',
          payload: {
            status: 'IN_PROGRESS',
            completionPercent: 50,
            spentK: 10,
            activities: 'Concurrent approval test',
            localContributionK: 5,
            partnerContributionK: 5,
          },
        },
      });

      const [r1, r2] = await Promise.all([
        request(server).post(`/reports/${freshReport.id}/approve`).set('Cookie', adminACookie).send({ note: 'ok 1' }),
        request(server).post(`/reports/${freshReport.id}/approve`).set('Cookie', adminACookie).send({ note: 'ok 2' }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([200, 409]);
    });
  });

  describe('STAFF (Tenant A) strict least-privilege & intra-tenant isolation', () => {
    it('can read assigned projects without leaking other staff reports or emails, and submit/withdraw own report', async () => {
      const server = ctx.app.getHttpServer();

      // Own profile & dashboard
      await request(server).get('/auth/me').set('Cookie', staffA1Cookie).expect(200);
      await request(server).get('/dashboard/me').set('Cookie', staffA1Cookie).expect(200);
      await request(server).get('/dashboard/calendar').set('Cookie', staffA1Cookie).expect(200);

      // Departments omits _count for STAFF
      const deps = await request(server).get('/departments').set('Cookie', staffA1Cookie).expect(200);
      expect(deps.body.length).toBeGreaterThan(0);
      expect(deps.body[0]._count).toBeUndefined();

      // Projects list shows ONLY assigned projA1 (excludes projA2)
      const list = await request(server).get('/projects').set('Cookie', staffA1Cookie).expect(200);
      expect(list.body.items.map((p: any) => p.id)).toEqual([projA1Id]);

      // GET /projects/:id on assigned project hides staffA2's reports and co-assignee emails!
      const detail = await request(server).get(`/projects/${projA1Id}`).set('Cookie', staffA1Cookie).expect(200);
      expect(detail.body.reports).toEqual([]);
      for (const a of detail.body.assignments) {
        expect(a.user.email).toBeUndefined();
      }

      // Unassigned project returns 404 on read, report context, and report submit
      await request(server).get(`/projects/${projA2Id}`).set('Cookie', staffA1Cookie).expect(404);
      await request(server).get(`/projects/${projA2Id}/reports/context`).set('Cookie', staffA1Cookie).expect(404);
      await request(server)
        .post(`/projects/${projA2Id}/reports`)
        .set('Cookie', staffA1Cookie)
        .send({
          status: 'IN_PROGRESS',
          completionPercent: 20,
          spentK: 10,
          activities: 'Should be rejected',
          localBudgetLine: 'Line 1',
          localContributionK: 5,
          partnerName: 'Partner 1',
          partnerContributionK: 5,
        })
        .expect(404);

      // Report context on assigned project works and does not expose peer emails
      const staffCtx = await request(server)
        .get(`/projects/${projA1Id}/reports/context`)
        .set('Cookie', staffA1Cookie)
        .expect(200);
      expect(staffCtx.body.myPendingReport).toBeNull();
      for (const peer of staffCtx.body.otherUsersUpdates) {
        expect(peer.latestReport?.author?.email).toBeUndefined();
      }

      // Submit own report on assigned project succeeds (201)
      const sub = await request(server)
        .post(`/projects/${projA1Id}/reports`)
        .set('Cookie', staffA1Cookie)
        .send({
          status: 'IN_PROGRESS',
          completionPercent: 55,
          spentK: 25,
          activities: 'Staff A1 field work',
          localBudgetLine: 'Local Budget 2025',
          localContributionK: 10,
          partnerName: 'Partner Org',
          partnerContributionK: 15,
        })
        .expect(201);
      const ownReportId = sub.body.id;

      // Can PATCH own pending report, cannot PATCH other staff's pending or approved report (404)
      await request(server)
        .patch(`/reports/${ownReportId}`)
        .set('Cookie', staffA1Cookie)
        .send({
          editedTabs: ['progress'],
          status: 'IN_PROGRESS',
          completionPercent: 60,
          spentK: 28,
          activities: 'Staff A1 updated field work',
        })
        .expect(200);
      await request(server)
        .patch(`/reports/${staffA2PendingReportId}`)
        .set('Cookie', staffA1Cookie)
        .send({ editedTabs: ['progress'], status: 'IN_PROGRESS', completionPercent: 70, spentK: 55, activities: 'Tamper' })
        .expect(404);
      await request(server)
        .patch(`/reports/${staffA2ApprovedReportId}`)
        .set('Cookie', staffA1Cookie)
        .send({ editedTabs: ['progress'], status: 'IN_PROGRESS', completionPercent: 70, spentK: 55, activities: 'Tamper' })
        .expect(404);

      // GET /reports only shows own report
      const myReports = await request(server).get('/reports').set('Cookie', staffA1Cookie).expect(200);
      expect(myReports.body.map((r: any) => r.id)).toEqual([ownReportId]);

      // Cannot read other staff's report (404)
      await request(server).get(`/reports/${staffA2PendingReportId}`).set('Cookie', staffA1Cookie).expect(404);

      // DELETE /reports/:id on OTHER staff's pending OR approved report returns 404 (no 409 status oracle!)
      await request(server).delete(`/reports/${staffA2PendingReportId}`).set('Cookie', staffA1Cookie).expect(404);
      await request(server).delete(`/reports/${staffA2ApprovedReportId}`).set('Cookie', staffA1Cookie).expect(404);

      // Can withdraw own pending report
      await request(server).delete(`/reports/${ownReportId}`).set('Cookie', staffA1Cookie).expect(200);

      // Notifications work for STAFF
      await request(server).get('/notifications').set('Cookie', staffA1Cookie).expect(200);
      await request(server).get('/notifications/count').set('Cookie', staffA1Cookie).expect(200);
      await request(server).post('/notifications/read-all').set('Cookie', staffA1Cookie).expect(201);
    });

    it('is blocked (403) from all admin-only and platform endpoints', async () => {
      const server = ctx.app.getHttpServer();
      await request(server).get('/platform/stats').set('Cookie', staffA1Cookie).expect(403);
      await request(server).get('/dashboard').set('Cookie', staffA1Cookie).expect(403);
      await request(server).get('/audit').set('Cookie', staffA1Cookie).expect(403);
      await request(server).get('/settings').set('Cookie', staffA1Cookie).expect(403);
      await request(server).patch('/settings').set('Cookie', staffA1Cookie).send({ name: 'Hacked' }).expect(403);
      await request(server).get('/summaries').set('Cookie', staffA1Cookie).expect(403);
      await request(server).get('/users').set('Cookie', staffA1Cookie).expect(403);
      await request(server).get('/projects/export').set('Cookie', staffA1Cookie).expect(403);
      await request(server).get('/projects/import/template').set('Cookie', staffA1Cookie).expect(403);
      await request(server).post('/projects/import').set('Cookie', staffA1Cookie).expect(403);
      await request(server)
        .post('/projects')
        .set('Cookie', staffA1Cookie)
        .send({ programName: 'P', componentName: 'C' })
        .expect(403);
      await request(server).patch(`/projects/${projA1Id}`).set('Cookie', staffA1Cookie).send({ componentName: 'X' }).expect(403);
      await request(server).delete(`/projects/${projA1Id}`).set('Cookie', staffA1Cookie).expect(403);
      await request(server).post('/departments').set('Cookie', staffA1Cookie).send({ name: 'X' }).expect(403);
      await request(server).post(`/reports/${staffA2PendingReportId}/approve`).set('Cookie', staffA1Cookie).send({}).expect(403);
      await request(server)
        .post(`/reports/${staffA2PendingReportId}/reject`)
        .set('Cookie', staffA1Cookie)
        .send({ note: 'nope' })
        .expect(403);
    });
  });

  describe('Cross-Tenant Isolation — ADMIN (Tenant B) vs Tenant A resources', () => {
    it('blocks Tenant B from reading, mutating, or deleting any Tenant A resource', async () => {
      const server = ctx.app.getHttpServer();

      // Projects isolation
      const projListB = await request(server).get('/projects').set('Cookie', adminBCookie).expect(200);
      expect(projListB.body.items).toEqual([]);
      await request(server).get(`/projects/${projA1Id}`).set('Cookie', adminBCookie).expect(404);
      await request(server)
        .patch(`/projects/${projA1Id}`)
        .set('Cookie', adminBCookie)
        .send({ componentName: 'Cross-Tenant Tamper' })
        .expect(404);
      await request(server).delete(`/projects/${projA1Id}`).set('Cookie', adminBCookie).expect(404);

      const bulkDel = await request(server)
        .post('/projects/bulk-delete')
        .set('Cookie', adminBCookie)
        .send({ ids: [projA1Id, projA2Id] })
        .expect(201);
      expect(bulkDel.body).toEqual({ deleted: 0 });
      expect(await ctx.prisma.project.count({ where: { tenantId: tenantAId } })).toBe(2);

      // Reports isolation
      const repListB = await request(server).get('/reports').set('Cookie', adminBCookie).expect(200);
      expect(repListB.body).toEqual([]);
      await request(server).get(`/projects/${projA1Id}/reports/context`).set('Cookie', adminBCookie).expect(404);
      await request(server).get(`/reports/${staffA2PendingReportId}`).set('Cookie', adminBCookie).expect(404);
      await request(server)
        .patch(`/reports/${staffA2PendingReportId}`)
        .set('Cookie', adminBCookie)
        .send({ editedTabs: ['progress'], status: 'IN_PROGRESS', completionPercent: 90, spentK: 1, activities: 'Cross tenant' })
        .expect(404);
      await request(server)
        .post(`/projects/${projA1Id}/reports`)
        .set('Cookie', adminBCookie)
        .send({
          status: 'IN_PROGRESS',
          completionPercent: 99,
          spentK: 1,
          activities: 'Cross tenant',
          localBudgetLine: 'Line',
          localContributionK: 1,
          partnerName: 'Partner',
          partnerContributionK: 1,
        })
        .expect(404);
      await request(server).post(`/reports/${staffA2PendingReportId}/approve`).set('Cookie', adminBCookie).send({}).expect(404);
      await request(server)
        .post(`/reports/${staffA2PendingReportId}/reject`)
        .set('Cookie', adminBCookie)
        .send({ note: 'Cross tenant reject' })
        .expect(404);
      await request(server).delete(`/reports/${staffA2PendingReportId}`).set('Cookie', adminBCookie).expect(404);

      // Departments isolation
      await request(server).patch(`/departments/${deptAId}`).set('Cookie', adminBCookie).send({ name: 'Hijacked' }).expect(404);
      await request(server).delete(`/departments/${deptAId}`).set('Cookie', adminBCookie).expect(404);

      // Users isolation
      const usersB = await request(server).get('/users').set('Cookie', adminBCookie).expect(200);
      expect(usersB.body.every((u: any) => u.email !== 'staff-a1@rbac.test')).toBe(true);
      await request(server).get(`/users/${staffA1Id}`).set('Cookie', adminBCookie).expect(404);
      await request(server).patch(`/users/${staffA1Id}`).set('Cookie', adminBCookie).send({ name: 'Hijacked' }).expect(404);
      await request(server)
        .post(`/users/${staffA1Id}/password`)
        .set('Cookie', adminBCookie)
        .send({ password: 'Str0ng!HijackPass1' })
        .expect(404);
      await request(server).delete(`/users/${staffA1Id}`).set('Cookie', adminBCookie).expect(404);

      // Summaries isolation
      const sumsB = await request(server).get('/summaries').set('Cookie', adminBCookie).expect(200);
      expect(sumsB.body).toEqual([]);
      await request(server).get(`/summaries/${summaryAId}`).set('Cookie', adminBCookie).expect(404);
      await request(server).get(`/summaries/${summaryAId}/export`).set('Cookie', adminBCookie).expect(404);
      await request(server).delete(`/summaries/${summaryAId}`).set('Cookie', adminBCookie).expect(404);

      // Notifications isolation
      const notifsB = await request(server).get('/notifications').set('Cookie', adminBCookie).expect(200);
      expect(notifsB.body).toEqual([]);
      await request(server).post(`/notifications/${notifAId}/read`).set('Cookie', adminBCookie).expect(201);
      const stillUnread = await ctx.prisma.notification.findUniqueOrThrow({ where: { id: notifAId } });
      expect(stillUnread.readAt).toBeNull();

      // Audit logs isolation
      const auditB = await request(server).get('/audit').set('Cookie', adminBCookie).expect(200);
      expect(auditB.body.items.some((a: any) => a.summary?.includes('Tenant A'))).toBe(false);
    });
  });
});
