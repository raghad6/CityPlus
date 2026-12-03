import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { SignJWT } from 'jose';

const JWT_SECRET =
  process.env.JWT_SECRET || 'cityplus-e2e-test-jwt-secret-key-32-chars-minimum';

type LangConfig = { lang: 'ar' | 'en'; dir: 'rtl' | 'ltr' };
type ViewportConfig = { label: string; width: number; height: number };

const LANGS: LangConfig[] = [
  { lang: 'ar', dir: 'rtl' },
  { lang: 'en', dir: 'ltr' },
];

const VIEWPORTS: ViewportConfig[] = [
  { label: '360x800', width: 360, height: 800 },
  { label: '768x1024', width: 768, height: 1024 },
];

async function signSessionToken(role: 'ADMIN' | 'STAFF') {
  const secret = new TextEncoder().encode(JWT_SECRET);
  return new SignJWT({
    sub: role === 'ADMIN' ? 'user-admin-1' : 'user-staff-1',
    role,
    tenantId: 'tenant-hebron',
    email: role === 'ADMIN' ? 'admin@hebron.ps' : 'staff@hebron.ps',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('2h')
    .sign(secret);
}

async function setLocaleCookie(context: BrowserContext, baseURL: string, lang: 'ar' | 'en') {
  await context.addCookies([
    {
      name: 'cityplus_lang',
      value: lang,
      url: baseURL,
      sameSite: 'Lax',
    },
  ]);
}

async function setAuthCookie(context: BrowserContext, baseURL: string, role: 'ADMIN' | 'STAFF') {
  const token = await signSessionToken(role);
  await context.addCookies([
    {
      name: 'cityplus_token',
      value: token,
      url: baseURL,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
}

async function assertPageHealth(page: Page, expectedDir: 'rtl' | 'ltr', pageErrors: Error[]) {
  expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join('; ')}`).toEqual([]);

  const metrics = await page.evaluate(() => {
    const dir = document.documentElement.dir;
    const scrollWidth = document.documentElement.scrollWidth;
    const innerWidth = window.innerWidth;
    const nestedInteractive = document.querySelectorAll('a button, button a').length;
    return { dir, scrollWidth, innerWidth, nestedInteractive };
  });

  expect(metrics.dir).toBe(expectedDir);
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
  expect(metrics.nestedInteractive, 'Found nested interactive elements (a button / button a)').toBe(0);
}

const ADMIN_ME = {
  id: 'user-admin-1',
  name: 'سالم الخطيب',
  email: 'admin@hebron.ps',
  phone: '0599000001',
  role: 'ADMIN',
  status: 'ACTIVE',
  department: { id: 'dept-1', name: 'الهندسة والتخطيط', nameEn: 'Engineering & Planning' },
  tenant: {
    id: 'tenant-hebron',
    name: 'بلدية الخليل',
    nameEn: 'Hebron Municipality',
    slug: 'hebron',
    logoUrl: null,
    planYear: 2026,
    requireApproval: true,
    plan: 'PREMIUM',
  },
};

const STAFF_ME = {
  id: 'user-staff-1',
  name: 'ندى منصور',
  email: 'staff@hebron.ps',
  phone: '0599000002',
  role: 'STAFF',
  status: 'ACTIVE',
  department: { id: 'dept-1', name: 'الهندسة والتخطيط', nameEn: 'Engineering & Planning' },
  tenant: ADMIN_ME.tenant,
};

const ADMIN_DASHBOARD_DATA = {
  totals: {
    projects: 18,
    avgCompletion: 62,
    totalCostK: 2450,
    yearCostK: 1120,
    spentK: 680,
    localContributionK: 820,
    partnerContributionK: 1630,
    pendingReports: 2,
    pendingUsers: 1,
    overdue: 3,
  },
  byStatus: [
    { status: 'IN_PROGRESS', count: 9 },
    { status: 'COMPLETED', count: 5 },
    { status: 'PARTIAL', count: 2 },
    { status: 'NOT_STARTED', count: 2 },
  ],
  byDepartment: [
    {
      departmentId: 'dept-1',
      name: 'الهندسة والتخطيط',
      nameEn: 'Engineering & Planning',
      count: 10,
      avgCompletion: 68,
      totalCostK: 1500,
      spentK: 420,
    },
    {
      departmentId: 'dept-2',
      name: 'المياه والصرف الصحي',
      nameEn: 'Water & Sanitation',
      count: 8,
      avgCompletion: 54,
      totalCostK: 950,
      spentK: 260,
    },
  ],
  overdue: [
    {
      id: 'proj-1',
      componentName: 'تأهيل شبكة المياه المركزية',
      dueDate: '2026-01-15T00:00:00.000Z',
      completionPercent: 45,
      status: 'IN_PROGRESS',
    },
  ],
  upcoming: [
    {
      id: 'proj-2',
      componentName: 'إنارة الشارع الرئيسي بالطاقة الشمسية',
      dueDate: '2026-12-20T00:00:00.000Z',
      completionPercent: 80,
      status: 'IN_PROGRESS',
    },
  ],
  recent: [
    {
      id: 'act-1',
      action: 'report.approve',
      summary: 'تأهيل شبكة المياه المركزية',
      createdAt: '2026-12-01T10:00:00.000Z',
      user: { name: 'سالم الخطيب' },
    },
  ],
  years: [2025, 2026],
};

const PROJECTS_LIST_DATA = {
  items: [
    {
      id: 'proj-1',
      programName: 'تطوير البنية التحتية',
      programNumber: 'P-01',
      componentName: 'تأهيل شبكة المياه المركزية',
      componentNumber: 'P-01-01',
      totalCostK: 450,
      yearCostK: 220,
      planYear: 2026,
      departmentId: 'dept-2',
      department: { id: 'dept-2', name: 'المياه والصرف الصحي', nameEn: 'Water & Sanitation' },
      departments: [],
      startDate: '2026-01-01T00:00:00.000Z',
      dueDate: '2026-11-30T00:00:00.000Z',
      status: 'IN_PROGRESS',
      completionPercent: 55,
      spentK: 110,
      updatedAt: '2026-12-01T08:00:00.000Z',
      createdAt: '2026-01-01T08:00:00.000Z',
      _count: { reports: 1, assignments: 2 },
    },
    {
      id: 'proj-2',
      programName: 'الطاقة المستدامة',
      programNumber: 'P-02',
      componentName: 'إنارة الشارع الرئيسي بالطاقة الشمسية',
      componentNumber: 'P-02-03',
      totalCostK: 300,
      yearCostK: 180,
      planYear: 2026,
      departmentId: 'dept-1',
      department: { id: 'dept-1', name: 'الهندسة والتخطيط', nameEn: 'Engineering & Planning' },
      departments: [],
      startDate: '2026-02-01T00:00:00.000Z',
      dueDate: '2026-12-20T00:00:00.000Z',
      status: 'COMPLETED',
      completionPercent: 100,
      spentK: 175,
      updatedAt: '2026-12-02T09:30:00.000Z',
      createdAt: '2026-02-01T08:00:00.000Z',
      _count: { reports: 0, assignments: 1 },
    },
  ],
  total: 2,
  page: 1,
  pageSize: 20,
};

const DRY_RUN_IMPORT_RESULT = {
  jobId: 'job-dry-2026-01',
  dryRun: true,
  totalRows: 12,
  created: 7,
  updated: 2,
  unchanged: 1,
  skippedTotals: 1,
  rejected: 1,
  warningCount: 1,
  sheet: 'خطة 2026',
  headerRow: 2,
  matched: [
    { column: 'اسم المكون', field: 'componentName', label: 'اسم مكون المشروع', labelEn: 'Component name' },
    { column: 'القسم', field: 'department', label: 'القسم المسؤول', labelEn: 'Responsible department' },
    { column: 'التكلفة', field: 'totalCostK', label: 'التكلفة التقديرية', labelEn: 'Estimated cost' },
  ],
  ignored: ['ملاحظات داخلية'],
  issues: [
    {
      row: 5,
      severity: 'ERROR',
      code: 'MISSING_COMPONENT_NAME',
      field: 'componentName',
      message: 'اسم مكون المشروع مفقود في الصف 5',
      projectName: 'صف بدون اسم',
    },
    {
      row: 8,
      severity: 'WARNING',
      code: 'DEPARTMENT_UNMATCHED',
      field: 'department',
      message: 'القسم غير مطابق لقائمة الأقسام الحالية وسيتم تركه فارغاً',
      projectName: 'تطوير الحديقة العامة',
    },
  ],
  errors: [{ row: 5, message: 'اسم مكون المشروع مفقود في الصف 5' }],
};

const SUMMARY_DETAIL_DATA = {
  id: 'sum-1',
  kind: 'MONTHLY',
  periodStart: '2026-11-01T00:00:00.000Z',
  periodEnd: '2026-11-30T23:59:59.000Z',
  createdById: 'user-admin-1',
  createdAt: '2026-12-01T06:00:00.000Z',
  data: {
    tenant: { name: 'بلدية الخليل', nameEn: 'Hebron Municipality', planYear: 2026 },
    periodStart: '2026-11-01T00:00:00.000Z',
    periodEnd: '2026-11-30T23:59:59.000Z',
    generatedAt: '2026-12-01T06:00:00.000Z',
    totals: {
      projects: 18,
      avgCompletion: 62,
      open: 13,
      completed: 5,
      overdue: 3,
      totalCostK: 2450,
      yearCostK: 1120,
      spentK: 680,
      spentPct: 61,
      localContributionK: 820,
      partnerContributionK: 1630,
      startedInPeriod: 2,
      completedInPeriod: 1,
      reportsInPeriod: 4,
    },
    byStatus: [
      { status: 'IN_PROGRESS', count: 9 },
      { status: 'COMPLETED', count: 5 },
    ],
    byDepartment: [
      {
        name: 'الهندسة والتخطيط',
        nameEn: 'Engineering & Planning',
        count: 10,
        avgCompletion: 68,
        totalCostK: 1500,
        spentK: 420,
      },
    ],
    started: [
      {
        id: 'proj-1',
        name: 'تأهيل شبكة المياه المركزية',
        program: 'تطوير البنية التحتية',
        department: 'المياه والصرف الصحي',
        departmentEn: 'Water & Sanitation',
        status: 'IN_PROGRESS',
        completionPercent: 55,
        startDate: '2026-11-05T00:00:00.000Z',
        dueDate: '2026-12-25T00:00:00.000Z',
        totalCostK: 450,
        yearCostK: 220,
        spentK: 110,
      },
    ],
    completed: [],
    due: [],
    overdue: [],
    upcoming: [],
    reports: {
      submitted: 1,
      approved: 1,
      rejected: 0,
      pending: 0,
      items: [
        {
          project: 'تأهيل شبكة المياه المركزية',
          author: 'ندى منصور',
          status: 'APPROVED',
          date: '2026-11-20T12:00:00.000Z',
        },
      ],
    },
  },
};

const STAFF_DASHBOARD_DATA = {
  totals: {
    projects: 3,
    active: 2,
    completed: 1,
    overdue: 0,
    pendingReports: 1,
    rejectedReports: 0,
  },
  projects: [
    {
      id: 'proj-1',
      componentName: 'تأهيل شبكة المياه المركزية',
      programName: 'تطوير البنية التحتية',
      status: 'IN_PROGRESS',
      completionPercent: 55,
      dueDate: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
      department: { name: 'المياه والصرف الصحي', nameEn: 'Water & Sanitation' },
    },
  ],
  reports: [
    {
      id: 'rep-1',
      projectId: 'proj-1',
      status: 'PENDING',
      createdAt: '2026-12-01T11:00:00.000Z',
      project: { id: 'proj-1', componentName: 'تأهيل شبكة المياه المركزية' },
    },
  ],
};

async function installApiMocks(
  page: Page,
  options: {
    role?: 'ADMIN' | 'STAFF';
    onSettingsPatch?: (body: Record<string, unknown>) => void;
    onDryRunCall?: (url: string) => void;
    onSummarySend?: () => void;
  } = {},
) {
  let settingsState = {
    id: 'tenant-hebron',
    name: 'بلدية الخليل',
    nameEn: 'Hebron Municipality',
    city: 'الخليل',
    logoUrl: null,
    planYear: 2026,
    requireApproval: true,
    reportEmailEnabled: false,
    reportRecipientEmails: ['mayor@hebron.ps'],
    plan: 'PREMIUM',
    maxUsers: 25,
    slug: 'hebron',
    _count: { users: 8 },
  };

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    const json = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });

    if (path === '/api/auth/setup/status' && method === 'GET') {
      return json({ needsSetup: true, initialized: false });
    }
    if (path === '/api/auth/me' && method === 'GET') {
      return json(options.role === 'STAFF' ? STAFF_ME : ADMIN_ME);
    }
    if (path === '/api/notifications/count' && method === 'GET') {
      return json({ count: 2 });
    }
    if (path === '/api/notifications' && method === 'GET') {
      return json([]);
    }
    if (path === '/api/reports' && method === 'GET') {
      return json([]);
    }
    if (path === '/api/users' && method === 'GET') {
      return json([]);
    }
    if (path === '/api/departments' && method === 'GET') {
      return json([
        { id: 'dept-1', name: 'الهندسة والتخطيط', nameEn: 'Engineering & Planning', isExternal: false },
        { id: 'dept-2', name: 'المياه والصرف الصحي', nameEn: 'Water & Sanitation', isExternal: false },
      ]);
    }
    if (path === '/api/dashboard' && method === 'GET') {
      return json(ADMIN_DASHBOARD_DATA);
    }
    if (path === '/api/dashboard/me' && method === 'GET') {
      return json(STAFF_DASHBOARD_DATA);
    }
    if (path === '/api/dashboard/calendar' && method === 'GET') {
      return json([
        {
          date: '2026-12-15',
          type: 'due',
          projectId: 'proj-1',
          title: 'تأهيل شبكة المياه المركزية',
          status: 'IN_PROGRESS',
        },
      ]);
    }
    if (path === '/api/projects' && method === 'GET') {
      return json(PROJECTS_LIST_DATA);
    }
    if (path === '/api/projects/import' && method === 'POST') {
      options.onDryRunCall?.(req.url());
      return json(DRY_RUN_IMPORT_RESULT);
    }
    if (path === '/api/settings' && method === 'GET') {
      return json(settingsState);
    }
    if (path === '/api/settings' && method === 'PATCH') {
      const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
      options.onSettingsPatch?.(body);
      settingsState = { ...settingsState, ...body } as typeof settingsState;
      return json(settingsState);
    }
    if (path === '/api/summaries/sum-1' && method === 'GET') {
      return json(SUMMARY_DETAIL_DATA);
    }
    if (path === '/api/summaries/sum-1/send' && method === 'POST') {
      options.onSummarySend?.();
      return json({
        ok: true,
        recipients: ['mayor@hebron.ps', 'planning@hebron.ps'],
        sent: 2,
        failed: 0,
      });
    }

    return json({});
  });
}

for (const { lang, dir } of LANGS) {
  for (const vp of VIEWPORTS) {
    test.describe(`Responsive & WCAG/RTL [${lang.toUpperCase()} ${dir.toUpperCase()} @ ${vp.label}]`, () => {
      test.use({ viewport: { width: vp.width, height: vp.height } });

      test('public auth pages render with zero overflow and valid RTL/LTR', async ({ page, context, baseURL }) => {
        const errors: Error[] = [];
        page.on('pageerror', (err) => errors.push(err));
        await setLocaleCookie(context, baseURL!, lang);
        await installApiMocks(page);

        const publicRoutes = ['/login', '/forgot-password', '/reset-password/demo-token-123456', '/setup'];
        for (const route of publicRoutes) {
          await page.goto(route, { waitUntil: 'networkidle' });
          await expect(page.locator('h1').first()).toBeVisible();
          await assertPageHealth(page, dir, errors);
        }
      });

      test('admin dashboard renders cleanly with zero overflow', async ({ page, context, baseURL }) => {
        const errors: Error[] = [];
        page.on('pageerror', (err) => errors.push(err));
        await setLocaleCookie(context, baseURL!, lang);
        await setAuthCookie(context, baseURL!, 'ADMIN');
        await installApiMocks(page, { role: 'ADMIN' });

        await page.goto('/admin', { waitUntil: 'networkidle' });
        await expect(page.locator('h1').first()).toBeVisible();
        await assertPageHealth(page, dir, errors);
      });

      test('admin projects + Excel Dry-Run preview & validation report download link', async ({ page, context, baseURL }) => {
        const errors: Error[] = [];
        let capturedImportUrl = '';
        page.on('pageerror', (err) => errors.push(err));
        await setLocaleCookie(context, baseURL!, lang);
        await setAuthCookie(context, baseURL!, 'ADMIN');
        await installApiMocks(page, {
          role: 'ADMIN',
          onDryRunCall: (u) => {
            capturedImportUrl = u;
          },
        });

        await page.goto('/admin/projects', { waitUntil: 'networkidle' });
        await expect(page.locator('h1').first()).toBeVisible();
        await assertPageHealth(page, dir, errors);

        const importBtnLabel = lang === 'ar' ? 'استيراد من Excel' : 'Import from Excel';
        await page.getByRole('button', { name: importBtnLabel }).click();

        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();

        await dialog.locator('input[type="file"]').setInputFiles({
          name: 'development-plan-2026.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          buffer: Buffer.from('PK\x03\x04dummy-xlsx-content'),
        });

        const dryRunBtnLabel = lang === 'ar' ? 'فحص مبدئي (بدون حفظ)' : 'Validate (Dry Run)';
        await dialog.getByRole('button', { name: dryRunBtnLabel }).click();

        const bannerTitle =
          lang === 'ar' ? 'معاينة الفحص المبدئي (لم يتم حفظ أي تغييرات)' : 'Dry-Run Preview (no changes saved)';
        await expect(dialog.getByText(bannerTitle)).toBeVisible();
        expect(capturedImportUrl).toContain('dryRun=true');

        const reportLink = dialog.locator(
          'a[href="/api/projects/import/jobs/job-dry-2026-01/report?format=xlsx"]',
        );
        await expect(reportLink).toBeVisible();

        // Both error and warning issues rendered
        await expect(dialog.getByText('اسم مكون المشروع مفقود في الصف 5')).toBeVisible();
        await expect(dialog.getByText('تطوير الحديقة العامة')).toBeVisible();

        await assertPageHealth(page, dir, errors);
      });

      test('admin settings periodic email reports toggle, recipients, and PATCH submit', async ({ page, context, baseURL }) => {
        const errors: Error[] = [];
        let patchedBody: Record<string, unknown> | null = null;
        page.on('pageerror', (err) => errors.push(err));
        await setLocaleCookie(context, baseURL!, lang);
        await setAuthCookie(context, baseURL!, 'ADMIN');
        await installApiMocks(page, {
          role: 'ADMIN',
          onSettingsPatch: (body) => {
            patchedBody = body;
          },
        });

        await page.goto('/admin/settings', { waitUntil: 'networkidle' });
        await expect(page.locator('h1').first()).toBeVisible();

        const toggleLabel =
          lang === 'ar'
            ? 'تفعيل إرسال تقارير الأداء عبر البريد الإلكتروني'
            : 'Enable periodic email delivery for performance reports';
        const toggle = page.getByRole('switch', { name: toggleLabel });
        await expect(toggle).toHaveAttribute('aria-checked', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-checked', 'true');

        const recipientsBox = page.locator('textarea');
        await recipientsBox.fill('Mayor@Hebron.ps, planning@hebron.ps\nmayor@hebron.ps');

        const saveBtnLabel = lang === 'ar' ? 'حفظ التغييرات' : 'Save changes';
        await page.getByRole('button', { name: saveBtnLabel }).click();

        await expect.poll(() => patchedBody).not.toBeNull();
        expect(patchedBody).toMatchObject({
          reportEmailEnabled: true,
          reportRecipientEmails: ['mayor@hebron.ps', 'planning@hebron.ps'],
        });

        const savedToast = lang === 'ar' ? 'تم الحفظ' : 'Saved';
        await expect(page.getByText(savedToast).first()).toBeVisible();
        await assertPageHealth(page, dir, errors);
      });

      test('admin summary detail Send by Email button triggers POST and shows toast', async ({ page, context, baseURL }) => {
        const errors: Error[] = [];
        let sendCalled = false;
        page.on('pageerror', (err) => errors.push(err));
        await setLocaleCookie(context, baseURL!, lang);
        await setAuthCookie(context, baseURL!, 'ADMIN');
        await installApiMocks(page, {
          role: 'ADMIN',
          onSummarySend: () => {
            sendCalled = true;
          },
        });

        await page.goto('/admin/summaries/sum-1', { waitUntil: 'networkidle' });
        await expect(page.locator('h1').first()).toBeVisible();

        const sendBtnLabel = lang === 'ar' ? 'إرسال بالبريد' : 'Send by Email';
        await page.getByRole('button', { name: sendBtnLabel }).click();

        await expect.poll(() => sendCalled).toBe(true);
        const expectedToast =
          lang === 'ar' ? 'تم إرسال التقرير بالبريد إلى 2 مستلم' : 'Report emailed to 2 recipient(s)';
        await expect(page.getByText(expectedToast).first()).toBeVisible();
        await assertPageHealth(page, dir, errors);
      });

      test('staff portal renders cleanly with zero overflow', async ({ page, context, baseURL }) => {
        const errors: Error[] = [];
        page.on('pageerror', (err) => errors.push(err));
        await setLocaleCookie(context, baseURL!, lang);
        await setAuthCookie(context, baseURL!, 'STAFF');
        await installApiMocks(page, { role: 'STAFF' });

        await page.goto('/portal', { waitUntil: 'networkidle' });
        await expect(page.locator('h1').first()).toBeVisible();
        await assertPageHealth(page, dir, errors);
      });
    });
  }
}
