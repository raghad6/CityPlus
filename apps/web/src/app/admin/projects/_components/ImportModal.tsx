'use client';

import { useState } from 'react';
import { ArrowRight, Download, FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { Button, Modal } from '@/components/ui';
import { projectsApi } from '@/features/projects/api';
import { useImportProjects } from '@/features/projects/hooks';
import type { ImportResult } from '@/features/projects/types';

/** Upload an Excel file of projects; shows row-by-row problems. */
export function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const importer = useImportProjects({
    onSuccess: (r) => { setResult(r); toast.success(t('import.done', { n: r.created, u: r.updated, s: r.unchanged })); },
  });
  const run = () => file && importer.mutate(file);

  const close = () => {
    setFile(null);
    setResult(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('import.title')}
      footer={
        <>
          <Button variant="secondary" onClick={close}>{t('common.close')}</Button>
          <Button onClick={run} disabled={!file} loading={importer.isPending}>{t('import.run')}</Button>
        </>
      }
    >
      <p className="text-sm text-ink-600">{t('import.body')}</p>
      <a href={projectsApi.templateUrl()} className="mt-3 inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-brand-700 hover:underline sm:min-h-0">
        <Download className="h-4 w-4" aria-hidden="true" /> {t('import.template')}
      </a>
      <label className="mt-4 flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-ink-500 px-4 py-8 text-center hover:border-brand-600 hover:bg-brand-50/40 focus-within:ring-2 focus-within:ring-brand-500/40">
        <FileSpreadsheet className="h-8 w-8 text-brand-600" aria-hidden="true" />
        <span className="text-sm font-medium text-ink-700">{file ? file.name : t('import.choose')}</span>
        <input type="file" accept=".xlsx" className="sr-only" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} />
      </label>
      {result && (
        <div className="mt-4 rounded-lg bg-brand-50 p-3 text-xs text-ink-700">
          <div className="mb-1 font-semibold">{t('import.matched', { sheet: result.sheet, row: result.headerRow })}</div>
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
            <div className="mt-2 text-ink-600">{t('import.ignored')}: {result.ignored.join('، ')}</div>
          )}
        </div>
      )}
      {result && result.errors.length > 0 && (
        <div className="mt-4 max-h-40 overflow-y-auto rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          <div className="mb-1 font-semibold">{t('import.errors')}</div>
          {result.errors.map((e, i) => (
            <div key={i}>{t('import.row', { n: e.row })}: {e.message}</div>
          ))}
        </div>
      )}
    </Modal>
  );
}
