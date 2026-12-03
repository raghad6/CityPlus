import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import type { SummaryData } from '../summaries/summaries.service';
import {
  buildPasswordResetEmail,
  buildProjectAlertEmail,
  buildSummaryReportEmail,
  ProjectAlertType,
} from './mail.templates';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface SendMailOptions {
  tenantId?: string | null;
  type: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: MailAttachment[];
}

export interface SendMailResult {
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  providerMessageId?: string | null;
  error?: string | null;
}

const DEFAULT_MAIL_FROM = 'CityPlus <noreply@cityplus.ps>';
const MAX_ERROR_LENGTH = 500;

function sanitizeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown SMTP error');
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_LENGTH);
}

@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly log = new Logger(MailService.name);
  private transporter: Transporter | null = null;
  private transporterKey: string | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleDestroy() {
    if (this.transporter) {
      try {
        this.transporter.close();
      } catch {
        // Ignore close errors during shutdown
      }
      this.transporter = null;
      this.transporterKey = null;
    }
  }

  /** First configured origin from WEB_ORIGIN (without trailing slash), falling back to localhost:3000. */
  getWebBaseUrl(): string {
    const raw = process.env.WEB_ORIGIN ?? '';
    const first = raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s !== '*')[0];
    return (first || 'http://localhost:3000').replace(/\/+$/, '');
  }

  private resolveSmtpConfig() {
    const host = (process.env.SMTP_HOST ?? '').trim();
    const rawPort = (process.env.SMTP_PORT ?? '').trim();
    const parsedPort = rawPort ? Number(rawPort) : 587;
    const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 587;
    const rawSecure = (process.env.SMTP_SECURE ?? '').trim().toLowerCase();
    const secure = rawSecure === 'true' ? true : rawSecure === 'false' ? false : port === 465;
    const user = (process.env.SMTP_USER ?? '').trim();
    const pass = process.env.SMTP_PASSWORD ?? '';
    const from = (process.env.MAIL_FROM ?? '').trim() || DEFAULT_MAIL_FROM;
    return { host, port, secure, user, pass, from };
  }

  private getTransporter(cfg: ReturnType<MailService['resolveSmtpConfig']>): Transporter {
    const key = `${cfg.host}|${cfg.port}|${cfg.secure}|${cfg.user}|${cfg.pass.length}`;
    if (this.transporter && this.transporterKey === key) {
      return this.transporter;
    }
    if (this.transporter) {
      try {
        this.transporter.close();
      } catch {
        // Ignore
      }
    }
    const auth = cfg.user || cfg.pass ? { user: cfg.user, pass: cfg.pass } : undefined;
    this.transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      ...(auth ? { auth } : {}),
    });
    this.transporterKey = key;
    return this.transporter;
  }

  private async recordDeliveryLog(data: {
    tenantId?: string | null;
    type: string;
    recipient: string;
    subject: string;
    status: 'SENT' | 'FAILED' | 'SKIPPED';
    providerMessageId?: string | null;
    error?: string | null;
  }) {
    try {
      await this.prisma.emailDeliveryLog.create({
        data: {
          tenantId: data.tenantId ?? null,
          type: data.type,
          recipient: data.recipient,
          subject: data.subject,
          status: data.status,
          providerMessageId: data.providerMessageId ?? null,
          error: data.error ?? null,
        },
      });
    } catch (e) {
      this.log.error(`Failed to persist EmailDeliveryLog: ${sanitizeError(e)}`);
    }
  }

  /**
   * Sends an email via SMTP and always records an EmailDeliveryLog row.
   * Never throws on missing SMTP config or transient SMTP transport errors.
   */
  async sendMail(options: SendMailOptions): Promise<SendMailResult> {
    const cfg = this.resolveSmtpConfig();
    if (!cfg.host) {
      const reason = 'SMTP_HOST not configured';
      this.log.debug(`Skipping ${options.type} email to ${options.to}: ${reason}`);
      await this.recordDeliveryLog({
        tenantId: options.tenantId,
        type: options.type,
        recipient: options.to,
        subject: options.subject,
        status: 'SKIPPED',
        error: reason,
      });
      return { status: 'SKIPPED', error: reason };
    }

    try {
      const transporter = this.getTransporter(cfg);
      const info = await transporter.sendMail({
        from: cfg.from,
        to: options.to,
        subject: options.subject,
        html: options.html,
        text: options.text,
        attachments: options.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
      });
      const providerMessageId = info?.messageId ? String(info.messageId) : null;
      await this.recordDeliveryLog({
        tenantId: options.tenantId,
        type: options.type,
        recipient: options.to,
        subject: options.subject,
        status: 'SENT',
        providerMessageId,
      });
      return { status: 'SENT', providerMessageId };
    } catch (err) {
      const safeErr = sanitizeError(err);
      this.log.warn(`Failed sending ${options.type} email to ${options.to}: ${safeErr}`);
      await this.recordDeliveryLog({
        tenantId: options.tenantId,
        type: options.type,
        recipient: options.to,
        subject: options.subject,
        status: 'FAILED',
        error: safeErr,
      });
      return { status: 'FAILED', error: safeErr };
    }
  }

  async sendPasswordReset(params: {
    tenantId?: string | null;
    email: string;
    name: string;
    rawToken: string;
    expiresMinutes?: number;
  }): Promise<SendMailResult> {
    const resetUrl = `${this.getWebBaseUrl()}/reset-password/${params.rawToken}`;
    const rendered = buildPasswordResetEmail({
      name: params.name,
      resetUrl,
      expiresMinutes: params.expiresMinutes ?? 30,
    });
    return this.sendMail({
      tenantId: params.tenantId ?? null,
      type: 'PASSWORD_RESET',
      to: params.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  }

  async sendProjectAlert(params: {
    tenantId: string;
    type: ProjectAlertType;
    email: string;
    recipientName: string;
    tenantName: string;
    tenantNameEn?: string | null;
    title: string;
    titleEn: string;
    body?: string | null;
    bodyEn?: string | null;
    link?: string | null;
  }): Promise<SendMailResult> {
    const linkUrl = params.link
      ? `${this.getWebBaseUrl()}${params.link.startsWith('/') ? '' : '/'}${params.link}`
      : null;
    const rendered = buildProjectAlertEmail({
      type: params.type,
      tenantName: params.tenantName,
      tenantNameEn: params.tenantNameEn,
      recipientName: params.recipientName,
      title: params.title,
      titleEn: params.titleEn,
      body: params.body,
      bodyEn: params.bodyEn,
      linkUrl,
    });
    return this.sendMail({
      tenantId: params.tenantId,
      type: params.type,
      to: params.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  }

  async sendSummaryReport(params: {
    tenantId: string;
    kind: 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
    email: string;
    tenantName: string;
    tenantNameEn?: string | null;
    summaryId: string;
    data: SummaryData;
    attachment: MailAttachment;
  }): Promise<SendMailResult> {
    const linkUrl = `${this.getWebBaseUrl()}/admin/summaries/${params.summaryId}`;
    const rendered = buildSummaryReportEmail({
      kind: params.kind,
      tenantName: params.tenantName,
      tenantNameEn: params.tenantNameEn,
      data: params.data,
      linkUrl,
    });
    return this.sendMail({
      tenantId: params.tenantId,
      type: `SUMMARY_${params.kind}`,
      to: params.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      attachments: [params.attachment],
    });
  }
}
