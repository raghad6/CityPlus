import * as bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import request from 'supertest';
import {
  buildCleanSimpleWorkbook,
  buildSyntheticDuraWorkbook,
  SYNTHETIC_DEPARTMENTS,
  SYNTHETIC_DURA_EXPECTED,
} from './fixtures/dura-synthetic';
import { createTestApp, resetTestDb, TestAppContext } from './test-db';

const STRONG_PASS = 'Str0ng!ExcelPass1';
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

describe('Dura Excel Dry-Run, ImportJob & Validation Reports — Item 2.3 (e2e)', () => {
  let ctx: TestAppContext;
  let tenantAId: string;
  let tenantBId: string;
  let adminACookie: string;
  let staffACookie: string;
  let adminBCookie: string;
  let duraWorkbook: Buffer;
  let dryRunResult: any;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetTestDb(ctx.prisma);

    duraWorkbook = await buildSyntheticDuraWorkbook();
    const hash = await bcrypt.hash(STRONG_PASS, 10);

    const tenantA = await ctx.prisma.tenant.create({
      data: { name: 'بلدية نموذجية أ', nameEn: 'Synthetic Municipality A', slug: 'muni-excel-a', planYear: 2025 },
    });
    const tenantB = await ctx.prisma.tenant.create({
      data: { name: 'بلدية نموذجية ب', nameEn: 'Synthetic Municipality B', slug: 'muni-excel-b', planYear: 2025 },
    });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    for (const dept of SYNTHETIC_DEPARTMENTS) {
      await ctx.prisma.department.create({
        data: { tenantId: tenantAId, name: dept.name, nameEn: dept.nameEn },
      });
    }

    await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Admin A',
        email: 'admin-a@excel.test',
        passwordHash: hash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });
    await ctx.prisma.user.create({
      data: {
        tenantId: tenantAId,
        name: 'Staff A',
        email: 'staff-a@excel.test',
        passwordHash: hash,
        role: 'STAFF',
        status: 'ACTIVE',
      },
    });
    await ctx.prisma.user.create({
      data: {
        tenantId: tenantBId,
        name: 'Admin B',
        email: 'admin-b@excel.test',
        passwordHash: hash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });

    const login = async (email: string) => {
      const res = await request(ctx.app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: STRONG_PASS })
        .expect(200);
      return extractCookie(res);
    };

    adminACookie = await login('admin-a@excel.test');
    staffACookie = await login('staff-a@excel.test');
    adminBCookie = await login('admin-b@excel.test');
  });

  afterAll(async () => {
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('POST /projects/import?dryRun=true validates 40-row Arabic workbook, reconciles counts, persists ImportJob, writes 0 projects, and serves XLSX & JSON reports', async () => {
    const server = ctx.app.getHttpServer();

    const res = await request(server)
      .post('/projects/import?dryRun=true')
      .set('Cookie', adminACookie)
      .attach('file', duraWorkbook, { filename: 'dura-plan-2025.xlsx', contentType: XLSX_MIME })
      .expect(201);

    dryRunResult = res.body;

    expect(dryRunResult.dryRun).toBe(true);
    expect(typeof dryRunResult.jobId).toBe('string');
    expect(dryRunResult.headerRow).toBe(SYNTHETIC_DURA_EXPECTED.headerRow);
    expect(dryRunResult.totalRows).toBe(SYNTHETIC_DURA_EXPECTED.totalRows);
    expect(dryRunResult.totalRows).toBeGreaterThanOrEqual(40);
    expect(dryRunResult.created).toBe(SYNTHETIC_DURA_EXPECTED.created);
    expect(dryRunResult.updated).toBe(SYNTHETIC_DURA_EXPECTED.updated);
    expect(dryRunResult.unchanged).toBe(SYNTHETIC_DURA_EXPECTED.unchanged);
    expect(dryRunResult.skippedTotals).toBe(SYNTHETIC_DURA_EXPECTED.skippedTotals);
    expect(dryRunResult.rejected).toBe(SYNTHETIC_DURA_EXPECTED.rejected);
    expect(dryRunResult.warningCount).toBeGreaterThanOrEqual(SYNTHETIC_DURA_EXPECTED.minWarnings);

    // Strict reconciliation invariant
    expect(
      dryRunResult.created +
        dryRunResult.updated +
        dryRunResult.unchanged +
        dryRunResult.skippedTotals +
        dryRunResult.rejected,
    ).toBe(dryRunResult.totalRows);

    // Ignored column detected
    expect(dryRunResult.ignored).toContain(SYNTHETIC_DURA_EXPECTED.ignoredColumn);

    // Structured issue codes verified
    const issueCodes = dryRunResult.issues.map((i: any) => i.code);
    expect(issueCodes).toContain('MISSING_PROJECT_NAME');
    expect(issueCodes).toContain('UNKNOWN_DEPARTMENT');
    expect(issueCodes).toContain('UNKNOWN_EXTRA_DEPARTMENT');
    expect(issueCodes).toContain('UNKNOWN_STATUS');
    expect(issueCodes).toContain('UNKNOWN_LEVEL');
    expect(issueCodes).toContain('INVALID_DATE');
    expect(issueCodes).toContain('PERCENT_OUT_OF_RANGE');

    // Backwards-compatible errors array mirrors issues
    expect(dryRunResult.errors).toHaveLength(dryRunResult.issues.length);

    // ZERO projects written to PostgreSQL during dry-run
    const projectCount = await ctx.prisma.project.count({ where: { tenantId: tenantAId } });
    expect(projectCount).toBe(0);

    // AuditLog recorded dry-run import job
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { tenantId: tenantAId, action: 'project.import_dry_run', entityType: 'ImportJob', entityId: dryRunResult.jobId },
    });
    expect(audit).not.toBeNull();

    // GET /projects/import/jobs lists the job
    const jobsListRes = await request(server)
      .get('/projects/import/jobs')
      .set('Cookie', adminACookie)
      .expect(200);
    expect(Array.isArray(jobsListRes.body)).toBe(true);
    expect(jobsListRes.body).toHaveLength(1);
    expect(jobsListRes.body[0].id).toBe(dryRunResult.jobId);
    expect(jobsListRes.body[0].dryRun).toBe(true);
    expect(jobsListRes.body[0].fileName).toBe('dura-plan-2025.xlsx');
    expect(jobsListRes.body[0].user?.email).toBe('admin-a@excel.test');

    // GET /projects/import/jobs/:id returns full job details
    const jobDetailRes = await request(server)
      .get(`/projects/import/jobs/${dryRunResult.jobId}`)
      .set('Cookie', adminACookie)
      .expect(200);
    expect(jobDetailRes.body.id).toBe(dryRunResult.jobId);
    expect(jobDetailRes.body.totalRows).toBe(dryRunResult.totalRows);
    expect(jobDetailRes.body.issues).toHaveLength(dryRunResult.issues.length);

    // Download JSON validation report
    const jsonReportRes = await request(server)
      .get(`/projects/import/jobs/${dryRunResult.jobId}/report?format=json`)
      .set('Cookie', adminACookie)
      .expect(200);
    expect(jsonReportRes.headers['content-disposition']).toContain(`import-validation-report-${dryRunResult.jobId}.json`);
    const jsonReport = typeof jsonReportRes.body === 'object' && Object.keys(jsonReportRes.body).length
      ? jsonReportRes.body
      : JSON.parse(jsonReportRes.text);
    expect(jsonReport.jobId).toBe(dryRunResult.jobId);
    expect(jsonReport.reconciliationPassed).toBe(true);
    expect(jsonReport.totalRows).toBe(dryRunResult.totalRows);
    expect(jsonReport.issues).toHaveLength(dryRunResult.issues.length);

    // Download XLSX validation report & parse with ExcelJS
    const xlsxReportRes = await request(server)
      .get(`/projects/import/jobs/${dryRunResult.jobId}/report?format=xlsx`)
      .set('Cookie', adminACookie)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect(xlsxReportRes.headers['content-type']).toContain(XLSX_MIME);
    expect(xlsxReportRes.headers['content-disposition']).toContain(`import-validation-report-${dryRunResult.jobId}.xlsx`);
    const reportBuf: Buffer = xlsxReportRes.body;
    expect(reportBuf.subarray(0, 2).toString('utf8')).toBe('PK');

    const reportWb = new ExcelJS.Workbook();
    await reportWb.xlsx.load(reportBuf as any);
    const sheetNames = reportWb.worksheets.map((w) => w.name);
    expect(sheetNames).toEqual(['ملخص الاستيراد', 'الأعمدة المطابقة', 'الملاحظات والأخطاء']);

    // Verify reconciliation PASS appears in sheet 1
    const summarySheet = reportWb.getWorksheet('ملخص الاستيراد')!;
    const summaryValues: string[] = [];
    summarySheet.eachRow((r) => {
      summaryValues.push(String(r.getCell(2).value ?? ''));
    });
    expect(summaryValues).toContain('PASS');

    // Verify sheet 3 contains all issues (+ 1 header row)
    const issuesSheet = reportWb.getWorksheet('الملاحظات والأخطاء')!;
    expect(issuesSheet.rowCount).toBe(dryRunResult.issues.length + 1);
  });

  it('POST /projects/import (live run) produces identical counts to dry-run and writes exact projects to PostgreSQL', async () => {
    const server = ctx.app.getHttpServer();

    const liveRes = await request(server)
      .post('/projects/import')
      .set('Cookie', adminACookie)
      .attach('file', duraWorkbook, { filename: 'dura-plan-2025.xlsx', contentType: XLSX_MIME })
      .expect(201);

    const live = liveRes.body;
    expect(live.dryRun).toBe(false);
    expect(live.jobId).not.toBe(dryRunResult.jobId);
    expect(live.totalRows).toBe(dryRunResult.totalRows);
    expect(live.created).toBe(dryRunResult.created);
    expect(live.updated).toBe(dryRunResult.updated);
    expect(live.unchanged).toBe(dryRunResult.unchanged);
    expect(live.skippedTotals).toBe(dryRunResult.skippedTotals);
    expect(live.rejected).toBe(dryRunResult.rejected);
    expect(live.warningCount).toBe(dryRunResult.warningCount);
    expect(live.created + live.updated + live.unchanged + live.skippedTotals + live.rejected).toBe(live.totalRows);

    // PostgreSQL project count matches created
    const projectCount = await ctx.prisma.project.count({ where: { tenantId: tenantAId } });
    expect(projectCount).toBe(live.created);

    // Verify within-file updates were persisted
    const p11 = await ctx.prisma.project.findFirstOrThrow({
      where: { tenantId: tenantAId, componentNumber: '1.1' },
    });
    expect(p11.completionPercent).toBe(65);
    expect(Number(p11.spentK)).toBe(30);

    const p22 = await ctx.prisma.project.findFirstOrThrow({
      where: { tenantId: tenantAId, componentNumber: '2.2' },
    });
    expect(p22.completionPercent).toBe(80);
    expect(Number(p22.spentK)).toBe(40);

    // Verify out-of-range completionPercent was clamped to 100
    const pWarn = await ctx.prisma.project.findFirstOrThrow({
      where: { tenantId: tenantAId, componentNumber: '4.35' },
    });
    expect(pWarn.completionPercent).toBe(100);

    // AuditLog recorded live import
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { tenantId: tenantAId, action: 'project.import', entityType: 'ImportJob', entityId: live.jobId },
    });
    expect(audit).not.toBeNull();
  });

  it('re-importing is idempotent (0 new rows, DB count unchanged; clean workbook yields created=0, updated=0)', async () => {
    const server = ctx.app.getHttpServer();
    const countBefore = await ctx.prisma.project.count({ where: { tenantId: tenantAId } });

    // Re-import 40-row workbook: created === 0 and DB count unchanged
    const rerunRes = await request(server)
      .post('/projects/import')
      .set('Cookie', adminACookie)
      .attach('file', duraWorkbook, { filename: 'dura-plan-2025-rerun.xlsx', contentType: XLSX_MIME })
      .expect(201);

    expect(rerunRes.body.created).toBe(0);
    expect(rerunRes.body.skippedTotals).toBe(SYNTHETIC_DURA_EXPECTED.skippedTotals);
    expect(rerunRes.body.rejected).toBe(SYNTHETIC_DURA_EXPECTED.rejected);
    expect(
      rerunRes.body.created +
        rerunRes.body.updated +
        rerunRes.body.unchanged +
        rerunRes.body.skippedTotals +
        rerunRes.body.rejected,
    ).toBe(rerunRes.body.totalRows);

    const countAfter = await ctx.prisma.project.count({ where: { tenantId: tenantAId } });
    expect(countAfter).toBe(countBefore);

    // Clean workbook without within-file duplicates: 1st run creates 2, 2nd run yields created=0, updated=0, unchanged=2
    const cleanBuf = await buildCleanSimpleWorkbook();
    const cleanRun1 = await request(server)
      .post('/projects/import')
      .set('Cookie', adminACookie)
      .attach('file', cleanBuf, { filename: 'clean.xlsx', contentType: XLSX_MIME })
      .expect(201);
    expect(cleanRun1.body.created).toBe(2);
    expect(cleanRun1.body.updated).toBe(0);
    expect(cleanRun1.body.unchanged).toBe(0);

    const cleanRun2 = await request(server)
      .post('/projects/import')
      .set('Cookie', adminACookie)
      .attach('file', cleanBuf, { filename: 'clean.xlsx', contentType: XLSX_MIME })
      .expect(201);
    expect(cleanRun2.body.created).toBe(0);
    expect(cleanRun2.body.updated).toBe(0);
    expect(cleanRun2.body.unchanged).toBe(2);
  });

  it('enforces ADMIN-only RBAC and strict cross-tenant isolation on import & import job endpoints', async () => {
    const server = ctx.app.getHttpServer();

    // STAFF gets 403 on all import endpoints
    await request(server)
      .post('/projects/import?dryRun=true')
      .set('Cookie', staffACookie)
      .attach('file', duraWorkbook, { filename: 'dura.xlsx', contentType: XLSX_MIME })
      .expect(403);
    await request(server).get('/projects/import/jobs').set('Cookie', staffACookie).expect(403);
    await request(server).get(`/projects/import/jobs/${dryRunResult.jobId}`).set('Cookie', staffACookie).expect(403);
    await request(server).get(`/projects/import/jobs/${dryRunResult.jobId}/report`).set('Cookie', staffACookie).expect(403);

    // Tenant B ADMIN sees empty jobs list (cannot see Tenant A jobs)
    const jobsB = await request(server).get('/projects/import/jobs').set('Cookie', adminBCookie).expect(200);
    expect(jobsB.body).toEqual([]);

    // Tenant B ADMIN gets 404 on Tenant A job detail & validation reports
    await request(server).get(`/projects/import/jobs/${dryRunResult.jobId}`).set('Cookie', adminBCookie).expect(404);
    await request(server).get(`/projects/import/jobs/${dryRunResult.jobId}/report`).set('Cookie', adminBCookie).expect(404);
    await request(server)
      .get(`/projects/import/jobs/${dryRunResult.jobId}/report?format=json`)
      .set('Cookie', adminBCookie)
      .expect(404);
  });
});
