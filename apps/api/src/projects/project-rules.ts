import { BadRequestException } from '@nestjs/common';
import { Prisma, ProjectStatus } from '@prisma/client';
import { AuthUser } from '../common/decorators';

/** Business rules about projects that several modules share (projects, reports, dashboard). */

/** Once a project reaches one of these it is no longer "open", so it can't be overdue. */
export const CLOSED_STATUSES: ProjectStatus[] = ['COMPLETED', 'CANCELLED'];

/** Statuses for which "reasons for non-execution" is mandatory in a progress report. */
export const REASON_REQUIRED_STATUSES: ProjectStatus[] = ['NOT_STARTED', 'PARTIAL', 'POSTPONED', 'STOPPED', 'CANCELLED'];

export type ReportTab = 'info' | 'progress' | 'evaluation' | 'funding';

export const REPORT_TABS: ReportTab[] = ['info', 'progress', 'evaluation', 'funding'];

export const TAB_FIELDS: Record<ReportTab, readonly string[]> = {
  info: [
    'programName',
    'programNumber',
    'componentName',
    'componentNumber',
    'totalCostK',
    'yearCostK',
    'planYear',
    'departmentId',
    'startDate',
    'dueDate',
    'extraDepartmentIds',
    'assigneeIds',
  ],
  progress: ['status', 'completionPercent', 'nonExecutionReasons', 'spentK', 'activities'],
  evaluation: ['achievementLevel', 'kpiName', 'kpiTarget', 'kpiActual', 'evaluationNotes'],
  funding: ['localBudgetLine', 'localContributionK', 'partnerName', 'partnerContributionK'],
};

export type ProjectWarningCode =
  | 'COMPLETED_LOW_ACHIEVEMENT'
  | 'COMPLETED_NO_REPORTS'
  | 'INCOMPLETE_PROJECT_INFO'
  | 'STATUS_PROGRESS_CONFLICT';

export interface ProjectWarning {
  code: ProjectWarningCode;
  fields?: string[];
}

/** Projects a user may see: the whole municipality for admins, only assigned projects for staff. */
export function visibleProjects(user: AuthUser): Prisma.ProjectWhereInput {
  const where: Prisma.ProjectWhereInput = { tenantId: user.tenantId! };
  if (user.role === 'STAFF') where.assignments = { some: { userId: user.id } };
  return where;
}

/** Issue 7: enforce consistency between project status and completionPercent. */
export function validateStatusProgress(
  status?: ProjectStatus | null,
  completionPercent?: number | null,
): void {
  if (status === 'NOT_STARTED' && completionPercent != null && completionPercent !== 0) {
    throw new BadRequestException({ code: 'STATUS_PROGRESS_MISMATCH', field: 'completionPercent' });
  }
  if (completionPercent === 100 && status && status !== 'COMPLETED') {
    throw new BadRequestException({ code: 'STATUS_PROGRESS_MISMATCH', field: 'status' });
  }
  if (status === 'COMPLETED' && completionPercent != null && completionPercent !== 100) {
    throw new BadRequestException({ code: 'STATUS_PROGRESS_MISMATCH', field: 'completionPercent' });
  }
}

/** Issue 14: require budget line / partner name whenever the respective contribution > 0. */
export function validateFunding(merged: {
  localContributionK?: unknown;
  localBudgetLine?: string | null;
  partnerContributionK?: unknown;
  partnerName?: string | null;
}): void {
  const missing: string[] = [];
  if (
    merged.localContributionK != null &&
    Number(merged.localContributionK) > 0 &&
    !merged.localBudgetLine?.trim()
  ) {
    missing.push('localBudgetLine');
  }
  if (
    merged.partnerContributionK != null &&
    Number(merged.partnerContributionK) > 0 &&
    !merged.partnerName?.trim()
  ) {
    missing.push('partnerName');
  }
  if (missing.length) {
    throw new BadRequestException({ code: 'FUNDING_ENTITY_REQUIRED', fields: missing });
  }
}

/** Issues 7, 12, 26: non-blocking data quality warnings surfaced on project & report views. */
export function computeProjectWarnings(project: any, totalReportCount: number): ProjectWarning[] {
  const warnings: ProjectWarning[] = [];

  if (
    (project.status === 'COMPLETED' || project.completionPercent === 100) &&
    (project.achievementLevel === 'AVERAGE' || project.achievementLevel === 'WEAK')
  ) {
    warnings.push({ code: 'COMPLETED_LOW_ACHIEVEMENT' });
  }

  if (project.status === 'COMPLETED' && totalReportCount === 0) {
    warnings.push({ code: 'COMPLETED_NO_REPORTS' });
  }

  if (
    (project.status === 'NOT_STARTED' && Number(project.completionPercent) > 0) ||
    (project.completionPercent === 100 && project.status !== 'COMPLETED') ||
    (project.status === 'COMPLETED' && project.completionPercent !== 100)
  ) {
    warnings.push({ code: 'STATUS_PROGRESS_CONFLICT' });
  }

  const missingFields: string[] = [];
  if (!project.componentNumber?.trim()) missingFields.push('componentNumber');
  if (project.totalCostK == null) missingFields.push('totalCostK');
  if (project.yearCostK == null) missingFields.push('yearCostK');
  if (!project.startDate) missingFields.push('startDate');
  if (!project.dueDate) missingFields.push('dueDate');
  if (!project.departmentId) missingFields.push('departmentId');
  if (missingFields.length) {
    warnings.push({ code: 'INCOMPLETE_PROJECT_INFO', fields: missingFields });
  }

  return warnings;
}

/** Build per-author summary of peer updates (latest PENDING preferred over APPROVED) for other users. */
export function buildPeerUpdates<
  T extends {
    id: string;
    authorId: string | null;
    authorName?: string | null;
    authorDepartment?: string | null;
    authorDepartmentEn?: string | null;
    status: string;
    author?: { id: string; name: string; department?: { name: string; nameEn: string | null } | null } | null;
  },
>(reports: T[], currentUserId: string) {
  const grouped = new Map<string, T[]>();
  for (const r of reports) {
    if (r.authorId === currentUserId) continue;
    if (r.status !== 'PENDING' && r.status !== 'APPROVED') continue;
    const authorKey = r.authorId ?? `deleted:${r.authorName ?? r.id}`;
    const list = grouped.get(authorKey);
    if (list) list.push(r);
    else grouped.set(authorKey, [r]);
  }

  const result: Array<{
    authorKey: string;
    authorId: string | null;
    authorName: string | null;
    authorDepartment: string | null;
    authorDepartmentEn: string | null;
    isDeletedUser: boolean;
    latestReport: T;
    hasPending: boolean;
  }> = [];

  for (const [authorKey, list] of grouped) {
    const latestPending = list.find((r) => r.status === 'PENDING');
    const latestReport = latestPending ?? list[0];
    result.push({
      authorKey,
      authorId: latestReport.authorId,
      authorName: latestReport.author?.name ?? latestReport.authorName ?? null,
      authorDepartment: latestReport.author?.department?.name ?? latestReport.authorDepartment ?? null,
      authorDepartmentEn: latestReport.author?.department?.nameEn ?? latestReport.authorDepartmentEn ?? null,
      isDeletedUser: !latestReport.authorId,
      latestReport,
      hasPending: Boolean(latestPending),
    });
  }

  return result;
}
