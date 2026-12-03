'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { date } from '@/lib/format';
import { Avatar, Badge, Button, Card, CardHeader, Field, Loading, Modal, PageHeader, Textarea } from '@/components/ui';
import { useApproveReport, useRejectReport, useReport } from '@/features/reports/hooks';
import { formatField, REPORT_FIELDS } from '@/features/reports/report-fields';
import { ReportBadge } from '@/features/reports/components/ReportBadge';

export default function ReviewReportPage({ params }: { params: { id: string } }) {
  const { t, n, lang } = useI18n();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const { data: r, isLoading } = useReport(params.id);
  const backToList = () => router.push('/admin/reports');
  const approve = useApproveReport(params.id, { success: t('reports.approved'), onSuccess: backToList });
  const reject = useRejectReport(params.id, { success: t('reports.rejected'), onSuccess: backToList });

  if (isLoading || !r) return <Loading />;
  const payload = r.payload as Record<string, unknown>;
  const project = r.project as unknown as Record<string, unknown>;
  const rows = REPORT_FIELDS.filter((f) => f.key in payload);

  return (
    <>
      <PageHeader
        back={
          <Link
            href="/admin/reports"
            className="mb-3 inline-flex min-h-[44px] items-center gap-1 rounded-lg py-2 text-sm text-ink-600 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 sm:min-h-0 sm:py-0"
          >
            <ArrowRight className="h-4 w-4 ltr:rotate-180" /> {t('reports.title')}
          </Link>
        }
        title={t('reports.newFor', { name: r.project.componentName })}
        actions={<ReportBadge status={r.status} />}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="overflow-hidden lg:col-span-2">
          <CardHeader title={t('reports.changes')} />
          {/* Mobile stacked diff cards (<640px) */}
          <dl className="divide-y divide-ink-100 p-4 pt-3 sm:hidden">
            {rows.map((f) => {
              const cur = formatField(f.kind, project[f.key], lang, t);
              const next = formatField(f.kind, payload[f.key], lang, t);
              const changed = r.status === 'PENDING' && cur !== next;
              return (
                <div key={f.key} className={cn('space-y-2 py-3', changed && '-mx-4 bg-amber-50/60 px-4')}>
                  <dt className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-700">
                    <span>{t(f.label)}</span>
                    {changed && <Badge className="bg-amber-100 text-amber-900">{t('reports.changed')}</Badge>}
                  </dt>
                  <dd className="grid gap-2 text-sm">
                    <div className="min-w-0">
                      <span className="block text-xs text-ink-600">{t('reports.current')}</span>
                      <span className="block whitespace-pre-line break-words text-ink-600">{r.status === 'PENDING' ? cur : '—'}</span>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-xs text-ink-600">{t('reports.proposed')}</span>
                      <span className={cn('block whitespace-pre-line break-words', changed ? 'font-medium text-ink-900' : 'text-ink-700')}>{next}</span>
                    </div>
                  </dd>
                </div>
              );
            })}
          </dl>

          {/* Tablet / Desktop diff table (>=640px) */}
          <div className="hidden overflow-x-auto p-2 sm:block" tabIndex={0} role="region" aria-label={t('reports.changes')}>
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-xs text-ink-600">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2 text-start font-medium">{t('reports.field')}</th>
                  <th className="whitespace-nowrap px-3 py-2 text-start font-medium">{t('reports.current')}</th>
                  <th className="whitespace-nowrap px-3 py-2 text-start font-medium">{t('reports.proposed')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {rows.map((f) => {
                  const cur = formatField(f.kind, project[f.key], lang, t);
                  const next = formatField(f.kind, payload[f.key], lang, t);
                  const changed = r.status === 'PENDING' && cur !== next;
                  return (
                    <tr key={f.key} className={cn(changed && 'bg-amber-50/60')}>
                      <td className="w-1/4 px-3 py-2.5 align-top text-ink-700">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{t(f.label)}</span>
                          {changed && <Badge className="bg-amber-100 text-amber-900">{t('reports.changed')}</Badge>}
                        </div>
                      </td>
                      <td className="break-words px-3 py-2.5 align-top whitespace-pre-line text-ink-600">{r.status === 'PENDING' ? cur : '—'}</td>
                      <td className={cn('break-words px-3 py-2.5 align-top whitespace-pre-line', changed ? 'font-medium text-ink-900' : 'text-ink-700')}>{next}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex items-center gap-3">
              <Avatar name={r.author?.name ?? '?'} />
              <div className="min-w-0">
                <div className="truncate font-medium text-ink-900">{r.author?.name}</div>
                <div className="truncate text-xs text-ink-600">{r.author?.department ? n(r.author.department) : r.author?.email}</div>
              </div>
            </div>
            <div className="mt-3 text-xs text-ink-600">{date(lang, r.createdAt, true)}</div>
            <Link href={`/admin/projects/${r.projectId}`} className="mt-3 inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:underline sm:min-h-0">
              {r.project.componentName}
            </Link>
          </Card>

          {r.status === 'PENDING' ? (
            <Card className="space-y-4 p-5">
              <Field label={t('reports.note')}>
                <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button className="min-w-[120px] flex-1" icon={<Check className="h-4 w-4" />} loading={approve.isPending} disabled={reject.isPending} onClick={() => approve.mutate(note)}>
                  {t('reports.approve')}
                </Button>
                <Button variant="secondary" className="min-w-[120px] flex-1" icon={<X className="h-4 w-4" />} onClick={() => setRejectOpen(true)}>
                  {t('reports.reject')}
                </Button>
              </div>
            </Card>
          ) : (
            <Card className="p-5 text-sm">
              {r.reviewer && <div className="text-ink-600">{t('reports.reviewedBy', { name: r.reviewer.name })} · {date(lang, r.reviewedAt, true)}</div>}
              {r.reviewNote && <div className="mt-2 rounded-lg bg-ink-50 p-3 text-ink-700">{r.reviewNote}</div>}
            </Card>
          )}
        </div>
      </div>

      <Modal
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        title={t('reports.reject')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" disabled={reason.trim().length < 2} loading={reject.isPending} onClick={() => reject.mutate(reason)}>
              {t('reports.reject')}
            </Button>
          </>
        }
      >
        <Field label={t('reports.rejectReason')} required>
          <Textarea rows={4} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
      </Modal>
    </>
  );
}
