import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProjectStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { plain } from '../common/util';
import { PROGRESS_FIELDS } from '../projects/projects.dto';
import {
  buildPeerUpdates,
  computeProjectWarnings,
  ProjectWarning,
  REASON_REQUIRED_STATUSES,
  REPORT_TABS,
  ReportTab,
  TAB_FIELDS,
  validateFunding,
  validateStatusProgress,
  visibleProjects,
} from '../projects/project-rules';
import { ProjectEventsService } from '../project-events/project-events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SubmitReportDto } from './reports.dto';

const REPORT_PAYLOAD_TABS: ReportTab[] = ['progress', 'evaluation', 'funding'];

function getAuthorKey(r: { id: string; authorId: string | null; authorName?: string | null }): string {
  return r.authorId ?? `deleted:${r.authorName ?? r.id}`;
}

function mergeWarnings(current: ProjectWarning[], proposed: ProjectWarning[]): ProjectWarning[] {
  const byCode = new Map<string, ProjectWarning>();
  for (const w of current) byCode.set(w.code, w);
  for (const w of proposed) byCode.set(w.code, w);
  return [...byCode.values()];
}

/**
 * Progress-report workflow: staff submit proposed changes (optionally scoped to specific tabs),
 * an admin approves (only edited tabs are copied onto the project) or rejects (with a reason).
 * Admin reports, or municipalities without approval, apply at once.
 */
@Injectable()
export class ReportsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private events: ProjectEventsService,
    private notifications: NotificationsService,
  ) {}

  private resolveTabs(user: AuthUser, dto: SubmitReportDto, allowInfoTab: boolean) {
    const hasExplicitEditedTabs = Array.isArray(dto.editedTabs) && dto.editedTabs.length > 0;
    let tabs: ReportTab[];

    if (hasExplicitEditedTabs) {
      const valid = dto.editedTabs!.filter((t): t is ReportTab => REPORT_TABS.includes(t));
      tabs = Array.from(new Set(valid.filter((t) => (allowInfoTab && user.role === 'ADMIN' ? true : t !== 'info'))));
      if (tabs.length === 0) {
        throw new ForbiddenException({ code: 'INFO_TAB_ADMIN_ONLY' });
      }
    } else {
      const inferred: ReportTab[] = [];
      for (const t of REPORT_PAYLOAD_TABS) {
        if (TAB_FIELDS[t].some((f) => (dto as any)[f] !== undefined)) inferred.push(t);
      }
      if (allowInfoTab && user.role === 'ADMIN' && TAB_FIELDS.info.some((f) => (dto as any)[f] !== undefined)) {
        inferred.push('info');
      }
      if (!inferred.some((t) => t !== 'info')) {
        inferred.push('progress', 'funding');
      }
      tabs = Array.from(new Set(inferred));
    }

    return { hasExplicitEditedTabs, tabs };
  }

  private buildDeltaAndValidate(
    dto: SubmitReportDto,
    tabs: ReportTab[],
    hasExplicitEditedTabs: boolean,
    project: Record<string, any>,
    existingPendingPayload?: Record<string, unknown> | null,
  ) {
    const allowedPayloadFields = new Set<string>();
    for (const t of tabs) {
      if (t === 'info') continue;
      for (const f of TAB_FIELDS[t]) allowedPayloadFields.add(f);
    }

    const deltaPayload: Record<string, unknown> = {};
    for (const f of PROGRESS_FIELDS) {
      if (allowedPayloadFields.has(f) && (dto as any)[f] !== undefined) {
        deltaPayload[f] = (dto as any)[f];
      }
    }

    if (tabs.includes('progress')) {
      if (deltaPayload.status === 'COMPLETED' && dto.completionPercent === undefined) {
        deltaPayload.completionPercent = 100;
      }
      if (deltaPayload.status === 'NOT_STARTED' && dto.completionPercent === undefined) {
        deltaPayload.completionPercent = 0;
      }
    }

    const effectiveState: Record<string, any> = {
      ...project,
      ...(existingPendingPayload ?? {}),
      ...deltaPayload,
    };

    const validateProgress = !hasExplicitEditedTabs || tabs.includes('progress');
    const validateFundingTab = !hasExplicitEditedTabs || tabs.includes('funding');

    const missing: string[] = [];
    const reqSource = hasExplicitEditedTabs ? effectiveState : (dto as Record<string, any>);

    if (validateProgress) {
      if (!reqSource.status) missing.push('status');
      if (reqSource.spentK == null) missing.push('spentK');
      if (!reqSource.activities?.trim()) missing.push('activities');
      if (
        reqSource.status &&
        REASON_REQUIRED_STATUSES.includes(reqSource.status) &&
        !reqSource.nonExecutionReasons?.trim()
      ) {
        missing.push('nonExecutionReasons');
      }
    }

    if (validateFundingTab) {
      if (reqSource.localContributionK == null) missing.push('localContributionK');
      if (reqSource.partnerContributionK == null) missing.push('partnerContributionK');
    }

    if (missing.length) {
      throw new BadRequestException({ code: 'REQUIRED_FIELDS', fields: missing });
    }

    if (validateProgress) {
      validateStatusProgress(
        effectiveState.status as ProjectStatus | null | undefined,
        effectiveState.completionPercent != null ? Number(effectiveState.completionPercent) : null,
      );
    }

    if (validateFundingTab) {
      validateFunding({
        localContributionK: effectiveState.localContributionK,
        localBudgetLine: effectiveState.localBudgetLine,
        partnerContributionK: effectiveState.partnerContributionK,
        partnerName: effectiveState.partnerName,
      });
    }

    return { deltaPayload, effectiveState };
  }

  private async checkAdminInfoRefs(tenantId: string, dto: SubmitReportDto) {
    const depIds = [dto.departmentId, ...(dto.extraDepartmentIds ?? [])].filter(Boolean) as string[];
    if (depIds.length) {
      const n = await this.prisma.department.count({ where: { tenantId, id: { in: depIds } } });
      if (n !== new Set(depIds).size) throw new BadRequestException({ code: 'DEPARTMENT_NOT_FOUND' });
    }
    if (dto.assigneeIds?.length) {
      const n = await this.prisma.user.count({ where: { tenantId, id: { in: dto.assigneeIds } } });
      if (n !== new Set(dto.assigneeIds).size) throw new BadRequestException({ code: 'USER_NOT_FOUND' });
    }
  }

  private extractAdminInfoData(dto: SubmitReportDto) {
    const scalarInfoFields = [
      'programName',
      'programNumber',
      'componentName',
      'componentNumber',
      'totalCostK',
      'yearCostK',
      'planYear',
    ] as const;

    const infoData: Record<string, unknown> = {};
    for (const f of scalarInfoFields) {
      if (dto[f] !== undefined) infoData[f] = dto[f];
    }
    if (dto.startDate !== undefined) infoData.startDate = dto.startDate ? new Date(dto.startDate) : null;
    if (dto.dueDate !== undefined) infoData.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;

    return infoData;
  }

  /** Rich context for the project reporting page: own pending/latest report, peer updates, history, conflicts & warnings. */
  async context(user: AuthUser, projectId: string) {
    const tenantId = user.tenantId!;
    const project = await this.prisma.project.findFirst({
      where: { ...visibleProjects(user), id: projectId },
      include: {
        department: { select: { id: true, name: true, nameEn: true } },
        departments: { include: { department: { select: { id: true, name: true, nameEn: true } } } },
        assignments: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                department: { select: { name: true, nameEn: true } },
              },
            },
          },
        },
      },
    });
    if (!project) throw new NotFoundException();

    const allReports = await this.prisma.report.findMany({
      where: { tenantId, projectId },
      orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
      include: {
        author: { select: { id: true, name: true, department: { select: { name: true, nameEn: true } } } },
        reviewer: { select: { id: true, name: true } },
      },
    });

    const myReports = allReports.filter((r) => r.authorId === user.id);
    const myPendingReport = myReports.find((r) => r.status === 'PENDING') ?? null;
    const myLatestReport = myReports[0] ?? null;

    let lastReportAt: Date | null = null;
    if (myLatestReport) {
      lastReportAt = myLatestReport.updatedAt ?? myLatestReport.createdAt;
    } else if (allReports.length > 0) {
      lastReportAt = allReports.reduce<Date>((max, r) => {
        const ts = r.updatedAt ?? r.createdAt;
        return ts > max ? ts : max;
      }, allReports[0].updatedAt ?? allReports[0].createdAt);
    }

    const otherUsersUpdates = buildPeerUpdates(allReports, user.id);

    const historySource = user.role === 'ADMIN' ? allReports : myReports;
    const groupedHistory = new Map<string, typeof allReports>();
    for (const r of historySource) {
      const key = getAuthorKey(r);
      const list = groupedHistory.get(key);
      if (list) list.push(r);
      else groupedHistory.set(key, [r]);
    }
    const historyByAuthor = [...groupedHistory.entries()].map(([authorKey, versions]) => {
      const latest = versions[0];
      return {
        authorKey,
        authorId: latest.authorId,
        authorName: latest.author?.name ?? latest.authorName ?? null,
        authorDepartment: latest.author?.department?.name ?? latest.authorDepartment ?? null,
        authorDepartmentEn: latest.author?.department?.nameEn ?? latest.authorDepartmentEn ?? null,
        isDeletedUser: !latest.authorId,
        latest,
        versions,
      };
    });

    const pendingAuthorKeys = new Set(
      allReports.filter((r) => r.status === 'PENDING').map((r) => getAuthorKey(r)),
    );
    const hasConflict = pendingAuthorKeys.size >= 2;
    const warnings = computeProjectWarnings(project, allReports.length);

    return plain({
      project,
      myPendingReport,
      myLatestReport,
      lastReportAt,
      otherUsersUpdates,
      historyByAuthor,
      hasConflict,
      warnings,
    });
  }

  async submit(user: AuthUser, projectId: string, dto: SubmitReportDto) {
    const tenantId = user.tenantId!;
    const project = await this.prisma.project.findFirst({ where: { ...visibleProjects(user), id: projectId } });
    if (!project) throw new NotFoundException();

    const { hasExplicitEditedTabs, tabs } = this.resolveTabs(user, dto, true);

    const existingPending = await this.prisma.report.findFirst({
      where: { tenantId, projectId, authorId: user.id, status: 'PENDING' },
    });

    const { deltaPayload } = this.buildDeltaAndValidate(
      dto,
      tabs,
      hasExplicitEditedTabs,
      project,
      (existingPending?.payload as Record<string, unknown> | undefined) ?? null,
    );

    const [authorRecord, tenant] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: user.id },
        select: { name: true, department: { select: { name: true, nameEn: true } } },
      }),
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
    ]);

    const authorName = authorRecord?.name ?? user.name;
    const authorDepartment = authorRecord?.department?.name ?? null;
    const authorDepartmentEn = authorRecord?.department?.nameEn ?? null;
    const autoApprove = user.role === 'ADMIN' || !tenant.requireApproval;

    // Issue 3 & 25: if staff already has a pending report on this project, update it in place
    if (!autoApprove && existingPending) {
      const mergedPayload = {
        ...((existingPending.payload ?? {}) as Record<string, unknown>),
        ...deltaPayload,
      };
      const mergedTabs = Array.from(
        new Set([...(existingPending.editedTabs ?? []), ...tabs.filter((t) => t !== 'info')]),
      );
      const updated = await this.prisma.report.update({
        where: { id: existingPending.id },
        data: {
          payload: mergedPayload as Prisma.InputJsonValue,
          editedTabs: mergedTabs,
          authorName,
          authorDepartment,
          authorDepartmentEn,
          updatedAt: new Date(),
        },
      });
      await this.audit.log(user, 'report.submit', 'Report', updated.id, project.componentName);
      return plain(updated);
    }

    const applyAdminInfo = autoApprove && user.role === 'ADMIN' && tabs.includes('info');
    if (applyAdminInfo) {
      await this.checkAdminInfoRefs(tenantId, dto);
    }

    const prev = await this.prisma.report.findFirst({
      where: { tenantId, projectId, authorId: user.id },
      orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
      select: { id: true, version: true },
    });
    const version = (prev?.version ?? 0) + 1;
    const supersedesId = prev?.id ?? null;

    const report = await this.prisma.$transaction(async (tx) => {
      const r = await tx.report.create({
        data: {
          tenantId,
          projectId,
          authorId: user.id,
          authorName,
          authorDepartment,
          authorDepartmentEn,
          payload: deltaPayload as Prisma.InputJsonValue,
          editedTabs: tabs.filter((t) => t !== 'info'),
          version,
          supersedesId,
          status: autoApprove ? 'APPROVED' : 'PENDING',
          reviewerId: autoApprove ? user.id : null,
          reviewedAt: autoApprove ? new Date() : null,
        },
      });

      if (autoApprove) {
        const projectUpdateData: Record<string, unknown> = { ...deltaPayload };
        if (applyAdminInfo) {
          Object.assign(projectUpdateData, this.extractAdminInfoData(dto));
          if (dto.departmentId !== undefined) {
            projectUpdateData.department = dto.departmentId
              ? { connect: { id: dto.departmentId } }
              : { disconnect: true };
          }
        }

        if (Object.keys(projectUpdateData).length > 0) {
          await tx.project.update({
            where: { id: projectId, tenantId },
            data: projectUpdateData as any,
          });
        }

        if (applyAdminInfo && dto.extraDepartmentIds !== undefined) {
          const primary = dto.departmentId !== undefined ? dto.departmentId : project.departmentId;
          const extra = [...new Set(dto.extraDepartmentIds)].filter((d) => d !== primary);
          await tx.projectDepartment.deleteMany({ where: { projectId, project: { tenantId } } });
          if (extra.length) {
            await tx.projectDepartment.createMany({
              data: extra.map((departmentId) => ({ projectId, departmentId })),
            });
          }
        }

        if (applyAdminInfo && dto.assigneeIds !== undefined) {
          const assignees = [...new Set(dto.assigneeIds)];
          await tx.projectAssignment.deleteMany({ where: { projectId, project: { tenantId } } });
          if (assignees.length) {
            await tx.projectAssignment.createMany({
              data: assignees.map((userId) => ({ projectId, userId })),
            });
          }
        }
      }

      return r;
    });

    await this.audit.log(user, 'report.submit', 'Report', report.id, project.componentName);
    if (autoApprove) {
      await this.events.scanProject(tenantId, projectId);
    } else {
      // Issue 21: notify active municipality admins when a new pending report is submitted
      const admins = await this.notifications.admins(tenantId);
      await this.notifications.send(tenantId, admins, {
        type: 'REPORT_SUBMITTED',
        title: `تقرير متابعة جديد: ${project.componentName}`,
        titleEn: `New monitoring report: ${project.componentName}`,
        body: `بانتظار الاعتماد من ${authorName}`,
        bodyEn: `Awaiting approval from ${authorName}`,
        link: `/admin/reports/${report.id}`,
      });
    }

    return plain(report);
  }

  /** Update an existing PENDING report in place (own pending report for STAFF; any tenant pending report for ADMIN). */
  async updatePending(user: AuthUser, id: string, dto: SubmitReportDto) {
    const tenantId = user.tenantId!;
    const ownerFilter = user.role === 'STAFF' ? { authorId: user.id } : {};
    const existing = await this.prisma.report.findFirst({
      where: { id, tenantId, ...ownerFilter },
      include: { project: true },
    });
    if (!existing) throw new NotFoundException();
    if (existing.status !== 'PENDING') throw new ConflictException({ code: 'ALREADY_REVIEWED' });

    // For STAFF, also verify they still have visibility on the project
    if (user.role === 'STAFF') {
      const visible = await this.prisma.project.findFirst({
        where: { ...visibleProjects(user), id: existing.projectId },
        select: { id: true },
      });
      if (!visible) throw new NotFoundException();
    }

    const { hasExplicitEditedTabs, tabs } = this.resolveTabs(user, dto, false);
    const { deltaPayload } = this.buildDeltaAndValidate(
      dto,
      tabs,
      hasExplicitEditedTabs,
      existing.project,
      (existing.payload as Record<string, unknown> | undefined) ?? null,
    );

    const mergedPayload = {
      ...((existing.payload ?? {}) as Record<string, unknown>),
      ...deltaPayload,
    };
    const mergedTabs = Array.from(
      new Set([...(existing.editedTabs ?? []), ...tabs.filter((t) => t !== 'info')]),
    );

    let snapshotUpdate: { authorName?: string; authorDepartment?: string | null; authorDepartmentEn?: string | null } = {};
    if (existing.authorId === user.id) {
      const authorRecord = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { name: true, department: { select: { name: true, nameEn: true } } },
      });
      snapshotUpdate = {
        authorName: authorRecord?.name ?? user.name,
        authorDepartment: authorRecord?.department?.name ?? null,
        authorDepartmentEn: authorRecord?.department?.nameEn ?? null,
      };
    }

    const updated = await this.prisma.report.update({
      where: { id: existing.id },
      data: {
        payload: mergedPayload as Prisma.InputJsonValue,
        editedTabs: mergedTabs,
        ...snapshotUpdate,
        updatedAt: new Date(),
      },
    });
    await this.audit.log(user, 'report.submit', 'Report', updated.id, existing.project.componentName);
    return plain(updated);
  }

  /** Admins see every report in the municipality; staff only their own. */
  async list(user: AuthUser, filters: { status?: string; projectId?: string }) {
    const tenantId = user.tenantId!;
    const where: Prisma.ReportWhereInput = { tenantId };
    if (user.role === 'STAFF') where.authorId = user.id;
    if (filters.status) where.status = filters.status as any;
    if (filters.projectId) where.projectId = filters.projectId;

    const [items, allPending] = await Promise.all([
      this.prisma.report.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: {
          project: { select: { id: true, componentName: true, programName: true, status: true, completionPercent: true } },
          author: { select: { id: true, name: true, department: { select: { name: true, nameEn: true } } } },
          reviewer: { select: { id: true, name: true } },
        },
      }),
      this.prisma.report.findMany({
        where: { tenantId, status: 'PENDING' },
        select: { id: true, projectId: true, authorId: true, authorName: true },
      }),
    ]);

    const pendingAuthorsByProject = new Map<string, Set<string>>();
    const pendingCountByProject = new Map<string, number>();
    for (const p of allPending) {
      const key = getAuthorKey(p);
      let set = pendingAuthorsByProject.get(p.projectId);
      if (!set) {
        set = new Set();
        pendingAuthorsByProject.set(p.projectId, set);
      }
      set.add(key);
      pendingCountByProject.set(p.projectId, (pendingCountByProject.get(p.projectId) ?? 0) + 1);
    }

    const enriched = items.map((r) => ({
      ...r,
      hasConflict: (pendingAuthorsByProject.get(r.projectId)?.size ?? 0) > 1,
      pendingCountForProject: pendingCountByProject.get(r.projectId) ?? 0,
    }));

    return plain(enriched);
  }

  async get(user: AuthUser, id: string) {
    const tenantId = user.tenantId!;
    const report = await this.prisma.report.findFirst({
      where: { id, tenantId, ...(user.role === 'STAFF' ? { authorId: user.id } : {}) },
      include: {
        project: true,
        author: { select: { id: true, name: true, email: true, department: { select: { name: true, nameEn: true } } } },
        reviewer: { select: { id: true, name: true } },
      },
    });
    if (!report) throw new NotFoundException();

    const allProjectReports = await this.prisma.report.findMany({
      where: { tenantId, projectId: report.projectId },
      orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
      include: {
        author: { select: { id: true, name: true, department: { select: { name: true, nameEn: true } } } },
        reviewer: { select: { id: true, name: true } },
      },
    });

    const reportAuthorKey = getAuthorKey(report);
    const authorHistory = allProjectReports.filter((r) => getAuthorKey(r) === reportAuthorKey);

    const peerReports =
      user.role === 'ADMIN'
        ? buildPeerUpdates(
            allProjectReports.filter((r) => getAuthorKey(r) !== reportAuthorKey),
            '__none__',
          )
        : [];

    const reportPayload = ((report.payload ?? {}) as Record<string, unknown>);
    const reportKeys = Object.keys(reportPayload);

    const otherPendingExists = allProjectReports.some(
      (r) => getAuthorKey(r) !== reportAuthorKey && r.status === 'PENDING',
    );
    const otherPayloadDiffers = peerReports.some((peer) => {
      const peerPayload = ((peer.latestReport.payload ?? {}) as Record<string, unknown>);
      return reportKeys.some(
        (k) => k in peerPayload && JSON.stringify(peerPayload[k]) !== JSON.stringify(reportPayload[k]),
      );
    });
    const hasConflict = otherPendingExists || otherPayloadDiffers;

    const currentWarnings = computeProjectWarnings(report.project, allProjectReports.length);
    const proposedProject = { ...report.project, ...reportPayload };
    const proposedWarnings = computeProjectWarnings(proposedProject, allProjectReports.length);
    const warnings = mergeWarnings(currentWarnings, proposedWarnings);

    return plain({
      ...report,
      authorHistory,
      peerReports,
      hasConflict,
      warnings,
    });
  }

  async approve(user: AuthUser, id: string, note?: string) {
    const tenantId = user.tenantId!;
    const { projectName, projectId } = await this.prisma.$transaction(async (tx) => {
      const report = await tx.report.findFirst({
        where: { id, tenantId },
        include: { project: { select: { componentName: true } } },
      });
      if (!report) throw new NotFoundException();
      if (report.status !== 'PENDING') throw new ConflictException({ code: 'ALREADY_REVIEWED' });

      const updated = await tx.report.updateMany({
        where: { id, tenantId, status: 'PENDING' },
        data: { status: 'APPROVED', reviewerId: user.id, reviewedAt: new Date(), reviewNote: note },
      });
      if (updated.count === 0) throw new ConflictException({ code: 'ALREADY_REVIEWED' });

      const allowedFields = new Set<string>(
        report.editedTabs?.length
          ? report.editedTabs.flatMap((t) => (t in TAB_FIELDS ? TAB_FIELDS[t as ReportTab] : []))
          : PROGRESS_FIELDS,
      );
      const rawPayload = ((report.payload ?? {}) as Record<string, unknown>);
      const applyData: Record<string, unknown> = {};
      for (const f of PROGRESS_FIELDS) {
        if (allowedFields.has(f) && rawPayload[f] !== undefined) {
          applyData[f] = rawPayload[f];
        }
      }

      if (Object.keys(applyData).length > 0) {
        await tx.project.updateMany({
          where: { id: report.projectId, tenantId },
          data: applyData as any,
        });
      }
      return { projectName: report.project.componentName, projectId: report.projectId };
    });
    await this.audit.log(user, 'report.approve', 'Report', id, projectName);
    await this.events.scanProject(tenantId, projectId);
    return { ok: true };
  }

  async reject(user: AuthUser, id: string, note: string) {
    const tenantId = user.tenantId!;
    const projectName = await this.prisma.$transaction(async (tx) => {
      const report = await tx.report.findFirst({
        where: { id, tenantId },
        include: { project: { select: { componentName: true } } },
      });
      if (!report) throw new NotFoundException();
      if (report.status !== 'PENDING') throw new ConflictException({ code: 'ALREADY_REVIEWED' });

      const updated = await tx.report.updateMany({
        where: { id, tenantId, status: 'PENDING' },
        data: { status: 'REJECTED', reviewerId: user.id, reviewedAt: new Date(), reviewNote: note },
      });
      if (updated.count === 0) throw new ConflictException({ code: 'ALREADY_REVIEWED' });
      return report.project.componentName;
    });
    await this.audit.log(user, 'report.reject', 'Report', id, projectName);
    return { ok: true };
  }

  /** Staff can withdraw their own pending report; admins can withdraw any pending report in their tenant. */
  async withdraw(user: AuthUser, id: string) {
    const tenantId = user.tenantId!;
    const ownerFilter = user.role === 'STAFF' ? { authorId: user.id } : {};
    const report = await this.prisma.report.findFirst({
      where: { id, tenantId, ...ownerFilter },
      include: { project: { select: { componentName: true } } },
    });
    if (!report) throw new NotFoundException();
    if (report.status !== 'PENDING') throw new ConflictException({ code: 'ALREADY_REVIEWED' });

    const deleted = await this.prisma.report.deleteMany({
      where: { id, tenantId, status: 'PENDING', ...ownerFilter },
    });
    if (deleted.count === 0) throw new ConflictException({ code: 'ALREADY_REVIEWED' });

    await this.audit.log(user, 'report.withdraw', 'Report', id, report.project.componentName);
    return { ok: true };
  }
}
