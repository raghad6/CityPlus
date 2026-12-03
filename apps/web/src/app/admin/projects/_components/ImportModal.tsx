'use client';

import { useState } from 'react';
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, Download, FileCheck2, FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { Button, Modal, buttonClasses } from '@/components/ui';
import { projectsApi } from '@/features/projects/api';
import { useImportProjects } from '@/features/projects/hooks';
import type { ImportIssue, ImportResult } from '@/features/projects/types';

/** Upload an Excel file of projects; supports dry-run validation preview and downloadable validation reports. */
export function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [pendingMode, setPendingMode] = useState<'dryRun' | 'import' | null>(null);

  const importer = useImportProjects({
    onSuccess: (r, vars) => {
      setResult({ ...r, dryRun: r.dryRun ?? Boolean(vars.dryRun) });
      toast.success(
        (r.dryRun ?? vars.dryRun)
          ? t('import.dryRunToast', { n: r.created, u: r.updated, s: r.unchanged })
          : t('import.done', { n: r.created, u: r.updated, s: r.unchanged }),
      );
    },
  });

  const run = (dryRun: boolean) => {
    if (!file) return;
    setPendingMode(dryRun ? 'dryRun' : 'import');
    importer.mutate({ file, dryRun });
  };

  const close = () => {
    setFile(null);
    setResult(null);
    setPendingMode(null);
    onClose();
  };

  const normalizedIssues: ImportIssue[] = result
    ? result.issues && result.issues.length > 0
      ? result.issues
      : result.errors.map((e) => ({ row: e.row, severity: 'ERROR' as const, code: 'ROW_ERROR', message: e.message }))
    : [];

  const totalRows = result
    ? (result.totalRows ??
        result.created + result.updated + result.unchanged + (result.skippedTotals ?? 0) + (result.rejected ?? 0))
    : 0;
  const skippedTotals = result?.skippedTotals ?? 0;
  const rejected = result?.rejected ?? 0;
  const warningCount =
    result?.warningCount ?? normalizedIssues.filter((i) => i.severity === 'WARNING').length;

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('import.title')}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={close}>{t('common.close')}</Button>
          <Button
            variant="secondary"
            icon={<FileCheck2 className="h-4 w-4" aria-hidden="true" />}
            onClick={() => run(true)}
            disabled={!file || importer.isPending}
            loading={importer.isPending && pendingMode === 'dryRun'}
          >
            {t('import.dryRun')}
          </Button>
          <Button
            onClick={() => run(false)}
            disabled={!file || importer.isPending}
            loading={importer.isPending && pendingMode === 'import'}
          >
            {t('import.runNow')}
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink-600">{t('import.body')}</p>
      <a href={projectsApi.templateUrl()} className="mt-3 inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 sm:min-h-0">
        <Download className="h-4 w-4" aria-hidden="true" /> {t('import.template')}
      </a>
      <label className="mt-4 flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-ink-500 px-4 py-7 text-center hover:border-brand-600 hover:bg-brand-50/40 focus-within:ring-2 focus-within:ring-brand-500/40">
        <FileSpreadsheet className="h-8 w-8 text-brand-600" aria-hidden="true" />
        <span className="max-w-full break-all text-sm font-medium text-ink-700">{file ? file.name : t('import.choose')}</span>
        <input type="file" accept=".xlsx" className="sr-only" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} />
      </label>

      {result && (
        <div className="mt-4 space-y-4">
          {/* Status banner + downloadable validation report */}
          <div
            role="status"
            className={cn(
              'flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between',
              result.dryRun
                ? 'border-sky-200 bg-sky-50 text-sky-900'
                : 'border-brand-200 bg-brand-50 text-brand-900',
            )}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {result.dryRun ? (
                <FileCheck2 className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold">
                  {result.dryRun ? t('import.dryRunBannerTitle') : t('import.completedBannerTitle')}
                </div>
                <p className="mt-0.5 text-xs opacity-90">
                  {result.dryRun ? t('import.dryRunBannerBody') : t('import.completedBannerBody')}
                </p>
              </div>
            </div>
            {result.jobId && (
              <a
                href={projectsApi.importReportUrl(result.jobId, 'xlsx')}
                className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'shrink-0' })}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                {t('import.downloadReport')}
              </a>
            )}
          </div>

          {/* Compact responsive reconciliation summary grid */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-ink-200 bg-ink-50 px-3 py-2">
              <div className="text-[11px] font-medium text-ink-600">{t('import.stat.totalRows')}</div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-ink-900">{totalRows}</div>
            </div>
            <div className="rounded-lg border border-brand-200 bg-brand-50/70 px-3 py-2">
              <div className="text-[11px] font-medium text-brand-800">{t('import.stat.created')}</div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-brand-900">{result.created}</div>
            </div>
            <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2">
              <div className="text-[11px] font-medium text-sky-900">{t('import.stat.updated')}</div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-sky-900">{result.updated}</div>
            </div>
            <div className="rounded-lg border border-ink-200 bg-white px-3 py-2">
              <div className="text-[11px] font-medium text-ink-600">{t('import.stat.unchanged')}</div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-ink-800">{result.unchanged}</div>
            </div>
            <div className="rounded-lg border border-ink-200 bg-white px-3 py-2">
              <div className="text-[11px] font-medium text-ink-600">{t('import.stat.skippedTotals')}</div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-ink-800">{skippedTotals}</div>
            </div>
            <div
              className={cn(
                'rounded-lg border px-3 py-2',
                rejected > 0 ? 'border-accent-200 bg-accent-50 text-accent-800' : 'border-ink-200 bg-white text-ink-800',
              )}
            >
              <div className={cn('text-[11px] font-medium', rejected > 0 ? 'text-accent-800' : 'text-ink-600')}>
                {t('import.stat.rejected')}
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums">{rejected}</div>
            </div>
            <div
              className={cn(
                'col-span-2 rounded-lg border px-3 py-2 sm:col-span-2',
                warningCount > 0 ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-ink-200 bg-white text-ink-800',
              )}
            >
              <div className={cn('text-[11px] font-medium', warningCount > 0 ? 'text-amber-900' : 'text-ink-600')}>
                {t('import.stat.warnings')}
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums">{warningCount}</div>
            </div>
          </div>

          {/* Matched & ignored columns panel */}
          <div className="rounded-lg border border-brand-100 bg-brand-50/70 p-3 text-xs text-ink-700">
            <div className="mb-1 font-semibold text-ink-900">{t('import.matched', { sheet: result.sheet, row: result.headerRow })}</div>
            <ul className="space-y-0.5">
              {result.matched.map((m) => (
                <li key={m.field} className="flex flex-wrap items-center gap-1">
                  <span>{m.column}</span>
                  <ArrowRight className="inline h-3.5 w-3.5 shrink-0 rtl:rotate-180" aria-hidden="true" />
                  <span>{lang === 'en' ? m.labelEn : m.label}</span>
                </li>
              ))}
            </ul>
            {result.ignored.length > 0 && (
              <div className="mt-2 text-ink-600">{t('import.ignored')}: {result.ignored.join(lang === 'ar' ? '، ' : ', ')}</div>
            )}
          </div>

          {/* Structured validation issues (errors & warnings) */}
          {normalizedIssues.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-ink-800">
                {t('import.issuesTitle')} ({normalizedIssues.length})
              </div>
              <ul className="max-h-52 space-y-2 overflow-y-auto pe-1">
                {normalizedIssues.map((issue, idx) => {
                  const isError = issue.severity === 'ERROR';
                  return (
                    <li
                      key={`${issue.row}-${issue.code}-${idx}`}
                      className={cn(
                        'flex items-start gap-2 rounded-lg border px-3 py-2 text-xs',
                        isError
                          ? 'border-accent-200 bg-accent-50 text-accent-800'
                          : 'border-amber-200 bg-amber-50 text-amber-900',
                      )}
                    >
                      {isError ? (
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                          <span>{t(`import.severity.${issue.severity}`)}</span>
                          <span>·</span>
                          <span className="tabular-nums">{t('import.row', { n: issue.row })}</span>
                          {issue.projectName && (
                            <>
                              <span>·</span>
                              <span className="truncate font-medium">{issue.projectName}</span>
                            </>
                          )}
                        </div>
                        <p className="mt-0.5 leading-relaxed">{issue.message}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
