import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SummariesService } from '../summaries/summaries.service';
import { addDays, APP_TZ, localDate, localMidnight, monthStart } from '../common/time';

/** Events older than this when first noticed are recorded silently, so a first run doesn't flood people. */
const RECENT_MS = 7 * 86400_000;

/**
 * Background jobs:
 * - every 5 minutes: announce projects that started, reached their end date, or were completed
 *   (each event is announced once, in-app + email);
 * - Sunday 07:00: last week's report; the 1st of the month 07:00: last month's report (in-app + email when enabled).
 * Times use APP_TZ (default Asia/Hebron).
 */
@Injectable()
export class ProjectEventsService implements OnModuleDestroy {
  private log = new Logger(ProjectEventsService.name);
  private scanning = false;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private summaries: SummariesService,
  ) {}

  onModuleDestroy() {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async scheduledScan() {
    await this.scanAll();
  }

  /** Runs the event check now across all active tenants. Never throws. */
  async scanAll() {
    if (this.scanning) return;
    this.scanning = true;
    try {
      const tenants = await this.prisma.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
      for (const t of tenants) await this.scanTenant(t.id);
    } catch (e: any) {
      this.log.error(`Event scan failed: ${e?.message}`);
    } finally {
      this.scanning = false;
    }
  }

  /** Fire-and-forget version for bulk request handlers (e.g. Excel import). */
  scanSoon() {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      void this.scanAll();
    }, 500);
  }

  /** Evaluates lifecycle alerts for a single project immediately after a service mutation. Never throws. */
  async scanProject(tenantId: string, projectId: string) {
    try {
      await this.scanTenant(tenantId, projectId);
    } catch (e: any) {
      this.log.error(`Project event scan failed for ${projectId}: ${e?.message}`);
    }
  }

  async scanTenant(tenantId: string, projectId?: string) {
    const now = new Date();
    const recent = new Date(now.getTime() - RECENT_MS);
    const idFilter = projectId ? { id: projectId } : {};

    // Started: start date reached, not yet announced for this start date.
    const starting = await this.prisma.project.findMany({
      where: { tenantId, ...idFilter, startDate: { gte: recent, lte: now } },
      select: { id: true, componentName: true, startDate: true, startNotifiedAt: true, status: true },
    });
    for (const p of starting.filter((p) => !p.startNotifiedAt || p.startNotifiedAt < p.startDate!)) {
      const claimed = await this.prisma.project.updateMany({
        where: {
          id: p.id,
          tenantId,
          OR: [{ startNotifiedAt: null }, { startNotifiedAt: { lt: p.startDate! } }],
        },
        data: { startNotifiedAt: now },
      });
      if (claimed.count !== 1) continue;
      if (p.status !== 'CANCELLED') {
        await this.notifications.send(tenantId, await this.notifications.projectRecipients(tenantId, p.id), {
          type: 'PROJECT_STARTED',
          title: `بدأ المشروع: ${p.componentName}`,
          titleEn: `Project started: ${p.componentName}`,
          body: `تاريخ البدء ${p.startDate!.toISOString().slice(0, 10)}`,
          bodyEn: `Start date ${p.startDate!.toISOString().slice(0, 10)}`,
          link: `/{area}/projects/${p.id}`,
        });
      }
    }

    // End date reached: tell whether it finished on time or is now overdue.
    const ending = await this.prisma.project.findMany({
      where: { tenantId, ...idFilter, dueDate: { gte: recent, lte: now } },
      select: { id: true, componentName: true, dueDate: true, dueNotifiedAt: true, status: true, completionPercent: true },
    });
    for (const p of ending.filter((p) => !p.dueNotifiedAt || p.dueNotifiedAt < p.dueDate!)) {
      const claimed = await this.prisma.project.updateMany({
        where: {
          id: p.id,
          tenantId,
          OR: [{ dueNotifiedAt: null }, { dueNotifiedAt: { lt: p.dueDate! } }],
        },
        data: { dueNotifiedAt: now },
      });
      if (claimed.count !== 1) continue;
      if (p.status !== 'CANCELLED') {
        const done = p.status === 'COMPLETED';
        await this.notifications.send(tenantId, await this.notifications.projectRecipients(tenantId, p.id), {
          type: 'PROJECT_DUE',
          title: done ? `انتهى موعد المشروع وهو منجز: ${p.componentName}` : `انتهى موعد المشروع ولم يكتمل: ${p.componentName}`,
          titleEn: done ? `End date reached, project completed: ${p.componentName}` : `End date reached, not completed: ${p.componentName}`,
          body: `نسبة الإنجاز ${p.completionPercent}% · تاريخ الانتهاء ${p.dueDate!.toISOString().slice(0, 10)}`,
          bodyEn: `${p.completionPercent}% complete · end date ${p.dueDate!.toISOString().slice(0, 10)}`,
          link: `/{area}/projects/${p.id}`,
        });
      }
    }

    // Completed: status is COMPLETED and completedAt has not yet been recorded.
    const completed = await this.prisma.project.findMany({
      where: { tenantId, ...idFilter, status: 'COMPLETED', completedAt: null },
      select: { id: true, componentName: true, updatedAt: true, dueDate: true },
    });
    for (const p of completed) {
      const fresh = p.updatedAt >= recent;
      const claimed = await this.prisma.project.updateMany({
        where: { id: p.id, tenantId, status: 'COMPLETED', completedAt: null },
        data: { completedAt: fresh ? now : p.updatedAt },
      });
      if (claimed.count !== 1 || !fresh) continue;
      await this.notifications.send(tenantId, await this.notifications.projectRecipients(tenantId, p.id), {
        type: 'PROJECT_COMPLETED',
        title: `اكتمل المشروع: ${p.componentName}`,
        titleEn: `Project completed: ${p.componentName}`,
        body: p.dueDate ? `الموعد المخطط ${p.dueDate.toISOString().slice(0, 10)}` : undefined,
        bodyEn: p.dueDate ? `Planned end date ${p.dueDate.toISOString().slice(0, 10)}` : undefined,
        link: `/{area}/projects/${p.id}`,
      });
    }

    // Reopened: forget the completion so a later completion is announced again.
    await this.prisma.project.updateMany({
      where: { tenantId, ...idFilter, status: { not: 'COMPLETED' }, completedAt: { not: null } },
      data: { completedAt: null },
    });
  }

  /** Sunday 07:00: the 7 days before today. */
  @Cron('0 7 * * 0', { timeZone: APP_TZ })
  async weeklyReports() {
    const today = localDate(new Date());
    await this.periodReports('WEEKLY', localMidnight(addDays(today, -7)), localMidnight(today));
  }

  /** 1st of the month 07:00: the previous calendar month. */
  @Cron('0 7 1 * *', { timeZone: APP_TZ })
  async monthlyReports() {
    const today = localDate(new Date());
    await this.periodReports('MONTHLY', localMidnight(monthStart(today, -1)), localMidnight(monthStart(today)));
  }

  private async periodReports(kind: 'WEEKLY' | 'MONTHLY', start: Date, end: Date) {
    const tenants = await this.prisma.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, reportEmailEnabled: true },
    });
    for (const t of tenants) {
      try {
        if (await this.summaries.exists(t.id, kind, start)) continue;
        const report = await this.summaries.generate(t.id, kind, start, end);
        if (t.reportEmailEnabled) {
          await this.summaries.sendSummaryEmail(t.id, report.id);
        }
      } catch (e: any) {
        this.log.error(`${kind} report for tenant ${t.id} failed: ${e?.message}`);
      }
    }
  }
}
