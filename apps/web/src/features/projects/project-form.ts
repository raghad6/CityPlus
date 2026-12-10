import { toInputDate } from '@/lib/format';
import type { Project, ProjectInput, ReportTab } from './types';

/**
 * The project wizard's form model, kept apart from the screen:
 * how a project becomes form fields, which fields are required, and how the fields become the API body.
 */

/** 'admin' edits every step; 'report' is a progress report (step 1 locked unless canEditInfo). */
export type WizardMode = 'admin' | 'report';

/** The form keeps every value as a string, exactly as typed. */
export type ProjectForm = Record<string, string>;

export type FieldError = 'required' | 'statusProgressMismatch' | 'fundingEntityRequired';

const NUMERIC = ['totalCostK', 'yearCostK', 'spentK', 'localContributionK', 'partnerContributionK', 'completionPercent', 'planYear'];

/** Statuses for which "reasons for non-execution" is mandatory (same rule as the API). */
const REASON_REQUIRED = ['NOT_STARTED', 'PARTIAL', 'POSTPONED', 'STOPPED', 'CANCELLED'];

export const STEP_TABS: ReportTab[] = ['info', 'progress', 'evaluation', 'funding'];

export const TAB_KEYS: Record<ReportTab, string[]> = {
  info: ['programName', 'programNumber', 'componentName', 'componentNumber', 'totalCostK', 'yearCostK', 'planYear', 'departmentId', 'startDate', 'dueDate'],
  progress: ['status', 'completionPercent', 'nonExecutionReasons', 'spentK', 'activities'],
  evaluation: ['achievementLevel', 'kpiName', 'kpiTarget', 'kpiActual', 'evaluationNotes'],
  funding: ['localBudgetLine', 'localContributionK', 'partnerName', 'partnerContributionK'],
};

const KEY_TO_TAB: Record<string, ReportTab> = {};
for (const tab of STEP_TABS) {
  for (const k of TAB_KEYS[tab]) KEY_TO_TAB[k] = tab;
}

export function fieldToTab(key: string): ReportTab | undefined {
  return KEY_TO_TAB[key];
}

const PROGRESS_KEYS = [...TAB_KEYS.progress, ...TAB_KEYS.evaluation, ...TAB_KEYS.funding];
const ADMIN_KEYS = TAB_KEYS.info;

export function toForm(p?: Partial<Project>): ProjectForm {
  const s = (v: unknown) => (v == null ? '' : String(v));
  return {
    programName: s(p?.programName), programNumber: s(p?.programNumber),
    componentName: s(p?.componentName), componentNumber: s(p?.componentNumber),
    totalCostK: s(p?.totalCostK), yearCostK: s(p?.yearCostK), planYear: s(p?.planYear),
    departmentId: s(p?.departmentId ?? p?.department?.id),
    startDate: toInputDate(p?.startDate), dueDate: toInputDate(p?.dueDate),
    status: s(p?.status), completionPercent: s(p?.completionPercent ?? ''),
    nonExecutionReasons: s(p?.nonExecutionReasons), spentK: s(p?.spentK), activities: s(p?.activities),
    achievementLevel: s(p?.achievementLevel), kpiName: s(p?.kpiName), kpiTarget: s(p?.kpiTarget), kpiActual: s(p?.kpiActual),
    evaluationNotes: s(p?.evaluationNotes),
    localBudgetLine: s(p?.localBudgetLine), localContributionK: s(p?.localContributionK),
    partnerName: s(p?.partnerName), partnerContributionK: s(p?.partnerContributionK),
  };
}

/** True when status and completionPercent contradict each other (Issue 7). */
export function hasStatusProgressMismatch(form: ProjectForm): boolean {
  const raw = form.completionPercent?.trim();
  if (!raw) return false;
  const pct = Number(raw);
  if (Number.isNaN(pct)) return false;
  if (form.status === 'NOT_STARTED' && pct > 0) return true;
  if (form.status === 'COMPLETED' && pct < 100) return true;
  return false;
}

/** True when Tab 1 mandatory context fields are incomplete (Issue 26). */
export function hasIncompleteProjectInfo(form: ProjectForm): boolean {
  return (
    !form.componentNumber?.trim() ||
    !form.totalCostK?.trim() ||
    !form.yearCostK?.trim() ||
    !form.startDate?.trim() ||
    !form.dueDate?.trim() ||
    !form.departmentId?.trim()
  );
}

/** Required fields per step, mirroring the "**" fields and consistency rules. */
export function requiredFor(mode: WizardMode, step: number, form: ProjectForm, opts?: { canEditInfo?: boolean }): string[] {
  if (step === 0) {
    return mode === 'admin' || opts?.canEditInfo ? ['programName', 'componentName', 'departmentId'] : [];
  }
  if (step === 1) {
    if (mode === 'admin') return [];
    const r = ['status', 'spentK', 'activities'];
    if (REASON_REQUIRED.includes(form.status)) r.push('nonExecutionReasons');
    return r;
  }
  if (step === 3) {
    const r = mode === 'report' ? ['localContributionK', 'partnerContributionK'] : [];
    if (Number(form.localContributionK) > 0) r.push('localBudgetLine');
    if (Number(form.partnerContributionK) > 0) r.push('partnerName');
    return r;
  }
  return [];
}

/** Validates only the specified tabs (never touches untouched tabs in report mode). */
export function validateTabs(
  mode: WizardMode,
  form: ProjectForm,
  tabs: ReportTab[],
  opts?: { canEditInfo?: boolean },
): Record<string, FieldError> {
  const errs: Record<string, FieldError> = {};
  for (const tab of tabs) {
    const stepIdx = STEP_TABS.indexOf(tab);
    if (stepIdx < 0) continue;
    for (const k of requiredFor(mode, stepIdx, form, opts)) {
      if (!form[k]?.trim()) {
        if (
          (k === 'localBudgetLine' && Number(form.localContributionK) > 0) ||
          (k === 'partnerName' && Number(form.partnerContributionK) > 0)
        ) {
          errs[k] = 'fundingEntityRequired';
        } else {
          errs[k] = 'required';
        }
      }
    }
    if (tab === 'progress' && hasStatusProgressMismatch(form)) {
      errs.completionPercent = 'statusProgressMismatch';
    }
  }
  return errs;
}

function serializeKeys(
  keys: string[],
  form: ProjectForm,
  opts: { allowNulls: boolean },
): ProjectInput {
  const out: ProjectInput = {};
  for (const k of keys) {
    const v = form[k]?.trim() ?? '';
    if (v === '') {
      if (k === 'status' || k === 'completionPercent' || k === 'planYear') continue;
      out[k] = opts.allowNulls ? null : undefined;
    } else if (NUMERIC.includes(k)) {
      out[k] = Number(v);
    } else if (k === 'startDate' || k === 'dueDate') {
      out[k] = new Date(v).toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** Form fields → tab-scoped API body for report submissions (Issues 2, 3, 9). */
export function toTabPayload(
  form: ProjectForm,
  tabs: ReportTab[],
  opts: { editing: boolean; canEditInfo?: boolean; extraDepartmentIds?: string[]; assigneeIds?: string[] },
): ProjectInput {
  const keys = tabs.flatMap((tab) => TAB_KEYS[tab]);
  const out = serializeKeys(keys, form, { allowNulls: opts.editing });
  if (tabs.includes('info') && opts.canEditInfo) {
    if (opts.extraDepartmentIds) {
      out.extraDepartmentIds = opts.extraDepartmentIds.filter((d) => d !== form.departmentId);
    }
    if (opts.assigneeIds) {
      out.assigneeIds = opts.assigneeIds;
    }
  }
  out.editedTabs = tabs;
  return out;
}

/** Form fields → full API body for admin create/edit. */
export function toPayload(
  mode: WizardMode,
  form: ProjectForm,
  opts: { editing: boolean; extraDepartmentIds: string[]; assigneeIds: string[] },
): ProjectInput {
  const keys = mode === 'admin' ? [...ADMIN_KEYS, ...PROGRESS_KEYS] : PROGRESS_KEYS;
  const out = serializeKeys(keys, form, { allowNulls: mode === 'admin' || opts.editing });
  if (mode === 'admin') {
    out.extraDepartmentIds = opts.extraDepartmentIds.filter((d) => d !== form.departmentId);
    out.assigneeIds = opts.assigneeIds;
  }
  return out;
}

/** Funding summary on step 4: total contributions and the remaining gap. */
export function funding(form: ProjectForm) {
  const total = (Number(form.localContributionK) || 0) + (Number(form.partnerContributionK) || 0);
  return { total, gap: (Number(form.totalCostK) || 0) - total };
}
