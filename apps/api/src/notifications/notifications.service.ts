import { Injectable } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { ProjectAlertType } from '../mail/mail.templates';

export interface NotificationRecipient {
  id: string;
  role: string;
  email: string;
  name: string;
}

interface NotificationInput {
  type: NotificationType;
  title: string;
  titleEn: string;
  body?: string;
  bodyEn?: string;
  /** Web path; `{area}` is replaced with "admin" or "portal" for each recipient. */
  link?: string;
}

const PROJECT_EMAIL_ALERT_TYPES = new Set<NotificationType>([
  'PROJECT_STARTED',
  'PROJECT_DUE',
  'PROJECT_COMPLETED',
]);

/**
 * In-app notifications and project lifecycle email alerts.
 * Every lifecycle event goes through `send`, which persists in-app notifications
 * and dispatches bilingual Arabic RTL + English emails via MailService.
 */
@Injectable()
export class NotificationsService {
  constructor(private prisma: PrismaService, private mail: MailService) {}

  /** The people to tell about a project: the municipality's active admins plus active staff assigned to it. */
  async projectRecipients(tenantId: string, projectId: string): Promise<NotificationRecipient[]> {
    return this.prisma.user.findMany({
      where: {
        tenantId,
        status: 'ACTIVE',
        OR: [{ role: 'ADMIN' }, { assignments: { some: { projectId, project: { tenantId } } } }],
      },
      select: { id: true, role: true, email: true, name: true },
    });
  }

  async admins(tenantId: string): Promise<NotificationRecipient[]> {
    return this.prisma.user.findMany({
      where: { tenantId, status: 'ACTIVE', role: 'ADMIN' },
      select: { id: true, role: true, email: true, name: true },
    });
  }

  async send(tenantId: string, recipients: NotificationRecipient[], n: NotificationInput) {
    if (!recipients.length) return;
    await this.prisma.notification.createMany({
      data: recipients.map((u) => ({
        tenantId,
        userId: u.id,
        type: n.type,
        title: n.title,
        titleEn: n.titleEn,
        body: n.body,
        bodyEn: n.bodyEn,
        link: n.link?.replace('{area}', u.role === 'ADMIN' ? 'admin' : 'portal'),
      })),
    });

    if (PROJECT_EMAIL_ALERT_TYPES.has(n.type)) {
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true, nameEn: true },
      });
      const tenantName = tenant?.name ?? 'City+';
      const tenantNameEn = tenant?.nameEn ?? null;
      const alertType = n.type as ProjectAlertType;

      for (const u of recipients) {
        if (!u.email) continue;
        const resolvedLink = n.link?.replace('{area}', u.role === 'ADMIN' ? 'admin' : 'portal') ?? null;
        await this.mail.sendProjectAlert({
          tenantId,
          type: alertType,
          email: u.email,
          recipientName: u.name,
          tenantName,
          tenantNameEn,
          title: n.title,
          titleEn: n.titleEn,
          body: n.body ?? null,
          bodyEn: n.bodyEn ?? null,
          link: resolvedLink,
        });
      }
    }
  }

  list(tenantId: string, userId: string, unreadOnly: boolean) {
    return this.prisma.notification.findMany({
      where: { tenantId, userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
  }

  async unreadCount(tenantId: string, userId: string) {
    return { count: await this.prisma.notification.count({ where: { tenantId, userId, readAt: null } }) };
  }

  async markRead(tenantId: string, userId: string, id: string) {
    await this.prisma.notification.updateMany({ where: { id, tenantId, userId, readAt: null }, data: { readAt: new Date() } });
    return { ok: true };
  }

  async markAllRead(tenantId: string, userId: string) {
    await this.prisma.notification.updateMany({ where: { tenantId, userId, readAt: null }, data: { readAt: new Date() } });
    return { ok: true };
  }
}
