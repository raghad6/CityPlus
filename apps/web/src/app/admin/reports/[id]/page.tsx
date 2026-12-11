'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertTriangle, ArrowRight, Check, History, Users, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useI18n, type DictKey } from '@/i18n';
import { date } from '@/lib/format';
import { Avatar, Badge, Button, Card, CardHeader, Field, Loading, Modal, PageHeader, Textarea } from '@/components/ui';
import type { ProjectWarning } from '@/features/projects/types';
import { useApproveReport, useRejectReport, useReport } from '@/features/reports/hooks';
import { formatField, REPORT_FIELDS } from '@/features/reports/report-fields';
import { ReportBadge } from '@/features/reports/components/ReportBadge';
import type { Report } from '@/features/reports/types';

function warningMessage(w: ProjectWarning, t: (k: DictKey) => string): string {
  switch (w.code) {
    case 'COMPLETED_LOW_ACHIEVEMENT':
      return t('warnings.completedLowAchievement');
    case 'COMPLETED_NO_REPORTS':
      return t('warnings.completedNoReports');
    case 'STATUS_PROGRESS_CONFLICT':
      return t('warnings.statusProgressConflict');
    case 'INCOMPLETE_PROJECT_INFO':
      return t('warnings.incompleteInfoAdmin');
  }
}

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

  const authorOf = (rep: Report) => rep.author?.name ?? rep.authorName ?? t('users.deletedUser');
  const deptOf = (rep: Report) =>
    rep.author?.department
      ? n(rep.author.department)
      : (lang === 'en' ? rep.authorDepartmentEn ?? rep.authorDepartment : rep.authorDepartment);

  const payload = r.payload as Record<string, unknown>;
  const project = r.project as unknown as Record<string, unknown>;
  const rows = REPORT_FIELDS.filter((f) => f.key in payload);

  const peerReports: Report[] = (r.peerReports ?? [])
    .map((item) => ('latestReport' in item ? item.latestReport : item))
    .filter((item): item is Report => Boolean(item && item.payload));
  const comparisonReports: Report[] = peerReports.length > 0 ? [r, ...peerReports] : [];
  const comparisonRows = comparisonReports.length
    ? REPORT_FIELDS.filter((f) =>
        comparisonReports.some((rep) => f.key in ((rep.payload ?? {}) as Record<string, unknown>)),
      )
    : [];

  const authorHistory = r.authorHistory ?? [];
  const mainAuthorName = authorOf(r);
  const mainDept = deptOf(r);
  const mainIsDeleted = !r.author;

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
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {r.version != null && (
              <Badge className="bg-ink-100 text-ink-700">{t('reports.versionLabel', { v: r.version })}</Badge>
            )}
            <ReportBadge status={r.status} />
          </div>
        }
      />

      {/* Issue 13: Conflicting updates alert */}
      {r.hasConflict && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          <div>
            <div className="font-semibold">{t('reports.conflictBannerTitle')}</div>
            <p className="mt-0.5 text-amber-900/90">{t('reports.conflictBannerBody')}</p>
          </div>
        </div>
      )}

      {/* Issue 12: Data-quality warnings */}
      {!!r.warnings?.length && (
        <div className="mb-4 space-y-2">
          {r.warnings.map((w) => (
            <div
              key={w.code}
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>{warningMessage(w, t)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="overflow-hidden">
            <CardHeader
              title={t('reports.changes')}
              subtitle={r.editedTabs?.length ? t('reports.editedTabsHint') : undefined}
            />
            {!!r.editedTabs?.length && (
              <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 bg-ink-50/60 px-5 py-2.5 text-xs">
                <span className="font-medium text-ink-700">{t('reports.editedTabsLabel')}:</span>
                {r.editedTabs.map((tab) => (
                  <Badge key={tab} className="bg-brand-50 text-brand-800">
                    {t(`tabs.${tab}` as DictKey)}
                  </Badge>
                ))}
              </div>
            )}

            {/* Mobile stacked diff cards (<640px) */}
            <dl className="divide-y divide-ink-100 p-4 pt-3 sm:hidden">
              {rows.length === 0 && (
                <div className="py-4 text-center text-sm text-ink-600">{t('reports.noChanges')}</div>
              )}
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
              {rows.length === 0 ? (
                <div className="py-6 text-center text-sm text-ink-600">{t('reports.noChanges')}</div>
              ) : (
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
              )}
            </div>
          </Card>

          {/* Issue 13: Side-by-side peer comparison card */}
          {peerReports.length > 0 && comparisonRows.length > 0 && (
            <Card className="overflow-hidden">
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-brand-700" aria-hidden="true" />
                    {t('reports.sideBySideTitle')}
                  </span>
                }
              />

              {/* Mobile stacked comparison (<640px) */}
              <div className="divide-y divide-ink-100 p-4 pt-2 sm:hidden">
                {comparisonRows.map((f) => {
                  const vals = comparisonReports.map((rep) => {
                    const p = rep.payload as Record<string, unknown>;
                    return f.key in p ? formatField(f.kind, p[f.key], lang, t) : '—';
                  });
                  const differs = new Set(vals.filter((v) => v !== '—')).size > 1;
                  return (
                    <div key={f.key} className={cn('space-y-2 py-3', differs && '-mx-4 bg-amber-50/50 px-4')}>
                      <div className="text-xs font-semibold text-ink-700">{t(f.label)}</div>
                      <div className="space-y-2">
                        {comparisonReports.map((rep, idx) => (
                          <div key={rep.id} className="rounded-lg bg-white p-2.5 text-xs ring-1 ring-ink-100">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-semibold text-ink-900">
                                {authorOf(rep)}
                                {idx === 0 && (
                                  <Badge className="ms-1.5 bg-brand-50 text-brand-800">{t('reports.thisReport')}</Badge>
                                )}
                              </span>
                              <ReportBadge status={rep.status} />
                            </div>
                            <div className="mt-1 whitespace-pre-line break-words text-sm text-ink-800">{vals[idx]}</div>
                            {idx > 0 && (
                              <Link href={`/admin/reports/${rep.id}`} className="mt-1 inline-block text-xs font-medium text-brand-700 hover:underline">
                                {t('reports.reviewPeer')}
                              </Link>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop side-by-side table (>=640px) */}
              <div className="hidden overflow-x-auto p-2 sm:block" tabIndex={0} role="region" aria-label={t('reports.sideBySideTitle')}>
                <table className="w-full min-w-[600px] text-sm">
                  <thead className="bg-ink-50/70 text-xs text-ink-600">
                    <tr>
                      <th className="whitespace-nowrap px-3 py-2.5 text-start font-medium">{t('reports.field')}</th>
                      {comparisonReports.map((rep, idx) => {
                        const dept = deptOf(rep);
                        return (
                          <th key={rep.id} className="min-w-[170px] px-3 py-2.5 text-start align-top font-normal">
                            <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink-900">
                              <span>{authorOf(rep)}</span>
                              {idx === 0 && <Badge className="bg-brand-50 text-brand-800">{t('reports.thisReport')}</Badge>}
                              {!rep.author && <Badge className="bg-ink-100 text-ink-600">{t('users.deletedUserBadge')}</Badge>}
                            </div>
                            {dept && <div className="mt-0.5 text-[11px] text-ink-600">{dept}</div>}
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <ReportBadge status={rep.status} />
                              {rep.version != null && <Badge className="bg-white text-ink-700 ring-1 ring-ink-200">v{rep.version}</Badge>}
                            </div>
                            <div className="mt-1 text-[11px] text-ink-600">{date(lang, rep.updatedAt ?? rep.createdAt, true)}</div>
                            {idx > 0 && (
                              <Link href={`/admin/reports/${rep.id}`} className="mt-1 inline-block text-xs font-medium text-brand-700 hover:underline">
                                {t('reports.reviewPeer')}
                              </Link>
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {comparisonRows.map((f) => {
                      const vals = comparisonReports.map((rep) => {
                        const p = rep.payload as Record<string, unknown>;
                        return f.key in p ? formatField(f.kind, p[f.key], lang, t) : '—';
                      });
                      const differs = new Set(vals.filter((v) => v !== '—')).size > 1;
                      return (
                        <tr key={f.key} className={cn(differs && 'bg-amber-50/50')}>
                          <td className="px-3 py-2.5 align-top text-ink-700">{t(f.label)}</td>
                          {comparisonReports.map((rep, idx) => (
                            <td key={rep.id} className="break-words px-3 py-2.5 align-top whitespace-pre-line text-ink-900">
                              {vals[idx]}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex items-center gap-3">
              <Avatar name={mainAuthorName} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-medium text-ink-900">{mainAuthorName}</span>
                  {mainIsDeleted && <Badge className="bg-ink-100 text-ink-600">{t('users.deletedUserBadge')}</Badge>}
                </div>
                <div className="truncate text-xs text-ink-600">{mainDept ?? r.author?.email}</div>
              </div>
            </div>
            <div className="mt-3 text-xs text-ink-600">{date(lang, r.updatedAt ?? r.createdAt, true)}</div>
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

          {/* Issue 3b: Per-author chronological version history */}
          {authorHistory.length > 1 && (
            <Card>
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    <History className="h-4 w-4 text-brand-700" aria-hidden="true" />
                    {t('reports.authorHistoryTitle')}
                  </span>
                }
              />
              <ol className="space-y-2.5 p-4">
                {authorHistory.map((item, idx) => {
                  const isCurrent = item.id === r.id;
                  const prevItem = authorHistory[idx + 1];
                  return (
                    <li key={item.id}>
                      <Link
                        href={`/admin/reports/${item.id}`}
                        className={cn(
                          'block rounded-lg border p-3 text-xs transition',
                          isCurrent
                            ? 'border-brand-500 bg-brand-50/50'
                            : 'border-ink-100 hover:border-brand-200',
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 font-semibold text-ink-900">
                            <span>{t('reports.versionLabel', { v: item.version ?? authorHistory.length - idx })}</span>
                            {isCurrent && <Badge className="bg-brand-700 text-white">{t('reports.currentVersion')}</Badge>}
                          </span>
                          <ReportBadge status={item.status} />
                        </div>
                        <div className="mt-1 text-ink-600">
                          {date(lang, item.updatedAt ?? item.createdAt, true)}
                          {item.supersedesId && prevItem?.version != null && (
                            <span> · {t('reports.replacedVersion', { v: prevItem.version })}</span>
                          )}
                        </div>
                        {!!item.editedTabs?.length && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {item.editedTabs.map((tab) => (
                              <Badge key={tab} className="bg-white text-ink-700 ring-1 ring-ink-200">
                                {t(`tabs.${tab}` as DictKey)}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ol>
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
