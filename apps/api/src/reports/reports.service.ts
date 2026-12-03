import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { plain } from '../common/util';
import { PROGRESS_FIELDS, ProgressFieldsDto } from '../projects/projects.dto';
import { REASON_REQUIRED_STATUSES, visibleProjects } from '../projects/project-rules';
import { ProjectEventsService } from '../project-events/project-events.service';

/**
 * Progress-report workflow: staff submit proposed changes, an admin approves (changes are copied onto
 * the project) or rejects (with a reason). Admin reports, or municipalities without approval, apply at once.
 */
@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private events: ProjectEventsService) {}

  async submit(user: AuthUser, projectId: string, dto: ProgressFieldsDto) {
    const tenantId = user.tenantId!;
    const project = await this.prisma.project.findFirst({ where: { ...visibleProjects(user), id: projectId } });
    if (!project) throw new NotFoundException();

    // Required (**) fields from the municipality form
    const missing: string[] = [];
    if (!dto.status) missing.push('status');
    if (dto.spentK == null) missing.push('spentK');
    if (!dto.activities?.trim()) missing.push('activities');
    if (dto.localContributionK == null) missing.push('localContributionK');
    if (dto.partnerContributionK == null) missing.push('partnerContributionK');
    if (dto.status && REASON_REQUIRED_STATUSES.includes(dto.status) && !dto.nonExecutionReasons?.trim()) missing.push('nonExecutionReasons');
    if (missing.length) throw new BadRequestException({ code: 'REQUIRED_FIELDS', fields: missing });

    const pending = await this.prisma.report.findFirst({ where: { tenantId, projectId, authorId: user.id, status: 'PENDING' } });
    if (pending) throw new ConflictException({ code: 'REPORT_PENDING' });

    const payload: Record<string, unknown> = {};
    for (const f of PROGRESS_FIELDS) if ((dto as any)[f] !== undefined) payload[f] = (dto as any)[f];
    if (payload.status === 'COMPLETED' && payload.completionPercent === undefined) payload.completionPercent = 100;

    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const autoApprove = user.role === 'ADMIN' || !tenant.requireApproval;

    const report = await this.prisma.$transaction(async (tx) => {
      const r = await tx.report.create({
        data: {
          tenantId, projectId, authorId: user.id, payload: payload as Prisma.InputJsonValue,
          status: autoApprove ? 'APPROVED' : 'PENDING',
          reviewerId: autoApprove ? user.id : null,
          reviewedAt: autoApprove ? new Date() : null,
        },
      });
      if (autoApprove) await tx.project.update({ where: { id: projectId, tenantId }, data: payload as any });
      return r;
    });
    await this.audit.log(user, 'report.submit', 'Report', report.id, project.componentName);
    if (autoApprove) await this.events.scanProject(tenantId, projectId);
    return report;
  }

  /** Admins see every report in the municipality; staff only their own. */
  async list(user: AuthUser, filters: { status?: string; projectId?: string }) {
    const where: Prisma.ReportWhereInput = { tenantId: user.tenantId! };
    if (user.role === 'STAFF') where.authorId = user.id;
    if (filters.status) where.status = filters.status as any;
    if (filters.projectId) where.projectId = filters.projectId;
    const items = await this.prisma.report.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        project: { select: { id: true, componentName: true, programName: true, status: true, completionPercent: true } },
        author: { select: { id: true, name: true, department: { select: { name: true, nameEn: true } } } },
        reviewer: { select: { id: true, name: true } },
      },
    });
    return plain(items);
  }

  async get(user: AuthUser, id: string) {
    const report = await this.prisma.report.findFirst({
      where: { id, tenantId: user.tenantId!, ...(user.role === 'STAFF' ? { authorId: user.id } : {}) },
      include: {
        project: true,
        author: { select: { id: true, name: true, email: true, department: { select: { name: true, nameEn: true } } } },
        reviewer: { select: { id: true, name: true } },
      },
    });
    if (!report) throw new NotFoundException();
    return plain(report);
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

      await tx.project.updateMany({
        where: { id: report.projectId, tenantId },
        data: report.payload as any,
      });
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
