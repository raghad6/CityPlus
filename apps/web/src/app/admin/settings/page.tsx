'use client';

import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { Badge, Button, Card, CardHeader, Field, Input, Loading, PageHeader, Progress, Textarea, Toggle } from '@/components/ui';
import { useSaveSettings, useSettings } from '@/features/settings/hooks';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 20;

function parseRecipientEmails(raw: string): { emails: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const unique = Array.from(new Set(tokens));
  const invalid = unique.filter((email) => !EMAIL_RE.test(email));
  return { emails: unique, invalid };
}

export default function SettingsPage() {
  const { t } = useI18n();
  const { data, isLoading } = useSettings();
  const [form, setForm] = useState({
    name: '',
    nameEn: '',
    city: '',
    logoUrl: '',
    planYear: '',
    requireApproval: true,
    reportEmailEnabled: false,
    reportRecipientEmailsText: '',
  });
  const [emailError, setEmailError] = useState('');

  useEffect(() => {
    if (data) {
      setForm({
        name: data.name,
        nameEn: data.nameEn ?? '',
        city: data.city ?? '',
        logoUrl: data.logoUrl ?? '',
        planYear: String(data.planYear),
        requireApproval: data.requireApproval,
        reportEmailEnabled: data.reportEmailEnabled ?? false,
        reportRecipientEmailsText: (data.reportRecipientEmails ?? []).join('\n'),
      });
      setEmailError('');
    }
  }, [data]);

  const save = useSaveSettings({ success: t('common.saved') });
  if (isLoading || !data) return <Loading />;

  const set = (k: 'name' | 'nameEn' | 'city' | 'logoUrl' | 'planYear') => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const { emails, invalid } = parseRecipientEmails(form.reportRecipientEmailsText);
    if (invalid.length > 0) {
      const msg = t('settings.emailReports.invalidEmails', { emails: invalid.slice(0, 3).join(', ') });
      setEmailError(msg);
      toast.error(msg);
      return;
    }
    if (emails.length > MAX_RECIPIENTS) {
      const msg = t('settings.emailReports.tooMany', { max: MAX_RECIPIENTS });
      setEmailError(msg);
      toast.error(msg);
      return;
    }
    setEmailError('');
    save.mutate({
      name: form.name,
      nameEn: form.nameEn || undefined,
      city: form.city || undefined,
      logoUrl: form.logoUrl || undefined,
      planYear: Number(form.planYear),
      requireApproval: form.requireApproval,
      reportEmailEnabled: form.reportEmailEnabled,
      reportRecipientEmails: emails,
    });
  };

  return (
    <>
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <form onSubmit={handleSubmit} className="space-y-5 p-5 sm:p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('settings.name')}><Input value={form.name} onChange={set('name')} /></Field>
              <Field label={t('settings.nameEn')}><Input dir="ltr" value={form.nameEn} onChange={set('nameEn')} /></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('settings.city')}><Input value={form.city} onChange={set('city')} /></Field>
              <Field label={t('settings.planYear')}><Input type="number" min={2000} max={2100} value={form.planYear} onChange={set('planYear')} /></Field>
            </div>
            <Field label={t('settings.logo')}><Input dir="ltr" type="url" value={form.logoUrl} onChange={set('logoUrl')} placeholder="https://" /></Field>
            <div className="flex items-center justify-between gap-4 rounded-xl bg-ink-50 p-4">
              <span className="text-sm text-ink-800">{t('settings.requireApproval')}</span>
              <Toggle checked={form.requireApproval} onChange={(v) => setForm((f) => ({ ...f, requireApproval: v }))} label={t('settings.requireApproval')} />
            </div>

            <section className="space-y-4 rounded-xl border border-ink-200 bg-ink-50/60 p-4 sm:p-5" aria-labelledby="email-reports-heading">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                  <Mail className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 id="email-reports-heading" className="text-sm font-semibold text-ink-900">
                    {t('settings.emailReports.title')}
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-600">{t('settings.emailReports.subtitle')}</p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-lg border border-ink-100 bg-white px-3.5 py-3">
                <span className="text-sm text-ink-800">{t('settings.emailReports.enabled')}</span>
                <Toggle
                  checked={form.reportEmailEnabled}
                  onChange={(v) => setForm((f) => ({ ...f, reportEmailEnabled: v }))}
                  label={t('settings.emailReports.enabled')}
                />
              </div>

              <Field
                label={t('settings.emailReports.recipients')}
                hint={t('settings.emailReports.recipientsHint')}
                error={emailError || undefined}
              >
                <Textarea
                  dir="ltr"
                  rows={3}
                  invalid={!!emailError}
                  placeholder={t('settings.emailReports.recipientsPlaceholder')}
                  value={form.reportRecipientEmailsText}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, reportRecipientEmailsText: e.target.value }));
                    if (emailError) setEmailError('');
                  }}
                />
              </Field>
            </section>

            <Button type="submit" loading={save.isPending}>{t('common.saveChanges')}</Button>
          </form>
        </Card>
        <Card>
          <CardHeader title={t('settings.subscription')} />
          <div className="space-y-4 p-5">
            <div className="flex items-center justify-between text-sm">
              <span className="text-ink-600">{t('settings.plan')}</span>
              <Badge className="bg-brand-700 text-white">{t(`plan.${data.plan}`)}</Badge>
            </div>
            <div>
              <div className="mb-1.5 flex justify-between text-sm">
                <span className="text-ink-600">{t('platform.users')}</span>
                <span className="tabular-nums text-ink-800">{t('settings.usersUsed', { n: data._count.users, max: data.maxUsers })}</span>
              </div>
              <Progress tone="brand" value={(data._count.users / data.maxUsers) * 100} />
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ink-600">{t('platform.slug')}</span>
              <code className="rounded bg-ink-100 px-1.5 py-0.5 text-xs">{data.slug}</code>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
