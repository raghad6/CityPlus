import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { createTestApp, resetTestDb, TestAppContext } from './test-db';

const STRONG_PASS = 'Str0ng!QaFeedback25';

function extractCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const tokenCookie = list.find((c) => c.startsWith('cityplus_token='));
  if (!tokenCookie) throw new Error('Expected cityplus_token cookie');
  return tokenCookie.split(';')[0];
}

describe('City+ QA Feedback Backend Fixes (e2e)', () => {
  let ctx: TestAppContext;
  let tenantId: string;
  let deptEngId: string;
  let deptFinId: string;
  let adminId: string;
  let staffAId: string;
  let staffBId: string;
  let adminCookie: string;
  let staffACookie: string;
  let staffBCookie: string;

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

    const tenant = await ctx.prisma.tenant.create({
      data: {
        name: 'بلدية الاختبار',
        nameEn: 'QA Municipality',
        slug: 'qa-muni',
        planYear: 2025,
        requireApproval: true,
      },
    });
    tenantId = tenant.id;

    const deptEng = await ctx.prisma.department.create({
      data: { tenantId, name: 'دائرة الهندسة', nameEn: 'Engineering' },
    });
    const deptFin = await ctx.prisma.department.create({
      data: { tenantId, name: 'الدائرة المالية', nameEn: 'Finance' },
    });
    deptEngId = deptEng.id;
    deptFinId = deptFin.id;

    const admin = await ctx.prisma.user.create({
      data: {
        tenantId,
        name: 'مدير البلدية',
        email: 'admin@qa.test',
        passwordHash,
        role: 'ADMIN',
        status: 'ACTIVE',
        departmentId: deptEngId,
      },
    });
    const staffA = await ctx.prisma.user.create({
      data: {
        tenantId,
        name: 'المهندس أحمد',
        email: 'staff-a@qa.test',
        passwordHash,
        role: 'STAFF',
        status: 'ACTIVE',
        departmentId: deptEngId,
      },
    });
    const staffB = await ctx.prisma.user.create({
      data: {
        tenantId,
        name: 'المحاسب سامي',
        email: 'staff-b@qa.test',
        passwordHash,
        role: 'STAFF',
        status: 'ACTIVE',
        departmentId: deptFinId,
      },
    });
    adminId = admin.id;
    staffAId = staffA.id;
    staffBId = staffB.id;

    adminCookie = await loginAs('admin@qa.test');
    staffACookie = await loginAs('staff-a@qa.test');
    staffBCookie = await loginAs('staff-b@qa.test');
  });

  afterAll(async () => {
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('Issue 8: requires departmentId on POST /projects and rejects duplicate componentName or componentNumber (409)', async () => {
    const server = ctx.app.getHttpServer();

    // Missing departmentId -> 400 DEPARTMENT_REQUIRED
    const missingDept = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج البنية التحتية',
        componentName: 'تعبيد الشارع الرئيسي',
        componentNumber: '1.10',
      })
      .expect(400);
    expect(missingDept.body.code).toBe('DEPARTMENT_REQUIRED');
    expect(missingDept.body.fields).toEqual(['departmentId']);

    // Valid creation succeeds
    const created = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج البنية التحتية',
        componentName: 'تعبيد الشارع الرئيسي',
        componentNumber: '1.10',
        departmentId: deptEngId,
      })
      .expect(201);
    const existingId = created.body.id;

    // Duplicate componentName (case-insensitive / trimmed) -> 409 DUPLICATE_PROJECT
    const dupName = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج آخر',
        componentName: '  تعبيد الشارع الرئيسي  ',
        componentNumber: '1.99',
        departmentId: deptEngId,
      })
      .expect(409);
    expect(dupName.body.code).toBe('DUPLICATE_PROJECT');
    expect(dupName.body.existingId).toBe(existingId);

    // Duplicate componentNumber -> 409 DUPLICATE_PROJECT
    const dupNum = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج آخر',
        componentName: 'مشروع مختلف تماماً',
        componentNumber: '1.10',
        departmentId: deptEngId,
      })
      .expect(409);
    expect(dupNum.body.code).toBe('DUPLICATE_PROJECT');
    expect(dupNum.body.existingId).toBe(existingId);
  });

  it('Issue 4: GET /projects?departmentId=unassigned returns only projects with departmentId === null', async () => {
    const server = ctx.app.getHttpServer();

    // Seed a legacy/imported unassigned project directly in DB
    const unassigned = await ctx.prisma.project.create({
      data: {
        tenantId,
        programName: 'برنامج قديم',
        componentName: 'مشروع غير مصنف لدائرة',
        planYear: 2025,
        departmentId: null,
      },
    });

    const res = await request(server)
      .get('/projects?departmentId=unassigned')
      .set('Cookie', adminCookie)
      .expect(200);

    expect(res.body.items.length).toBeGreaterThanOrEqual(1);
    expect(res.body.items.every((p: any) => p.departmentId === null)).toBe(true);
    expect(res.body.items.some((p: any) => p.id === unassigned.id)).toBe(true);
  });

  it('Issue 7: rejects inconsistent status and completionPercent on project create/update and reports', async () => {
    const server = ctx.app.getHttpServer();

    // NOT_STARTED with completionPercent: 100 -> 400 STATUS_PROGRESS_MISMATCH
    const r1 = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج الصيانة',
        componentName: 'صيانة خزان 1',
        departmentId: deptEngId,
        status: 'NOT_STARTED',
        completionPercent: 100,
      })
      .expect(400);
    expect(r1.body.code).toBe('STATUS_PROGRESS_MISMATCH');
    expect(r1.body.field).toBe('completionPercent');

    // COMPLETED with completionPercent: 50 -> 400 STATUS_PROGRESS_MISMATCH
    const r2 = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج الصيانة',
        componentName: 'صيانة خزان 2',
        departmentId: deptEngId,
        status: 'COMPLETED',
        completionPercent: 50,
      })
      .expect(400);
    expect(r2.body.code).toBe('STATUS_PROGRESS_MISMATCH');
    expect(r2.body.field).toBe('completionPercent');

    // IN_PROGRESS with completionPercent: 100 -> 400 STATUS_PROGRESS_MISMATCH
    const r3 = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج الصيانة',
        componentName: 'صيانة خزان 3',
        departmentId: deptEngId,
        status: 'IN_PROGRESS',
        completionPercent: 100,
      })
      .expect(400);
    expect(r3.body.code).toBe('STATUS_PROGRESS_MISMATCH');
    expect(r3.body.field).toBe('status');

    // Create valid project and verify report submit also enforces status/progress consistency
    const proj = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج الصيانة',
        componentName: 'صيانة خزان سليم',
        departmentId: deptEngId,
        assigneeIds: [staffAId],
      })
      .expect(201);

    const r4 = await request(server)
      .post(`/projects/${proj.body.id}/reports`)
      .set('Cookie', staffACookie)
      .send({
        editedTabs: ['progress'],
        status: 'NOT_STARTED',
        completionPercent: 40,
        spentK: 0,
        activities: 'نشاط مبدئي',
        nonExecutionReasons: 'بانتظار الطرح',
      })
      .expect(400);
    expect(r4.body.code).toBe('STATUS_PROGRESS_MISMATCH');
  });

  it('Issue 14: rejects positive localContributionK without localBudgetLine and positive partnerContributionK without partnerName', async () => {
    const server = ctx.app.getHttpServer();

    const r1 = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج التمويل',
        componentName: 'مشروع تمويل ناقص',
        departmentId: deptEngId,
        localContributionK: 50,
        partnerContributionK: 25,
      })
      .expect(400);
    expect(r1.body.code).toBe('FUNDING_ENTITY_REQUIRED');
    expect(r1.body.fields).toEqual(expect.arrayContaining(['localBudgetLine', 'partnerName']));

    // Valid project with zero contributions needs no budget line/partner name
    const proj = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج التمويل',
        componentName: 'مشروع تمويل سليم',
        departmentId: deptEngId,
        localContributionK: 0,
        partnerContributionK: 0,
        assigneeIds: [staffAId],
      })
      .expect(201);

    // Report funding tab validation
    const r2 = await request(server)
      .post(`/projects/${proj.body.id}/reports`)
      .set('Cookie', staffACookie)
      .send({
        editedTabs: ['funding'],
        localContributionK: 20,
        partnerContributionK: 0,
      })
      .expect(400);
    expect(r2.body.code).toBe('FUNDING_ENTITY_REQUIRED');
    expect(r2.body.fields).toEqual(['localBudgetLine']);
  });

  it('Issues 2, 11, 3, 25, 21: tab-scoped save does not require or overwrite untouched tabs, updates pending in-place, PATCH /reports/:id works, and notifies active admins', async () => {
    const server = ctx.app.getHttpServer();

    const projRes = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج المياه',
        componentName: 'تحديث شبكة المياه المركزية',
        componentNumber: '2.1',
        departmentId: deptEngId,
        totalCostK: 200,
        yearCostK: 100,
        startDate: '2025-01-01T00:00:00.000Z',
        dueDate: '2025-12-31T00:00:00.000Z',
        localBudgetLine: 'بند المياه الأساسي',
        localContributionK: 80,
        partnerName: 'سلطة المياه',
        partnerContributionK: 20,
        assigneeIds: [staffAId, staffBId],
      })
      .expect(201);
    const projectId: string = projRes.body.id;

    // Clear existing notifications for admin
    await ctx.prisma.notification.deleteMany({ where: { tenantId, userId: adminId } });

    // Staff A submits ONLY progress tab (no funding fields required!)
    const submit1 = await request(server)
      .post(`/projects/${projectId}/reports`)
      .set('Cookie', staffACookie)
      .send({
        editedTabs: ['progress'],
        status: 'IN_PROGRESS',
        completionPercent: 35,
        spentK: 30,
        activities: 'حفر وتمديد الخط الرئيسي',
      })
      .expect(201);
    expect(submit1.body.status).toBe('PENDING');
    expect(submit1.body.editedTabs).toEqual(['progress']);
    expect(submit1.body.version).toBe(1);
    const reportId = submit1.body.id;

    // Issue 21: Admin received REPORT_SUBMITTED notification linking to /admin/reports/:id
    const adminNotifs = await request(server)
      .get('/notifications')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(adminNotifs.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'REPORT_SUBMITTED',
          link: `/admin/reports/${reportId}`,
        }),
      ]),
    );

    // Issue 3 & 25: Context returns myPendingReport
    const ctx1 = await request(server)
      .get(`/projects/${projectId}/reports/context`)
      .set('Cookie', staffACookie)
      .expect(200);
    expect(ctx1.body.myPendingReport?.id).toBe(reportId);
    expect(ctx1.body.lastReportAt).toBeTruthy();

    // Resubmitting while pending updates IN-PLACE (same ID, zero duplicate pending reports)
    const submit2 = await request(server)
      .post(`/projects/${projectId}/reports`)
      .set('Cookie', staffACookie)
      .send({
        editedTabs: ['progress'],
        status: 'IN_PROGRESS',
        completionPercent: 45,
        spentK: 35,
        activities: 'تحديث: تم إنجاز 45% من الحفر',
      })
      .expect(201);
    expect(submit2.body.id).toBe(reportId);
    expect(submit2.body.payload.completionPercent).toBe(45);

    const pendingCount = await ctx.prisma.report.count({
      where: { tenantId, projectId, authorId: staffAId, status: 'PENDING' },
    });
    expect(pendingCount).toBe(1);

    // PATCH /reports/:id updates pending report in place (adding evaluation tab)
    const patched = await request(server)
      .patch(`/reports/${reportId}`)
      .set('Cookie', staffACookie)
      .send({
        editedTabs: ['evaluation'],
        achievementLevel: 'GOOD',
        kpiName: 'طول الخط الممدد',
        kpiTarget: '1000م',
        kpiActual: '450م',
      })
      .expect(200);
    expect(patched.body.id).toBe(reportId);
    expect(patched.body.editedTabs).toEqual(expect.arrayContaining(['progress', 'evaluation']));
    expect(patched.body.payload.completionPercent).toBe(45);
    expect(patched.body.payload.kpiActual).toBe('450م');

    // Approve report -> updates progress & evaluation, NEVER overwrites funding fields!
    await request(server)
      .post(`/reports/${reportId}/approve`)
      .set('Cookie', adminCookie)
      .send({ note: 'معتمد' })
      .expect(200);

    const afterApprove = await request(server)
      .get(`/projects/${projectId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(afterApprove.body.completionPercent).toBe(45);
    expect(afterApprove.body.achievementLevel).toBe('GOOD');
    expect(afterApprove.body.localBudgetLine).toBe('بند المياه الأساسي');
    expect(Number(afterApprove.body.localContributionK)).toBe(80);
    expect(afterApprove.body.partnerName).toBe('سلطة المياه');
    expect(Number(afterApprove.body.partnerContributionK)).toBe(20);
  });

  it('Issues 3b & 13: shared project multi-user updates, conflict detection, non-destructive approval, version chain & historyByAuthor', async () => {
    const server = ctx.app.getHttpServer();

    const projRes = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج الكهرباء',
        componentName: 'إنارة الأحياء الشرقية',
        componentNumber: '3.1',
        departmentId: deptEngId,
        totalCostK: 150,
        yearCostK: 75,
        startDate: '2025-02-01T00:00:00.000Z',
        dueDate: '2025-11-30T00:00:00.000Z',
        assigneeIds: [staffAId, staffBId],
      })
      .expect(201);
    const projectId: string = projRes.body.id;

    // Staff A submits progress tab (v1)
    const repA1 = await request(server)
      .post(`/projects/${projectId}/reports`)
      .set('Cookie', staffACookie)
      .send({
        editedTabs: ['progress'],
        status: 'IN_PROGRESS',
        completionPercent: 50,
        spentK: 40,
        activities: 'تركيب الأعمدة والكوابل',
      })
      .expect(201);
    expect(repA1.body.version).toBe(1);

    // Staff B submits funding tab on the same project
    const repB1 = await request(server)
      .post(`/projects/${projectId}/reports`)
      .set('Cookie', staffBCookie)
      .send({
        editedTabs: ['funding'],
        localBudgetLine: 'بند الإنارة 2025',
        localContributionK: 40,
        partnerName: 'شركة الكهرباء',
        partnerContributionK: 35,
      })
      .expect(201);
    expect(repB1.body.version).toBe(1);

    // Both staff see each other's updates in context & hasConflict === true
    const ctxA = await request(server)
      .get(`/projects/${projectId}/reports/context`)
      .set('Cookie', staffACookie)
      .expect(200);
    expect(ctxA.body.hasConflict).toBe(true);
    expect(ctxA.body.otherUsersUpdates).toHaveLength(1);
    expect(ctxA.body.otherUsersUpdates[0].authorId).toBe(staffBId);
    expect(ctxA.body.otherUsersUpdates[0].hasPending).toBe(true);
    expect(ctxA.body.otherUsersUpdates[0].latestReport.author?.email).toBeUndefined();

    // GET /reports shows hasConflict: true for admin
    const listRes = await request(server)
      .get(`/reports?projectId=${projectId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(listRes.body).toHaveLength(2);
    expect(listRes.body.every((r: any) => r.hasConflict === true && r.pendingCountForProject === 2)).toBe(true);

    // GET /reports/:id shows peerReports & hasConflict for admin
    const repDetailA = await request(server)
      .get(`/reports/${repA1.body.id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(repDetailA.body.hasConflict).toBe(true);
    expect(repDetailA.body.peerReports).toHaveLength(1);
    expect(repDetailA.body.peerReports[0].authorId).toBe(staffBId);

    // Approving Staff A's report preserves Staff B's pending report & untouched funding fields
    await request(server)
      .post(`/reports/${repA1.body.id}/approve`)
      .set('Cookie', adminCookie)
      .send({ note: 'اعتماد تقرير أحمد' })
      .expect(200);

    const stillPendingB = await ctx.prisma.report.findUniqueOrThrow({ where: { id: repB1.body.id } });
    expect(stillPendingB.status).toBe('PENDING');

    // Approving Staff B's funding report applies funding without wiping Staff A's progress
    await request(server)
      .post(`/reports/${repB1.body.id}/approve`)
      .set('Cookie', adminCookie)
      .send({ note: 'اعتماد تقرير سامي' })
      .expect(200);

    const projAfterBoth = await request(server)
      .get(`/projects/${projectId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(projAfterBoth.body.completionPercent).toBe(50);
    expect(Number(projAfterBoth.body.localContributionK)).toBe(40);
    expect(projAfterBoth.body.peerUpdates).toHaveLength(2);

    // Staff A submits a second report -> version 2, supersedesId points to v1
    const repA2 = await request(server)
      .post(`/projects/${projectId}/reports`)
      .set('Cookie', staffACookie)
      .send({
        editedTabs: ['progress'],
        status: 'IN_PROGRESS',
        completionPercent: 75,
        spentK: 60,
        activities: 'استكمال تركيب المصابيح',
      })
      .expect(201);
    expect(repA2.body.version).toBe(2);
    expect(repA2.body.supersedesId).toBe(repA1.body.id);

    // Admin context shows full historyByAuthor across both authors
    const adminCtx = await request(server)
      .get(`/projects/${projectId}/reports/context`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(adminCtx.body.historyByAuthor).toHaveLength(2);
    const groupA = adminCtx.body.historyByAuthor.find((g: any) => g.authorId === staffAId);
    expect(groupA.versions.map((v: any) => v.version)).toEqual([2, 1]);
  });

  it('Issue 9: Admin can update Tab 1 info atomically via POST /projects/:id/reports while Staff Tab 1 fields are ignored', async () => {
    const server = ctx.app.getHttpServer();

    const projRes = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج التعليم',
        componentName: 'تأهيل مكتبة البلدية',
        componentNumber: '4.1',
        departmentId: deptEngId,
        assigneeIds: [staffAId],
      })
      .expect(201);
    const projectId: string = projRes.body.id;

    // Staff attempts to send Tab 1 fields along with progress -> Tab 1 ignored, project info untouched
    const staffAttempt = await request(server)
      .post(`/projects/${projectId}/reports`)
      .set('Cookie', staffACookie)
      .send({
        editedTabs: ['info', 'progress'],
        componentName: 'اسم مخترق من موظف',
        totalCostK: 99999,
        status: 'IN_PROGRESS',
        completionPercent: 20,
        spentK: 10,
        activities: 'بدء التأهيل',
      })
      .expect(201);
    expect(staffAttempt.body.editedTabs).toEqual(['progress']);
    expect(staffAttempt.body.payload.componentName).toBeUndefined();

    const afterStaff = await ctx.prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(afterStaff.componentName).toBe('تأهيل مكتبة البلدية');
    expect(afterStaff.totalCostK).toBeNull();

    // Admin updates Tab 1 info + Tab 2 progress atomically
    const adminUpdate = await request(server)
      .post(`/projects/${projectId}/reports`)
      .set('Cookie', adminCookie)
      .send({
        editedTabs: ['info', 'progress'],
        componentName: 'تأهيل وتوسعة مكتبة البلدية',
        totalCostK: 300,
        yearCostK: 120,
        departmentId: deptFinId,
        status: 'IN_PROGRESS',
        completionPercent: 30,
        spentK: 25,
        activities: 'تحديث إداري وميداني',
      })
      .expect(201);
    expect(adminUpdate.body.status).toBe('APPROVED');

    const afterAdmin = await ctx.prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(afterAdmin.componentName).toBe('تأهيل وتوسعة مكتبة البلدية');
    expect(Number(afterAdmin.totalCostK)).toBe(300);
    expect(afterAdmin.departmentId).toBe(deptFinId);
    expect(afterAdmin.completionPercent).toBe(30);
  });

  it('Issues 12 & 26: warnings surface COMPLETED_LOW_ACHIEVEMENT, COMPLETED_NO_REPORTS, and INCOMPLETE_PROJECT_INFO', async () => {
    const server = ctx.app.getHttpServer();

    // Create a completed project with WEAK achievement, no reports, and missing metadata (componentNumber, costs, dates)
    const projRes = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج الخدمات',
        componentName: 'مشروع تحذيرات الجودة',
        departmentId: deptEngId,
        status: 'COMPLETED',
        completionPercent: 100,
        achievementLevel: 'WEAK',
      })
      .expect(201);

    const detail = await request(server)
      .get(`/projects/${projRes.body.id}`)
      .set('Cookie', adminCookie)
      .expect(200);

    const warningCodes = detail.body.warnings.map((w: any) => w.code);
    expect(warningCodes).toEqual(
      expect.arrayContaining([
        'COMPLETED_LOW_ACHIEVEMENT',
        'COMPLETED_NO_REPORTS',
        'INCOMPLETE_PROJECT_INFO',
      ]),
    );
    const incomplete = detail.body.warnings.find((w: any) => w.code === 'INCOMPLETE_PROJECT_INFO');
    expect(incomplete.fields).toEqual(
      expect.arrayContaining(['componentNumber', 'totalCostK', 'yearCostK', 'startDate', 'dueDate']),
    );
  });

  it('Issue 20: deleting a user preserves all their reports with authorId: null and snapshot authorName & authorDepartment', async () => {
    const server = ctx.app.getHttpServer();
    const passwordHash = await bcrypt.hash(STRONG_PASS, 10);

    const tempStaff = await ctx.prisma.user.create({
      data: {
        tenantId,
        name: 'الموظف المؤقت خالد',
        email: 'temp-staff@qa.test',
        passwordHash,
        role: 'STAFF',
        status: 'ACTIVE',
        departmentId: deptEngId,
      },
    });
    const tempCookie = await loginAs('temp-staff@qa.test');

    const projRes = await request(server)
      .post('/projects')
      .set('Cookie', adminCookie)
      .send({
        programName: 'برنامج التراث',
        componentName: 'ترميم المبنى التاريخي',
        componentNumber: '5.1',
        departmentId: deptEngId,
        assigneeIds: [tempStaff.id],
      })
      .expect(201);

    const repRes = await request(server)
      .post(`/projects/${projRes.body.id}/reports`)
      .set('Cookie', tempCookie)
      .send({
        editedTabs: ['progress'],
        status: 'IN_PROGRESS',
        completionPercent: 40,
        spentK: 15,
        activities: 'أعمال ترميم الواجهة الحجرية',
      })
      .expect(201);
    const preservedReportId: string = repRes.body.id;

    // Admin deletes tempStaff
    await request(server)
      .delete(`/users/${tempStaff.id}`)
      .set('Cookie', adminCookie)
      .expect(200);

    // Report MUST still exist with authorId: null and preserved snapshot metadata!
    const preserved = await ctx.prisma.report.findUnique({ where: { id: preservedReportId } });
    expect(preserved).not.toBeNull();
    expect(preserved!.authorId).toBeNull();
    expect(preserved!.authorName).toBe('الموظف المؤقت خالد');
    expect(preserved!.authorDepartment).toBe('دائرة الهندسة');
    expect(preserved!.authorDepartmentEn).toBe('Engineering');

    // Admin can still read the report and project context without errors
    const repGet = await request(server)
      .get(`/reports/${preservedReportId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(repGet.body.authorName).toBe('الموظف المؤقت خالد');

    const projCtx = await request(server)
      .get(`/projects/${projRes.body.id}/reports/context`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(projCtx.body.otherUsersUpdates[0].isDeletedUser).toBe(true);
    expect(projCtx.body.otherUsersUpdates[0].authorName).toBe('الموظف المؤقت خالد');
    expect(projCtx.body.otherUsersUpdates[0].authorDepartment).toBe('دائرة الهندسة');
  });
});
