import type { SummaryData } from '../summaries/summaries.service';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface PasswordResetTemplateInput {
  name: string;
  resetUrl: string;
  expiresMinutes: number;
}

export type ProjectAlertType = 'PROJECT_STARTED' | 'PROJECT_DUE' | 'PROJECT_COMPLETED';

export interface ProjectAlertTemplateInput {
  type: ProjectAlertType;
  tenantName: string;
  tenantNameEn?: string | null;
  recipientName: string;
  title: string;
  titleEn: string;
  body?: string | null;
  bodyEn?: string | null;
  linkUrl?: string | null;
}

export interface SummaryReportTemplateInput {
  kind: 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
  tenantName: string;
  tenantNameEn?: string | null;
  data: SummaryData;
  linkUrl: string;
}

function escapeHtml(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapLayout(headerAr: string, headerEn: string, arabicSection: string, englishSection: string): string {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(headerAr)} | ${escapeHtml(headerEn)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6f8;font-family:Tahoma,Arial,sans-serif;color:#1f2937;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f6f8;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="640" cellspacing="0" cellpadding="0" style="max-width:640px;width:100%;background-color:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e5e7eb;">
          <tr>
            <td style="background-color:#0e5e54;color:#ffffff;padding:20px 24px;text-align:right;" dir="rtl">
              <div style="font-size:13px;opacity:0.9;margin-bottom:4px;">City+ | منصة سيتي بلس البلدية</div>
              <div style="font-size:20px;font-weight:700;">${escapeHtml(headerAr)}</div>
              <div style="font-size:14px;opacity:0.9;margin-top:4px;" dir="ltr">${escapeHtml(headerEn)}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;text-align:right;line-height:1.7;font-size:15px;" dir="rtl">
              ${arabicSection}
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px;">
              <hr style="border:none;border-top:1px solid #e5e7eb;margin:0;" />
            </td>
          </tr>
          <tr>
            <td style="padding:24px;text-align:left;line-height:1.6;font-size:14px;color:#374151;" dir="ltr">
              ${englishSection}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f9fafb;padding:14px 24px;text-align:center;font-size:12px;color:#6b7280;">
              City+ Municipal Development Tracking Platform &middot; رسالة آلية من منصة City+
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildPasswordResetEmail(input: PasswordResetTemplateInput): RenderedEmail {
  const safeName = escapeHtml(input.name);
  const safeUrl = escapeHtml(input.resetUrl);
  const mins = input.expiresMinutes;

  const subject = 'إعادة تعيين كلمة المرور — City+ | Password Reset';

  const arabicSection = `
    <p style="margin:0 0 12px;">مرحباً <strong>${safeName}</strong>،</p>
    <p style="margin:0 0 16px;">تلقينا طلباً لإعادة تعيين كلمة المرور الخاصة بحسابك في منصة <strong>City+</strong>. يرجى الضغط على الزر أدناه لاختيار كلمة مرور جديدة:</p>
    <p style="margin:20px 0;text-align:center;">
      <a href="${safeUrl}" style="display:inline-block;background-color:#0e5e54;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:6px;font-weight:700;">إعادة تعيين كلمة المرور</a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:#4b5563;">هذا الرابط صالح لمدة <strong>${mins} دقيقة</strong> فقط وللاستخدام مرة واحدة.</p>
    <p style="margin:0 0 8px;font-size:12px;color:#6b7280;word-break:break-all;">أو انسخ الرابط: <a href="${safeUrl}" style="color:#0e5e54;">${safeUrl}</a></p>
    <p style="margin:12px 0 0;font-size:13px;color:#6b7280;">إذا لم تطلب إعادة تعيين كلمة المرور، يمكنك تجاهل هذه الرسالة بأمان.</p>
  `;

  const englishSection = `
    <p style="margin:0 0 12px;">Hello <strong>${safeName}</strong>,</p>
    <p style="margin:0 0 16px;">We received a request to reset your <strong>City+</strong> password. Click the button below to choose a new password:</p>
    <p style="margin:20px 0;text-align:center;">
      <a href="${safeUrl}" style="display:inline-block;background-color:#0e5e54;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:6px;font-weight:700;">Reset Password</a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:#4b5563;">This link expires in <strong>${mins} minutes</strong> and can only be used once.</p>
    <p style="margin:0 0 8px;font-size:12px;color:#6b7280;word-break:break-all;">Or open: <a href="${safeUrl}" style="color:#0e5e54;">${safeUrl}</a></p>
    <p style="margin:12px 0 0;font-size:13px;color:#6b7280;">If you did not request a password reset, you may safely ignore this email.</p>
  `;

  const html = wrapLayout('إعادة تعيين كلمة المرور', 'Password Reset Request', arabicSection, englishSection);
  const text = [
    `مرحباً ${input.name}،`,
    `لإعادة تعيين كلمة المرور في منصة City+ (صالح لمدة ${mins} دقيقة):`,
    input.resetUrl,
    '',
    `Hello ${input.name},`,
    `To reset your City+ password (valid for ${mins} minutes):`,
    input.resetUrl,
  ].join('\n');

  return { subject, html, text };
}

const ALERT_BADGE: Record<ProjectAlertType, { ar: string; en: string; color: string; bg: string }> = {
  PROJECT_STARTED: { ar: 'بدء المشروع', en: 'Project Started', color: '#065f46', bg: '#d1fae5' },
  PROJECT_DUE: { ar: 'موعد الانتهاء', en: 'Project Due', color: '#92400e', bg: '#fef3c7' },
  PROJECT_COMPLETED: { ar: 'اكتمال المشروع', en: 'Project Completed', color: '#1e40af', bg: '#dbeafe' },
};

export function buildProjectAlertEmail(input: ProjectAlertTemplateInput): RenderedEmail {
  const badge = ALERT_BADGE[input.type];
  const subject = `${input.title} | ${input.titleEn}`;
  const tenantDisplayAr = escapeHtml(input.tenantName);
  const tenantDisplayEn = escapeHtml(input.tenantNameEn || input.tenantName);
  const safeName = escapeHtml(input.recipientName);
  const safeLink = input.linkUrl ? escapeHtml(input.linkUrl) : null;

  const arabicSection = `
    <div style="margin-bottom:12px;">
      <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;color:${badge.color};background-color:${badge.bg};">${badge.ar}</span>
      <span style="font-size:13px;color:#6b7280;margin-right:8px;">${tenantDisplayAr}</span>
    </div>
    <p style="margin:0 0 10px;">مرحباً <strong>${safeName}</strong>،</p>
    <p style="margin:0 0 10px;font-size:16px;font-weight:700;color:#111827;">${escapeHtml(input.title)}</p>
    ${input.body ? `<p style="margin:0 0 16px;color:#374151;">${escapeHtml(input.body)}</p>` : ''}
    ${
      safeLink
        ? `<p style="margin:18px 0 0;"><a href="${safeLink}" style="display:inline-block;background-color:#0e5e54;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:700;">عرض تفاصيل المشروع</a></p>`
        : ''
    }
  `;

  const englishSection = `
    <div style="margin-bottom:12px;">
      <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;color:${badge.color};background-color:${badge.bg};">${badge.en}</span>
      <span style="font-size:13px;color:#6b7280;margin-left:8px;">${tenantDisplayEn}</span>
    </div>
    <p style="margin:0 0 10px;">Hello <strong>${safeName}</strong>,</p>
    <p style="margin:0 0 10px;font-size:15px;font-weight:700;color:#111827;">${escapeHtml(input.titleEn)}</p>
    ${input.bodyEn ? `<p style="margin:0 0 16px;color:#374151;">${escapeHtml(input.bodyEn)}</p>` : ''}
    ${
      safeLink
        ? `<p style="margin:18px 0 0;"><a href="${safeLink}" style="display:inline-block;background-color:#0e5e54;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:700;">View Project Details</a></p>`
        : ''
    }
  `;

  const html = wrapLayout(`تنبيه مشروع — ${badge.ar}`, `Project Alert — ${badge.en}`, arabicSection, englishSection);
  const text = [
    `${input.tenantName} — ${input.title}`,
    input.body ?? '',
    input.linkUrl ?? '',
    '',
    `${input.tenantNameEn || input.tenantName} — ${input.titleEn}`,
    input.bodyEn ?? '',
    input.linkUrl ?? '',
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

const SUMMARY_KIND_LABELS: Record<'WEEKLY' | 'MONTHLY' | 'CUSTOM', { ar: string; en: string }> = {
  WEEKLY: { ar: 'التقرير الأسبوعي', en: 'Weekly Performance Summary' },
  MONTHLY: { ar: 'التقرير الشهري', en: 'Monthly Performance Summary' },
  CUSTOM: { ar: 'تقرير الأداء الدوري', en: 'Performance Summary Report' },
};

export function buildSummaryReportEmail(input: SummaryReportTemplateInput): RenderedEmail {
  const labels = SUMMARY_KIND_LABELS[input.kind];
  const d = input.data;
  const t = d.totals;
  const startDay = d.periodStart.slice(0, 10);
  const endDay = d.periodEnd.slice(0, 10);
  const tenantAr = escapeHtml(input.tenantName);
  const tenantEn = escapeHtml(input.tenantNameEn || input.tenantName);
  const safeLink = escapeHtml(input.linkUrl);

  const subject = `${labels.ar} — ${input.tenantName} (${startDay}) | ${labels.en}`;

  const kpiRowsAr = [
    ['إجمالي المشاريع', t.projects],
    ['متوسط نسبة الإنجاز', `${t.avgCompletion}%`],
    ['مشاريع مفتوحة', t.open],
    ['مشاريع منجزة', t.completed],
    ['مشاريع متأخرة', t.overdue],
    ['بدأت خلال الفترة', t.startedInPeriod],
    ['اكتملت خلال الفترة', t.completedInPeriod],
    ['تقارير المتابعة خلال الفترة', t.reportsInPeriod],
    ['التكلفة السنوية (×1000$)', t.yearCostK],
    ['المصروف الفعلي (×1000$)', t.spentK],
  ]
    .map(
      ([k, v]) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#374151;">${escapeHtml(k)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:700;color:#111827;text-align:left;">${escapeHtml(v)}</td>
      </tr>`,
    )
    .join('');

  const kpiRowsEn = [
    ['Total Projects', t.projects],
    ['Average Completion', `${t.avgCompletion}%`],
    ['Open Projects', t.open],
    ['Completed Projects', t.completed],
    ['Overdue Projects', t.overdue],
    ['Started in Period', t.startedInPeriod],
    ['Completed in Period', t.completedInPeriod],
    ['Progress Reports Submitted', t.reportsInPeriod],
    ['Annual Budget (×1000$)', t.yearCostK],
    ['Actual Spent (×1000$)', t.spentK],
  ]
    .map(
      ([k, v]) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#374151;">${escapeHtml(k)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:700;color:#111827;text-align:right;">${escapeHtml(v)}</td>
      </tr>`,
    )
    .join('');

  const arabicSection = `
    <p style="margin:0 0 8px;font-size:16px;font-weight:700;">${labels.ar} — ${tenantAr}</p>
    <p style="margin:0 0 16px;font-size:13px;color:#4b5563;">الفترة: <strong>${escapeHtml(startDay)}</strong> إلى <strong>${escapeHtml(endDay)}</strong> (غير شامل)</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e5e7eb;border-radius:6px;border-collapse:collapse;margin-bottom:16px;">
      <thead>
        <tr style="background-color:#f3f4f6;">
          <th style="padding:8px 12px;text-align:right;font-size:13px;color:#111827;">المؤشر</th>
          <th style="padding:8px 12px;text-align:left;font-size:13px;color:#111827;">القيمة</th>
        </tr>
      </thead>
      <tbody>${kpiRowsAr}</tbody>
    </table>
    <p style="margin:0 0 16px;font-size:13px;color:#4b5563;">مرفق ملف Excel (.xlsx) يحتوي على كافة التفاصيل حسب الحالة والقسم والمشاريع.</p>
    <p style="margin:0;">
      <a href="${safeLink}" style="display:inline-block;background-color:#0e5e54;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:700;">فتح التقرير في المنصة</a>
    </p>
  `;

  const englishSection = `
    <p style="margin:0 0 8px;font-size:15px;font-weight:700;">${labels.en} — ${tenantEn}</p>
    <p style="margin:0 0 16px;font-size:13px;color:#4b5563;">Period: <strong>${escapeHtml(startDay)}</strong> to <strong>${escapeHtml(endDay)}</strong> (exclusive)</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e5e7eb;border-radius:6px;border-collapse:collapse;margin-bottom:16px;">
      <thead>
        <tr style="background-color:#f3f4f6;">
          <th style="padding:8px 12px;text-align:left;font-size:13px;color:#111827;">Metric</th>
          <th style="padding:8px 12px;text-align:right;font-size:13px;color:#111827;">Value</th>
        </tr>
      </thead>
      <tbody>${kpiRowsEn}</tbody>
    </table>
    <p style="margin:0 0 16px;font-size:13px;color:#4b5563;">An Excel (.xlsx) workbook with full project, status, and department breakdowns is attached.</p>
    <p style="margin:0;">
      <a href="${safeLink}" style="display:inline-block;background-color:#0e5e54;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:700;">Open Report Online</a>
    </p>
  `;

  const html = wrapLayout(labels.ar, labels.en, arabicSection, englishSection);
  const text = [
    `${labels.ar} — ${input.tenantName} (${startDay} → ${endDay})`,
    `المشاريع: ${t.projects} | متوسط الإنجاز: ${t.avgCompletion}% | منجزة: ${t.completed} | متأخرة: ${t.overdue}`,
    input.linkUrl,
    '',
    `${labels.en} — ${input.tenantNameEn || input.tenantName} (${startDay} → ${endDay})`,
    `Projects: ${t.projects} | Avg Completion: ${t.avgCompletion}% | Completed: ${t.completed} | Overdue: ${t.overdue}`,
    input.linkUrl,
  ].join('\n');

  return { subject, html, text };
}
