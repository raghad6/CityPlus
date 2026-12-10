import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ProjectStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { plain } from '../common/util';
import { ProjectDto, ProjectQueryDto, UpdateProjectDto } from './projects.dto';
import {
  buildPeerUpdates,
  CLOSED_STATUSES,
  computeProjectWarnings,
  TAB_FIELDS,
  validateFunding,
  validateStatusProgress,
  visibleProjects,
} from './project-rules';
import { ProjectEventsService } from '../project-events/project-events.service';

export type ProjectQuery = ProjectQueryDto;

/** Relations loaded with every project in lists and exports. */
export const listInclude = {
  department: { select: { id: true, name: true, nameEn: true } },
  departments: { select: { department: { select: { id: true, name: true, nameEn: true } } } },
  _count: { select: { reports: { where: { status: 'PENDING' } }, assignments: true } },
} satisfies Prisma.ProjectInclude;

@Injectable()
export class ProjectsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private events: ProjectEventsService) {}

  /** Turns the list filters (search, status, department, due date) into a database filter. */
  buildWhere(user: AuthUser, q: ProjectQuery): Prisma.ProjectWhereInput {
    const where: Prisma.ProjectWhereInput = { ...visibleProjects(user) };
    const and: Prisma.ProjectWhereInput[] = [];
    if (q.q) {
      and.push({
        OR: [
          { programName: { contains: q.q, mode: 'insensitive' } },
          { componentName: { contains: q.q, mode: 'insensitive' } },
          { programNumber: { contains: q.q } },
          { componentNumber: { contains: q.q } },
        ],
      });
    }
    if (q.status) where.status = { in: q.status.split(',') as any };
    if (q.departmentId === 'unassigned') {
      and.push({ departmentId: null });
    } else if (q.departmentId) {
      and.push({ OR: [{ departmentId: q.departmentId }, { departments: { some: { departmentId: q.departmentId } } }] });
    }
    if (q.planYear) where.planYear = Number(q.planYear);
    const now = new Date();
    if (q.due === 'overdue') {
      where.dueDate = { lt: now };
      and.push({ status: { notIn: CLOSED_STATUSES } });
    } else if (q.due === 'soon') {
      where.dueDate = { gte: now, lte: new Date(now.getTime() + 30 * 86400_000) };
      and.push({ status: { notIn: CLOSED_STATUSES } });
    }
    if (and.length) where.AND = and;
    return where;
  }

  async list(user: AuthUser, q: ProjectQuery) {
    const where = this.buildWhere(user, q);
    const take = Math.min(Number(q.pageSize) || 20, 200);
    const skip = (Math.max(Number(q.page) || 1, 1) - 1) * take;
    const orderBy: Prisma.ProjectOrderByWithRelationInput[] =
      q.sort === 'name' ? [{ componentName: 'asc' }]
      : q.sort === 'due' ? [{ dueDate: { sort: 'asc', nulls: 'last' } }]
      : q.sort === 'progress' ? [{ completionPercent: 'desc' }]
      : q.sort === 'cost' ? [{ totalCostK: { sort: 'desc', nulls: 'last' } }]
      : [{ updatedAt: 'desc' }];
    const include =
      user.role === 'STAFF'
        ? {
            ...listInclude,
            _count: { select: { reports: { where: { status: 'PENDING' as const, authorId: user.id } }, assignments: true } },
          }
        : listInclude;
    const [items, total] = await Promise.all([
      this.prisma.project.findMany({ where, include, orderBy, skip, take }),
      this.prisma.project.count({ where }),
    ]);
    return plain({ items, total, page: Math.floor(skip / take) + 1, pageSize: take });
  }

  async get(user: AuthUser, id: string) {
    const isStaff = user.role === 'STAFF';
    const tenantId = user.tenantId!;
    const project = await this.prisma.project.findFirst({
      where: { ...visibleProjects(user), id },
      include: {
        department: listInclude.department,
        departments: listInclude.departments,
        _count: {
          select: {
            reports: { where: isStaff ? { status: 'PENDING', authorId: user.id } : { status: 'PENDING' } },
            assignments: true,
          },
        },
        assignments: {
          select: {
            user: {
              select: {
                id: true,
                name: true,
                ...(isStaff ? {} : { email: true }),
                department: { select: { name: true, nameEn: true } },
              },
            },
          },
        },
        reports: {
          where: { tenantId, ...(isStaff ? { authorId: user.id } : {}) },
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: {
            author: { select: { id: true, name: true, department: { select: { name: true, nameEn: true } } } },
            reviewer: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!project) throw new NotFoundException();

    const [totalReportsCount, peerCandidateReports] = await Promise.all([
      this.prisma.report.count({ where: { tenantId, projectId: id } }),
      this.prisma.report.findMany({
        where: { tenantId, projectId: id, status: { in: ['PENDING', 'APPROVED'] } },
        orderBy: { createdAt: 'desc' },
        include: {
          author: { select: { id: true, name: true, department: { select: { name: true, nameEn: true } } } },
          reviewer: { select: { id: true, name: true } },
        },
      }),
    ]);

    const warnings = computeProjectWarnings(project, totalReportsCount);
    const peerUpdates = buildPeerUpdates(peerCandidateReports, user.id);

    return plain({ ...project, warnings, peerUpdates });
  }

  private async checkRefs(tenantId: string, dto: Partial<ProjectDto>) {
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

  private data(dto: Partial<ProjectDto>) {
    const { extraDepartmentIds, assigneeIds, departmentId, startDate, dueDate, ...rest } = dto;
    const data: Record<string, unknown> = { ...rest };
    if (startDate !== undefined) data.startDate = startDate ? new Date(startDate) : null;
    if (dueDate !== undefined) data.dueDate = dueDate ? new Date(dueDate) : null;
    if (data.status === 'COMPLETED' && data.completionPercent === undefined) data.completionPercent = 100;
    if (data.status === 'NOT_STARTED' && data.completionPercent === undefined) data.completionPercent = 0;
    return { data, departmentId };
  }

  async create(user: AuthUser, dto: ProjectDto) {
    const tenantId = user.tenantId!;
    if (!dto.departmentId?.trim()) {
      throw new BadRequestException({ code: 'DEPARTMENT_REQUIRED', fields: ['departmentId'] });
    }
    await this.checkRefs(tenantId, dto);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const planYear = dto.planYear ?? tenant.planYear;

    // Issue 8: prevent duplicate project name or component number in same tenant & planYear
    const dupOr: Prisma.ProjectWhereInput[] = [
      { componentName: { equals: dto.componentName.trim(), mode: 'insensitive' } },
    ];
    if (dto.componentNumber?.trim()) {
      dupOr.push({ componentNumber: { equals: dto.componentNumber.trim(), mode: 'insensitive' } });
    }
    const dup = await this.prisma.project.findFirst({
      where: { tenantId, planYear, OR: dupOr },
      select: { id: true, componentName: true, componentNumber: true },
    });
    if (dup) {
      throw new ConflictException({
        code: 'DUPLICATE_PROJECT',
        existingId: dup.id,
        existingName: dup.componentName,
        existingNumber: dup.componentNumber,
      });
    }

    const { data, departmentId } = this.data(dto);
    const effectiveStatus = (data.status as ProjectStatus | undefined) ?? 'NOT_STARTED';
    const effectiveCompletion = (data.completionPercent as number | undefined) ?? 0;
    validateStatusProgress(effectiveStatus, effectiveCompletion);
    validateFunding(dto);

    const extra = [...new Set(dto.extraDepartmentIds ?? [])].filter((d) => d !== departmentId);
    const project = await this.prisma.project.create({
      data: {
        ...(data as any),
        planYear,
        tenant: { connect: { id: tenantId } },
        department: departmentId ? { connect: { id: departmentId } } : undefined,
        departments: { create: extra.map((departmentId) => ({ departmentId })) },
        assignments: { create: [...new Set(dto.assigneeIds ?? [])].map((userId) => ({ userId })) },
      },
    });
    await this.audit.log(user, 'project.create', 'Project', project.id, project.componentName);
    await this.events.scanProject(tenantId, project.id);
    return this.get(user, project.id);
  }

  async update(user: AuthUser, id: string, dto: UpdateProjectDto) {
    const tenantId = user.tenantId!;
    const existing = await this.prisma.project.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException();
    await this.checkRefs(tenantId, dto);
    const { data, departmentId } = this.data(dto);

    if (dto.status !== undefined || dto.completionPercent !== undefined) {
      const effectiveStatus = (data.status as ProjectStatus | undefined) ?? existing.status;
      const effectiveCompletion =
        data.completionPercent !== undefined ? (data.completionPercent as number) : existing.completionPercent;
      validateStatusProgress(effectiveStatus, effectiveCompletion);
    }

    const hasFundingChange = TAB_FIELDS.funding.some((f) => (dto as any)[f] !== undefined);
    if (hasFundingChange) {
      validateFunding({
        localContributionK:
          dto.localContributionK !== undefined ? dto.localContributionK : existing.localContributionK,
        localBudgetLine: dto.localBudgetLine !== undefined ? dto.localBudgetLine : existing.localBudgetLine,
        partnerContributionK:
          dto.partnerContributionK !== undefined ? dto.partnerContributionK : existing.partnerContributionK,
        partnerName: dto.partnerName !== undefined ? dto.partnerName : existing.partnerName,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id, tenantId },
        data: {
          ...(data as any),
          ...(departmentId !== undefined
            ? { department: departmentId ? { connect: { id: departmentId } } : { disconnect: true } }
            : {}),
        },
      });
      if (dto.extraDepartmentIds) {
        const primary = departmentId !== undefined ? departmentId : existing.departmentId;
        const extra = [...new Set(dto.extraDepartmentIds)].filter((d) => d !== primary);
        await tx.projectDepartment.deleteMany({ where: { projectId: id, project: { tenantId } } });
        await tx.projectDepartment.createMany({ data: extra.map((departmentId) => ({ projectId: id, departmentId })) });
      }
      if (dto.assigneeIds) {
        await tx.projectAssignment.deleteMany({ where: { projectId: id, project: { tenantId } } });
        await tx.projectAssignment.createMany({ data: [...new Set(dto.assigneeIds)].map((userId) => ({ projectId: id, userId })) });
      }
    });
    await this.audit.log(user, 'project.update', 'Project', id, dto.componentName ?? existing.componentName);
    await this.events.scanProject(tenantId, id);
    return this.get(user, id);
  }

  async remove(user: AuthUser, id: string) {
    const tenantId = user.tenantId!;
    const existing = await this.prisma.project.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException();
    await this.prisma.project.delete({ where: { id, tenantId } });
    await this.audit.log(user, 'project.delete', 'Project', id, existing.componentName);
    return { ok: true };
  }

  /** Delete several projects; ids from another municipality are ignored. */
  async removeMany(user: AuthUser, ids: string[]) {
    const tenantId = user.tenantId!;
    const found = await this.prisma.project.findMany({
      where: { id: { in: ids }, tenantId },
      select: { id: true, componentName: true },
    });
    await this.prisma.project.deleteMany({ where: { id: { in: found.map((p) => p.id) }, tenantId } });
    for (const p of found) await this.audit.log(user, 'project.delete', 'Project', p.id, p.componentName);
    return { deleted: found.length };
  }
}
