import type { DictKey, Lang } from '@/i18n';
import { date, money } from '@/lib/format';

export type FieldKind = 'status' | 'level' | 'money' | 'pct' | 'date';

/** All fields a report can contain (steps 1–4), in display order, with how to format each value. */
export const REPORT_FIELDS: { key: string; label: DictKey; kind?: FieldKind }[] = [
  { key: 'programName', label: 'wiz.programName' },
  { key: 'programNumber', label: 'wiz.programNumber' },
  { key: 'componentName', label: 'wiz.componentName' },
  { key: 'componentNumber', label: 'wiz.componentNumber' },
  { key: 'totalCostK', label: 'wiz.totalCost', kind: 'money' },
  { key: 'yearCostK', label: 'dash.totalCost', kind: 'money' },
  { key: 'planYear', label: 'dash.planYear' },
  { key: 'startDate', label: 'wiz.startDate', kind: 'date' },
  { key: 'dueDate', label: 'wiz.dueDate', kind: 'date' },
  { key: 'status', label: 'wiz.status', kind: 'status' },
  { key: 'completionPercent', label: 'projects.col.progress', kind: 'pct' },
  { key: 'nonExecutionReasons', label: 'wiz.reasons' },
  { key: 'spentK', label: 'dash.spent', kind: 'money' },
  { key: 'activities', label: 'wiz.activities' },
  { key: 'achievementLevel', label: 'wiz.level', kind: 'level' },
  { key: 'kpiName', label: 'wiz.kpiName' },
  { key: 'kpiTarget', label: 'wiz.kpiTarget' },
  { key: 'kpiActual', label: 'wiz.kpiActual' },
  { key: 'evaluationNotes', label: 'wiz.evalNotes' },
  { key: 'localBudgetLine', label: 'wiz.budgetLine' },
  { key: 'localContributionK', label: 'wiz.local', kind: 'money' },
  { key: 'partnerName', label: 'wiz.partnerName' },
  { key: 'partnerContributionK', label: 'wiz.partner', kind: 'money' },
];

export const REPORT_FIELD_KIND: Record<string, FieldKind | undefined> = Object.fromEntries(
  REPORT_FIELDS.map((f) => [f.key, f.kind]),
);

export function formatField(kind: string | undefined, v: unknown, lang: Lang, t: (k: DictKey) => string) {
  if (v == null || v === '') return '—';
  if (kind === 'status') return t(`status.${v}` as DictKey);
  if (kind === 'level') return t(`level.${v}` as DictKey);
  if (kind === 'money') return money(lang, Number(v));
  if (kind === 'pct') return `${v}%`;
  if (kind === 'date') return date(lang, String(v));
  return String(v);
}
