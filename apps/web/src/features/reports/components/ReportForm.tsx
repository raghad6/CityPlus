'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowRight, Info } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { date } from '@/lib/format';
import { Loading, PageHeader } from '@/components/ui';
import { useMe } from '@/features/auth/hooks';
import { ProjectWizard } from '@/features/projects/components/ProjectWizard';
import type { Project, ProjectInput } from '@/features/projects/types';
import { useReportContext, useSubmitReport, useUpdateReport } from '../hooks';

/** Progress report form: pre-fills latest/pending values, supports tab-scoped partial saves, and lets admins edit Tab 1. */
export function ReportForm({ id, area }: { id: string; area: 'admin' | 'portal' }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { data: me } = useMe();
  const { data: ctx, isLoading } = useReportContext(id);

  const pendingId = ctx?.myPendingReport?.id ?? '';

  const onSaved = (r: { status: string }, wasUpdatingPending: boolean) => {
    if (r.status === 'PENDING') {
      toast.success(wasUpdatingPending ? t('reports.pendingUpdated') : t('reports.submittedPending'));
    } else {
      toast.success(t('reports.submittedApplied'));
    }
    router.replace(`/${area}/projects/${id}`);
  };

  const submit = useSubmitReport(id, {
    onSuccess: (r) => onSaved(r, false),
  });
  const update = useUpdateReport(pendingId, {
    onSuccess: (r) => onSaved(r, true),
  });

  if (isLoading || !ctx || !ctx.project) return <Loading />;

  const { project: p, myPendingReport, myLatestReport, lastReportAt, otherUsersUpdates, warnings } = ctx;
  const overlay = myPendingReport?.payload ?? myLatestReport?.payload;
  const initialProject: Project = overlay ? { ...p, ...overlay } : p;
  const wizardKey = `${p.id}-${myPendingReport?.updatedAt ?? myPendingReport?.createdAt ?? myLatestReport?.updatedAt ?? myLatestReport?.createdAt ?? 'new'}`;

  const hasPrior = Boolean(myPendingReport || myLatestReport || lastReportAt);
  const title = hasPrior ? t('reports.updateTitle') : t('reports.new');
  const subtitle = lastReportAt
    ? `${p.componentName} · ${t('reports.lastUpdatedAt', { d: date(lang, lastReportAt, true) })}`
    : p.componentName;

  const canEditInfo = area === 'admin' && me?.role === 'ADMIN';
  const showIncompleteStaffBanner =
    area === 'portal' && warnings?.some((w) => w.code === 'INCOMPLETE_PROJECT_INFO');

  const handleSubmit = (data: ProjectInput) => {
    if (myPendingReport) {
      update.mutate(data);
    } else {
      submit.mutate(data);
    }
  };

  return (
    <>
      <PageHeader
        back={
          <Link
            href={`/${area}/projects/${id}`}
            className="mb-3 inline-flex min-h-[44px] items-center gap-1 rounded-lg py-2 text-sm text-ink-600 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 sm:min-h-0 sm:py-0"
          >
            <ArrowRight className="h-4 w-4 ltr:rotate-180" /> {p.componentName}
          </Link>
        }
        title={title}
        subtitle={subtitle}
      />

      {myPendingReport && (
        <div
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900"
          role="status"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
          <span>
            {t('reports.editingPendingBanner', {
              d: date(lang, myPendingReport.updatedAt ?? myPendingReport.createdAt, true),
            })}
          </span>
        </div>
      )}

      {showIncompleteStaffBanner && (
        <div
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>{t('warnings.incompleteInfoStaff')}</span>
        </div>
      )}

      <ProjectWizard
        key={wizardKey}
        mode="report"
        project={initialProject}
        planYear={me?.tenant?.planYear ?? new Date().getFullYear()}
        initialStatus={params.get('complete') ? 'COMPLETED' : undefined}
        canEditInfo={canEditInfo}
        peerUpdates={otherUsersUpdates}
        onSubmit={handleSubmit}
        submitting={submit.isPending || update.isPending}
        submitLabel={t('common.saveChanges')}
      />
    </>
  );
}
