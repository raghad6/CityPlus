'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangle, ArrowRight, ClipboardCheck } from 'lucide-react';
import { useI18n, type DictKey } from '@/i18n';
import { date } from '@/lib/format';
import { Avatar, Badge, Card, Empty, Loading, PageHeader, Segmented } from '@/components/ui';
import { useReports } from '@/features/reports/hooks';
import type { ReportStatus } from '@/features/reports/types';
import { ReportBadge } from '@/features/reports/components/ReportBadge';

export default function ReportsPage() {
  const { t, n, lang } = useI18n();
  const [status, setStatus] = useState<ReportStatus>('PENDING');
  const { data, isLoading } = useReports({ status });
  const pending = useReports({ status: 'PENDING' });

  return (
    <>
      <PageHeader title={t('reports.title')} subtitle={t('reports.subtitle')} />
      <div className="mb-4">
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: 'PENDING', label: t('reportStatus.PENDING'), count: pending.data?.length },
            { value: 'APPROVED', label: t('reportStatus.APPROVED') },
            { value: 'REJECTED', label: t('reportStatus.REJECTED') },
          ]}
        />
      </div>
      <Card>
        {isLoading ? (
          <Loading />
        ) : !data?.length ? (
          <Empty icon={<ClipboardCheck className="h-6 w-6" />} title={t('reports.empty')} />
        ) : (
          <ul className="divide-y divide-ink-100">
            {data.map((r) => {
              const authorName = r.author?.name ?? r.authorName ?? t('users.deletedUser');
              const isDeleted = !r.author;
              const deptName = r.author?.department
                ? n(r.author.department)
                : (lang === 'en' ? r.authorDepartmentEn ?? r.authorDepartment : r.authorDepartment);
              return (
                <li key={r.id}>
                  <Link href={`/admin/reports/${r.id}`} className="flex flex-col gap-3 p-4 hover:bg-ink-50/70 sm:flex-row sm:items-center">
                    <Avatar name={authorName} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="line-clamp-1 font-medium text-ink-900">{r.project?.componentName}</span>
                        {r.version != null && r.version > 1 && (
                          <Badge className="bg-ink-100 text-ink-700">v{r.version}</Badge>
                        )}
                        {r.hasConflict && (
                          <Badge className="bg-amber-100 text-amber-900">
                            <AlertTriangle className="me-1 h-3 w-3 shrink-0" aria-hidden="true" />
                            {t('reports.conflictBadge')}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-ink-600">
                        <span>
                          {t('reports.submittedBy', { name: authorName })}
                          {deptName && ` · ${deptName}`}
                        </span>
                        {isDeleted && <Badge className="bg-ink-100 text-ink-600">{t('users.deletedUserBadge')}</Badge>}
                      </div>
                      {!!r.editedTabs?.length && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {r.editedTabs.map((tab) => (
                            <Badge key={tab} className="bg-brand-50 text-brand-800">{t(`tabs.${tab}` as DictKey)}</Badge>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      {r.payload.completionPercent != null && (
                        <span className="inline-flex items-center gap-1 tabular-nums text-ink-600">
                          <span>{r.project?.completionPercent}%</span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 rtl:rotate-180" aria-hidden="true" />
                          <b className="text-brand-700">{r.payload.completionPercent}%</b>
                        </span>
                      )}
                      <ReportBadge status={r.status} />
                      <span className="text-xs text-ink-600">{date(lang, r.updatedAt ?? r.createdAt, true)}</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
