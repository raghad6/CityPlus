import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Prisma, Project } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { plain } from '../common/util';
import { cellText, COLUMNS, LEVEL_AR, matchHeaders, newWorkbook, normText, parseDate, parseLevel, parseNumber, parseStatus, STATUS_AR } from './excel';
import { listInclude, ProjectQuery, ProjectsService } from './projects.service';
import { ProjectEventsService } from '../project-events/project-events.service';

export interface ImportIssue {
  row: number;
  severity: 'ERROR' | 'WARNING';
  code: string;
  field?: string;
  projectName?: string;
  message: string;
}

export interface MatchedColumn {
  column: string;
  field: string;
  label: string;
  labelEn: string;
}

export interface ImportXlsxOptions {
  dryRun?: boolean;
  fileName?: string;
}

/** Excel export, import template, dry-run/live import with validation reports, using the municipality's plan-sheet columns. */
@Injectable()
export class ProjectsExcelService {
  constructor(private prisma: PrismaService, private audit: AuditService, private projects: ProjectsService, private events: ProjectEventsService) {}

  async exportXlsx(user: AuthUser, q: ProjectQuery): Promise<Buffer> {
    const items = await this.prisma.project.findMany({
      where: this.projects.buildWhere(user, q),
      include: listInclude,
      orderBy: [{ programNumber: 'asc' }, { componentNumber: 'asc' }],
    });
    const { wb, ws } = newWorkbook();
    for (const p of plain(items) as any[]) {
      const row: Record<string, unknown> = {};
      for (const c of COLUMNS) {
        if (c.type === 'dept') row[c.key] = p.department?.name ?? '';
        else if (c.type === 'depts') row[c.key] = p.departments.map((d: any) => d.department.name).join('، ');
        else if (c.type === 'status') row[c.key] = STATUS_AR[p.status] ?? p.status;
        else if (c.type === 'level') row[c.key] = p.achievementLevel ? LEVEL_AR[p.achievementLevel] : '';
        else if (c.type === 'date') row[c.key] = p[c.key] ? new Date(p[c.key]) : null;
        else row[c.key] = p[c.key] ?? '';
      }
      ws.addRow(row);
    }
    ws.eachRow((r, i) => { if (i > 1) r.alignment = { vertical: 'top', wrapText: true }; });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async templateXlsx(tenantId: string): Promise<Buffer> {
    const { wb, ws } = newWorkbook();
    const deps = await this.prisma.department.findMany({ where: { tenantId }, orderBy: { name: 'asc' } });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    ws.addRow({
      programNumber: '1', programName: 'مثال: تطوير البنية التحتية', componentNumber: '1.1',
      componentName: 'مثال: تعبيد شارع رئيسي', department: deps[0]?.name ?? '', totalCostK: 150, yearCostK: 50,
      planYear: tenant.planYear, status: 'لم يبدأ', completionPercent: 0,
    });
    const help = wb.addWorksheet('القوائم', { views: [{ rightToLeft: true }] });
    help.columns = [
      { header: 'الأقسام', key: 'd', width: 36 },
      { header: 'حالات المشروع', key: 's', width: 18 },
      { header: 'مستوى الإنجاز', key: 'l', width: 16 },
    ];
    const statuses = Object.values(STATUS_AR);
    const levels = Object.values(LEVEL_AR);
    for (let i = 0; i < Math.max(deps.length, statuses.length); i++) {
      help.addRow({ d: deps[i]?.name ?? '', s: statuses[i] ?? '', l: levels[i] ?? '' });
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /**
   * Import projects from any Excel sheet (live or dry-run). The header row is found automatically
   * (any sheet, first 15 rows) and columns are matched to project fields by name; columns that match
   * nothing are ignored. Every non-blank data row is strictly reconciled into exactly one bucket.
   */
  async importXlsx(user: AuthUser, tenantId: string, buffer: Buffer, opts: ImportXlsxOptions = {}) {
    const dryRun = Boolean(opts.dryRun);
    const fileName = opts.fileName || 'import.xlsx';
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buffer as any);
    } catch {
      throw new BadRequestException({ code: 'INVALID_FILE' });
    }

    // Pick the sheet and header row whose cells match the most project fields.
    let best: { ws: ExcelJS.Worksheet; headerRow: number; headers: Map<number, string>; cols: Map<string, number> } | null = null;
    for (const ws of wb.worksheets) {
      for (let r = 1; r <= Math.min(15, ws.rowCount); r++) {
        const headers = new Map<number, string>();
        ws.getRow(r).eachCell((cell, col) => { const t = cellText(cell.value); if (t) headers.set(col, t); });
        const cols = matchHeaders(headers);
        if (cols.size > (best?.cols.size ?? 0)) best = { ws, headerRow: r, headers, cols };
      }
    }
    if (!best) throw new BadRequestException({ code: 'MISSING_HEADERS' });
    const { ws, headerRow, headers, cols } = best;

    // No name column recognised: use the first unmatched column that holds text.
    const usedCols = new Set(cols.values());
    if (!cols.has('componentName') && !cols.has('programName')) {
      const textCol = [...headers.keys()].find((c) => {
        if (usedCols.has(c)) return false;
        for (let r = headerRow + 1; r <= Math.min(ws.rowCount, headerRow + 20); r++) {
          const t = cellText(ws.getRow(r).getCell(c).value);
          if (t && parseNumber(t) == null) return true;
        }
        return false;
      });
      if (!textCol) throw new BadRequestException({ code: 'MISSING_HEADERS' });
      cols.set('componentName', textCol);
      usedCols.add(textCol);
    }

    const deps = await this.prisma.department.findMany({ where: { tenantId } });
    const depByName = new Map<string, string>();
    for (const d of deps) {
      depByName.set(normText(d.name), d.id);
      if (d.nameEn) depByName.set(normText(d.nameEn), d.id);
    }

    // Sum rows such as "المجموع الكلي (متناه) - دولار أمريكي" or "Grand total" are not projects.
    const totalPrefixes = ['المجموع', 'الاجمالي', 'اجمالي', 'total', 'grand total', 'subtotal', 'sub total'].map(normText);
    const isTotalRow = (text: string) => {
      const normalized = normText(text);
      return Boolean(normalized) && totalPrefixes.some((t) => normalized.startsWith(t));
    };

    const issues: ImportIssue[] = [];
    let totalRows = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;
    let skippedTotals = 0;
    let rejected = 0;

    // Existing projects, so a row that matches one updates it instead of creating a duplicate.
    const existing = await this.prisma.project.findMany({
      where: { tenantId },
      include: { departments: { select: { departmentId: true } } },
    });
    const pool: ExistingProject[] = existing.map((p) => ({ ...p, extraIds: p.departments.map((d) => d.departmentId) }));

    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const allRowTexts: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        const t = cellText(cell.value).trim();
        if (t) allRowTexts.push(t);
      });
      // Completely blank rows are not counted in totalRows.
      if (allRowTexts.length === 0) continue;

      totalRows++;

      const raw = (key: string) => { const c = cols.get(key); return c ? row.getCell(c).value : null; };
      const get = (key: string) => cellText(raw(key)).trim();
      const num = (key: string) => parseNumber(get(key));

      const componentName = get('componentName');
      const programName = get('programName');
      const name = componentName || programName;

      if (!name) {
        if (allRowTexts.some(isTotalRow)) {
          skippedTotals++;
        } else {
          rejected++;
          issues.push({
            row: r,
            severity: 'ERROR',
            code: 'MISSING_PROJECT_NAME',
            field: 'componentName',
            message: 'اسم المشروع أو البرنامج مفقود / Missing project or program name',
          });
        }
        continue;
      }

      if (isTotalRow(name)) {
        skippedTotals++;
        continue;
      }

      const depName = get('department');
      const departmentId = depName ? depByName.get(normText(depName)) : undefined;
      if (depName && !departmentId) {
        issues.push({
          row: r,
          severity: 'WARNING',
          code: 'UNKNOWN_DEPARTMENT',
          field: 'department',
          projectName: name,
          message: `القسم غير موجود: ${depName}`,
        });
      }

      const extraTokens = get('extraDepartments')
        .split(/[،,؛;\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const extraSet = new Set<string>();
      for (const tok of extraTokens) {
        const depId = depByName.get(normText(tok));
        if (depId) {
          extraSet.add(depId);
        } else {
          issues.push({
            row: r,
            severity: 'WARNING',
            code: 'UNKNOWN_EXTRA_DEPARTMENT',
            field: 'extraDepartments',
            projectName: name,
            message: `قسم مشارك غير موجود: ${tok}`,
          });
        }
      }
      const extra = [...extraSet];

      const statusText = get('status');
      const status = statusText ? parseStatus(statusText) : undefined;
      if (statusText && !status) {
        issues.push({
          row: r,
          severity: 'WARNING',
          code: 'UNKNOWN_STATUS',
          field: 'status',
          projectName: name,
          message: `حالة غير معروفة: ${statusText}`,
        });
      }

      const levelText = get('achievementLevel');
      const achievementLevel = levelText ? parseLevel(levelText) : undefined;
      if (levelText && !achievementLevel) {
        issues.push({
          row: r,
          severity: 'WARNING',
          code: 'UNKNOWN_LEVEL',
          field: 'achievementLevel',
          projectName: name,
          message: `مستوى إنجاز غير معروف: ${levelText}`,
        });
      }

      // A cell formatted as a percentage holds 0.45 for 45%.
      const pctCell = cols.has('completionPercent') ? row.getCell(cols.get('completionPercent')!) : null;
      let pct = num('completionPercent');
      if (pct != null && pctCell?.numFmt?.includes('%') && pct <= 1) pct *= 100;

      // Only the cells that have a value; an empty cell never erases existing data.
      const fields: Record<string, any> = {};
      if (programName) fields.programName = programName;
      if (componentName) fields.componentName = componentName;
      for (const k of ['programNumber', 'componentNumber', 'nonExecutionReasons', 'activities', 'kpiName', 'kpiTarget', 'kpiActual', 'localBudgetLine', 'partnerName']) {
        const v = get(k);
        if (v) fields[k] = v;
      }
      for (const k of ['totalCostK', 'yearCostK', 'spentK', 'localContributionK', 'partnerContributionK', 'planYear']) {
        const v = num(k);
        if (v != null) fields[k] = k === 'planYear' ? Math.round(v) : v;
      }
      for (const k of ['startDate', 'dueDate']) {
        const rawDate = raw(k);
        const dateText = cellText(rawDate).trim();
        const d = parseDate(rawDate);
        if (d) {
          fields[k] = d;
        } else if (dateText) {
          issues.push({
            row: r,
            severity: 'WARNING',
            code: 'INVALID_DATE',
            field: k,
            projectName: name,
            message: `تاريخ غير صالح (${k}): ${dateText}`,
          });
        }
      }
      if (departmentId) fields.departmentId = departmentId;
      if (status) fields.status = status;
      if (achievementLevel) fields.achievementLevel = achievementLevel;
      if (pct != null) {
        if (pct < 0 || pct > 100) {
          issues.push({
            row: r,
            severity: 'WARNING',
            code: 'PERCENT_OUT_OF_RANGE',
            field: 'completionPercent',
            projectName: name,
            message: `نسبة التنفيذ خارج النطاق (0-100): ${pct}`,
          });
        }
        fields.completionPercent = Math.max(0, Math.min(100, Math.round(pct)));
      }

      try {
        const match = findExisting(pool, { componentName, programName, componentNumber: get('componentNumber'), programNumber: get('programNumber') });
        if (match) {
          // Names that differ only in spacing or letter forms (أ/ا, ة/ه) are the same name: keep the stored spelling.
          const changes = Object.fromEntries(Object.entries(fields).filter(([k, v]) =>
            NAME_FIELDS.includes(k) ? normText((match as any)[k] ?? '') !== normText(v) : !sameValue((match as any)[k], v)));
          const newExtra = extra.filter((d) => d !== (changes.departmentId ?? match.departmentId));
          const extraChanged = newExtra.length > 0 && !sameSet(newExtra, match.extraIds);
          if (!Object.keys(changes).length && !extraChanged) {
            unchanged++;
            continue;
          }
          if (!dryRun) {
            await this.prisma.project.update({
              where: { id: match.id, tenantId },
              data: {
                ...changes,
                ...(extraChanged && { departments: { deleteMany: {}, create: newExtra.map((departmentId) => ({ departmentId })) } }),
              },
            });
          }
          Object.assign(match, changes);
          if (extraChanged) match.extraIds = newExtra;
          updated++;
        } else {
          const finalStatus = status ?? 'NOT_STARTED';
          const extraFiltered = extra.filter((d) => d !== departmentId);
          const createData: Record<string, any> = {
            ...fields,
            tenantId,
            programName: programName || componentName,
            componentName: componentName || programName,
            planYear: fields.planYear ?? tenant.planYear,
            status: finalStatus,
            completionPercent: fields.completionPercent ?? (finalStatus === 'COMPLETED' ? 100 : 0),
          };
          if (dryRun) {
            pool.push({
              id: `dry-run-${r}`,
              tenantId,
              programName: createData.programName,
              programNumber: createData.programNumber ?? null,
              componentName: createData.componentName,
              componentNumber: createData.componentNumber ?? null,
              totalCostK: createData.totalCostK ?? null,
              yearCostK: createData.yearCostK ?? null,
              planYear: createData.planYear,
              departmentId: createData.departmentId ?? null,
              startDate: createData.startDate ?? null,
              dueDate: createData.dueDate ?? null,
              status: createData.status,
              completionPercent: createData.completionPercent,
              nonExecutionReasons: createData.nonExecutionReasons ?? null,
              spentK: createData.spentK ?? null,
              activities: createData.activities ?? null,
              achievementLevel: createData.achievementLevel ?? null,
              kpiName: createData.kpiName ?? null,
              kpiTarget: createData.kpiTarget ?? null,
              kpiActual: createData.kpiActual ?? null,
              evaluationNotes: null,
              localBudgetLine: createData.localBudgetLine ?? null,
              localContributionK: createData.localContributionK ?? null,
              partnerName: createData.partnerName ?? null,
              partnerContributionK: createData.partnerContributionK ?? null,
              startNotifiedAt: null,
              dueNotifiedAt: null,
              completedAt: null,
              createdAt: new Date(),
              updatedAt: new Date(),
              extraIds: extraFiltered,
            } as ExistingProject);
          } else {
            const p = await this.prisma.project.create({
              data: {
                ...createData,
                departments: { create: extraFiltered.map((departmentId) => ({ departmentId })) },
              } as any,
            });
            // A later row of the same file can now match (and update) this project.
            pool.push({ ...p, extraIds: extraFiltered });
          }
          created++;
        }
      } catch (e: any) {
        rejected++;
        issues.push({
          row: r,
          severity: 'ERROR',
          code: 'DB_ERROR',
          projectName: name,
          message: e?.message?.slice(0, 200) ?? 'error',
        });
      }
    }

    const warningCount = issues.filter((i) => i.severity === 'WARNING').length;
    const matched: MatchedColumn[] = [...cols].sort((a, b) => a[1] - b[1]).map(([key, col]) => {
      const c = COLUMNS.find((x) => x.key === key)!;
      return { column: headers.get(col) ?? '', field: key, label: c.header, labelEn: c.labelEn };
    });
    const ignored = [...headers].filter(([col]) => !usedCols.has(col)).map(([, text]) => text);

    const job = await this.prisma.importJob.create({
      data: {
        tenantId,
        userId: user.id,
        fileName,
        sheetName: ws.name,
        headerRow,
        dryRun,
        totalRows,
        created,
        updated,
        unchanged,
        skippedTotals,
        rejected,
        warningCount,
        matchedColumns: matched as unknown as Prisma.InputJsonValue,
        ignoredColumns: ignored as unknown as Prisma.InputJsonValue,
        issues: issues as unknown as Prisma.InputJsonValue,
      },
    });

    await this.audit.log(
      user,
      dryRun ? 'project.import_dry_run' : 'project.import',
      'ImportJob',
      job.id,
      `${dryRun ? '[dry-run] ' : ''}${created} new, ${updated} updated, ${unchanged} unchanged, ${skippedTotals} totals, ${rejected} rejected (${warningCount} warnings)`,
    );
    if (!dryRun) {
      this.events.scanSoon();
    }

    return {
      jobId: job.id,
      dryRun,
      totalRows,
      created,
      updated,
      unchanged,
      skippedTotals,
      rejected,
      warningCount,
      sheet: ws.name,
      headerRow,
      matched,
      ignored,
      issues,
      errors: issues.map((i) => ({ row: i.row, message: i.message })),
    };
  }

  async listJobs(tenantId: string) {
    return this.prisma.importJob.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        fileName: true,
        sheetName: true,
        headerRow: true,
        dryRun: true,
        totalRows: true,
        created: true,
        updated: true,
        unchanged: true,
        skippedTotals: true,
        rejected: true,
        warningCount: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true } },
      },
    });
  }

  async getJob(tenantId: string, id: string) {
    const job = await this.prisma.importJob.findFirst({
      where: { id, tenantId },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });
    if (!job) throw new NotFoundException();
    return job;
  }

  async buildValidationReportJson(tenantId: string, id: string) {
    const job = await this.getJob(tenantId, id);
    const reconciliationPassed = job.created + job.updated + job.unchanged + job.skippedTotals + job.rejected === job.totalRows;
    return {
      jobId: job.id,
      fileName: job.fileName,
      sheetName: job.sheetName,
      headerRow: job.headerRow,
      dryRun: job.dryRun,
      createdAt: job.createdAt,
      user: job.user,
      totalRows: job.totalRows,
      created: job.created,
      updated: job.updated,
      unchanged: job.unchanged,
      skippedTotals: job.skippedTotals,
      rejected: job.rejected,
      warningCount: job.warningCount,
      reconciliationPassed,
      matchedColumns: job.matchedColumns,
      ignoredColumns: job.ignoredColumns,
      issues: job.issues,
    };
  }

  async buildValidationReportXlsx(tenantId: string, id: string): Promise<{ jobId: string; buffer: Buffer }> {
    const job = await this.getJob(tenantId, id);
    const reconciliationPassed = job.created + job.updated + job.unchanged + job.skippedTotals + job.rejected === job.totalRows;
    const matched = (Array.isArray(job.matchedColumns) ? job.matchedColumns : []) as unknown as MatchedColumn[];
    const ignored = (Array.isArray(job.ignoredColumns) ? job.ignoredColumns : []) as unknown as string[];
    const issues = (Array.isArray(job.issues) ? job.issues : []) as unknown as ImportIssue[];

    const wb = new ExcelJS.Workbook();
    wb.creator = 'City+';

    const styleHeader = (ws: ExcelJS.Worksheet) => {
      const header = ws.getRow(1);
      header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0E5E54' } };
      header.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      header.height = 28;
    };

    // Sheet 1: Summary & Reconciliation
    const summaryWs = wb.addWorksheet('ملخص الاستيراد', { views: [{ rightToLeft: true }] });
    summaryWs.columns = [
      { header: 'البند / Field', key: 'label', width: 36 },
      { header: 'القيمة / Value', key: 'value', width: 42 },
    ];
    styleHeader(summaryWs);
    const summaryRows: Array<{ label: string; value: string | number }> = [
      { label: 'معرف العملية / Job ID', value: job.id },
      { label: 'اسم الملف / File Name', value: job.fileName },
      { label: 'اسم الورقة / Sheet Name', value: job.sheetName },
      { label: 'صف العناوين / Header Row', value: job.headerRow },
      { label: 'الوضع / Mode', value: job.dryRun ? 'معاينة تجريبية (Dry-Run)' : 'استيراد فعلي (Live)' },
      { label: 'تاريخ التنفيذ / Created At', value: job.createdAt.toISOString() },
      { label: 'المستخدم / User', value: job.user ? `${job.user.name} (${job.user.email})` : '—' },
      { label: 'إجمالي الصفوف / Total Rows', value: job.totalRows },
      { label: 'مشاريع جديدة / Created', value: job.created },
      { label: 'مشاريع محدثة / Updated', value: job.updated },
      { label: 'بدون تغيير / Unchanged', value: job.unchanged },
      { label: 'صفوف المجاميع المتجاهلة / Skipped Totals', value: job.skippedTotals },
      { label: 'صفوف مرفوضة / Rejected', value: job.rejected },
      { label: 'عدد التحذيرات / Warning Count', value: job.warningCount },
      { label: 'نتيجة المطابقة / Reconciliation', value: reconciliationPassed ? 'PASS' : 'FAIL' },
    ];
    for (const r of summaryRows) summaryWs.addRow(r);

    // Sheet 2: Matched & Ignored Columns
    const colsWs = wb.addWorksheet('الأعمدة المطابقة', { views: [{ rightToLeft: true }] });
    colsWs.columns = [
      { header: 'الحالة / Status', key: 'status', width: 20 },
      { header: 'عنوان العمود في الملف / Sheet Column', key: 'column', width: 34 },
      { header: 'الحقل / Field', key: 'field', width: 24 },
      { header: 'الوصف (عربي) / Arabic Label', key: 'label', width: 34 },
      { header: 'الوصف (إنجليزي) / English Label', key: 'labelEn', width: 28 },
    ];
    styleHeader(colsWs);
    for (const m of matched) {
      colsWs.addRow({
        status: 'مطابق / Matched',
        column: m.column,
        field: m.field,
        label: m.label,
        labelEn: m.labelEn,
      });
    }
    for (const ig of ignored) {
      colsWs.addRow({
        status: 'متجاهل / Ignored',
        column: ig,
        field: '—',
        label: '—',
        labelEn: '—',
      });
    }

    // Sheet 3: Row-level Issues
    const issuesWs = wb.addWorksheet('الملاحظات والأخطاء', { views: [{ rightToLeft: true }] });
    issuesWs.columns = [
      { header: 'رقم الصف / Row', key: 'row', width: 14 },
      { header: 'المستوى / Severity', key: 'severity', width: 16 },
      { header: 'الرمز / Code', key: 'code', width: 28 },
      { header: 'الحقل / Field', key: 'field', width: 22 },
      { header: 'المشروع / Project', key: 'projectName', width: 36 },
      { header: 'الرسالة / Message', key: 'message', width: 52 },
    ];
    styleHeader(issuesWs);
    for (const issue of issues) {
      issuesWs.addRow({
        row: issue.row,
        severity: issue.severity,
        code: issue.code,
        field: issue.field ?? '',
        projectName: issue.projectName ?? '',
        message: issue.message,
      });
    }

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { jobId: job.id, buffer };
  }
}

type ExistingProject = Project & { extraIds: string[] };
const NAME_FIELDS = ['programName', 'componentName', 'programNumber', 'componentNumber'];

/**
 * The existing project a sheet row refers to, if any:
 * same component number (and program number, when both sides have one), otherwise the same component name.
 * When several projects match, the program name decides; if it still can't, the row is treated as new.
 */
function findExisting(
  pool: ExistingProject[],
  row: { componentName: string; programName: string; componentNumber: string; programNumber: string },
): ExistingProject | undefined {
  const k = (s?: string | null) => normText(s ?? '');
  const pick = (list: ExistingProject[]) => {
    if (list.length <= 1) return list[0];
    const byProgram = row.programName ? list.filter((p) => k(p.programName) === k(row.programName)) : [];
    return byProgram.length === 1 ? byProgram[0] : undefined;
  };
  if (row.componentNumber) {
    const byNumber = pool.filter((p) =>
      k(p.componentNumber) === k(row.componentNumber)
      && (!row.programNumber || !p.programNumber || k(p.programNumber) === k(row.programNumber)));
    const sameName = byNumber.filter((p) => k(p.componentName) === k(row.componentName || row.programName));
    const found = pick(sameName.length ? sameName : byNumber);
    if (found) return found;
  }
  return pick(pool.filter((p) => k(p.componentName) === k(row.componentName || row.programName)));
}

/** Compares a stored value (string, Decimal, Date, null) with a value read from the sheet. */
function sameValue(stored: unknown, incoming: unknown): boolean {
  if (stored == null) return incoming == null;
  if (incoming instanceof Date) return stored instanceof Date && stored.getTime() === incoming.getTime();
  if (typeof incoming === 'number') return Number(stored) === incoming;
  return String(stored).trim() === String(incoming).trim();
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
