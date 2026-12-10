'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Lock, Save, Search, Users } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useI18n, type DictKey } from '@/i18n';
import { date, money } from '@/lib/format';
import { Badge, Button, Card, Field, Input, Select, Textarea } from '@/components/ui';
import { useDepartments } from '@/features/departments/hooks';
import { ReportBadge } from '@/features/reports/components/ReportBadge';
import { formatField, REPORT_FIELD_KIND } from '@/features/reports/report-fields';
import type { PeerUserUpdate } from '@/features/reports/types';
import { useUsers } from '@/features/users/hooks';
import {
  fieldToTab,
  funding,
  hasIncompleteProjectInfo,
  hasStatusProgressMismatch,
  requiredFor,
  STEP_TABS,
  TAB_KEYS,
  toForm,
  toPayload,
  toTabPayload,
  validateTabs,
  type FieldError,
  type WizardMode,
} from '../project-form';
import { LEVELS, PROJECT_STATUSES, type Project, type ProjectInput, type ReportTab } from '../types';

function PeerFieldHint({
  fieldKey,
  peerUpdates,
}: {
  fieldKey: string;
  peerUpdates?: PeerUserUpdate[];
}) {
  const { t, n, lang } = useI18n();
  if (!peerUpdates?.length) return null;

  const entries = peerUpdates
    .map((peer) => {
      const payload = peer.latestReport?.payload as Record<string, unknown> | undefined;
      if (!payload || !(fieldKey in payload)) return null;
      const raw = payload[fieldKey];
      if (raw == null || raw === '') return null;
      const formatted = formatField(REPORT_FIELD_KIND[fieldKey], raw, lang, t);
      const dept = peer.authorDepartment ? n(peer.authorDepartment) : null;
      const author = peer.authorName || t('users.deletedUser');
      const when = date(lang, peer.latestReport.updatedAt ?? peer.latestReport.createdAt);
      return {
        key: peer.authorKey,
        label: dept ? `${author} (${dept})` : author,
        when,
        formatted,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  if (!entries.length) return null;

  return (
    <div className="mt-1.5 space-y-1">
      {entries.map((e) => (
        <div
          key={e.key}
          className="rounded-md border border-brand-100 bg-brand-50/60 px-2.5 py-1 text-xs leading-relaxed text-ink-600"
        >
          <span className="font-medium text-brand-800">{e.label}</span>
          <span className="mx-1 text-ink-500">·</span>
          <span>{e.when}:</span>{' '}
          <span className="break-words font-medium text-ink-800">{e.formatted}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * The 4-step project form from the municipal prototype. Used by admins to create/edit a project
 * (mode "admin") and by staff/admins to submit a progress report (mode "report").
 * The rules (required fields, consistency checks, payload) live in project-form.ts.
 */
export function ProjectWizard({
  mode,
  project,
  planYear,
  onSubmit,
  submitting,
  submitLabel,
  initialStatus,
  canEditInfo = false,
  peerUpdates,
}: {
  mode: WizardMode;
  project?: Project;
  planYear: number;
  onSubmit: (data: ProjectInput) => void;
  submitting?: boolean;
  submitLabel?: string;
  initialStatus?: string;
  canEditInfo?: boolean;
  peerUpdates?: PeerUserUpdate[];
}) {
  const { t, n, lang } = useI18n();
  const { data: departments = [] } = useDepartments();
  const canPickAssignees = mode === 'admin' || canEditInfo;
  // Only admins pick assignees; staff don't have access to the user list.
  const users = useUsers({ status: 'ACTIVE' }, { enabled: canPickAssignees });

  const [step, setStep] = useState(() => (initialStatus ? 1 : 0));
  const [form, setForm] = useState<Record<string, string>>(() => {
    const f = toForm(project);
    if (initialStatus) {
      f.status = initialStatus;
      if (initialStatus === 'COMPLETED') f.completionPercent = '100';
      if (initialStatus === 'NOT_STARTED') f.completionPercent = '0';
    }
    return f;
  });
  const [extraDeps, setExtraDeps] = useState<string[]>(project?.departments?.map((d) => d.department.id) ?? []);
  const [assignees, setAssignees] = useState<string[]>(project?.assignments?.map((a) => a.user.id) ?? []);
  const [dirtyTabs, setDirtyTabs] = useState<Set<ReportTab>>(
    () => (initialStatus ? new Set<ReportTab>(['progress']) : new Set()),
  );
  const [errors, setErrors] = useState<Record<string, FieldError>>({});
  const [userQuery, setUserQuery] = useState('');
  const [peersOpen, setPeersOpen] = useState(true);

  // Double-submit guard (Issue 8): blocks rapid double-clicks before React re-renders `submitting`.
  const submitLockRef = useRef(false);
  const [localSubmitting, setLocalSubmitting] = useState(false);

  useEffect(() => {
    if (!submitting && localSubmitting) {
      const id = setTimeout(() => {
        submitLockRef.current = false;
        setLocalSubmitting(false);
      }, 250);
      return () => clearTimeout(id);
    }
    if (!submitting) {
      submitLockRef.current = false;
    }
  }, [submitting, localSubmitting]);

  const isBusy = Boolean(submitting || localSubmitting);
  const locked = mode === 'report' && !canEditInfo;
  const year = Number(form.planYear) || project?.planYear || planYear;

  const markDirty = (tab?: ReportTab) => {
    if (!tab) return;
    setDirtyTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  };

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const v = e.target.value;
    const tab = fieldToTab(k);
    markDirty(tab);

    setForm((prev) => {
      const next: Record<string, string> = { ...prev, [k]: v };
      if (k === 'status') {
        if (v === 'COMPLETED') next.completionPercent = '100';
        else if (v === 'NOT_STARTED') next.completionPercent = '0';
      } else if (k === 'completionPercent' && v.trim() !== '' && Number(v) === 100) {
        next.status = 'COMPLETED';
      }

      setErrors((er) => {
        const updated = { ...er };
        delete updated[k];
        if (k === 'status' || k === 'completionPercent') {
          if (hasStatusProgressMismatch(next)) {
            updated.completionPercent = 'statusProgressMismatch';
          } else {
            delete updated.completionPercent;
          }
          if (k === 'status') delete updated.nonExecutionReasons;
        }
        if (k === 'localContributionK' && !(Number(v) > 0)) delete updated.localBudgetLine;
        if (k === 'partnerContributionK' && !(Number(v) > 0)) delete updated.partnerName;
        return updated;
      });

      return next;
    });
  };

  const errorText = (key: string): string | undefined => {
    const code = errors[key];
    if (!code) return undefined;
    if (code === 'statusProgressMismatch') return t('wiz.statusProgressMismatch');
    if (code === 'fundingEntityRequired') return t('wiz.fundingEntityRequired');
    return t('wiz.fieldRequired');
  };

  const steps = [t('wiz.step1'), t('wiz.step2'), t('wiz.step3'), t('wiz.step4')];
  const isReq = (k: string, s: number) => requiredFor(mode, s, form, { canEditInfo }).includes(k);

  const completedLowAchievement =
    (form.status === 'COMPLETED' || (form.completionPercent !== '' && Number(form.completionPercent) === 100)) &&
    (form.achievementLevel === 'AVERAGE' || form.achievementLevel === 'WEAK');

  const incompleteInfo = hasIncompleteProjectInfo(form);

  const editableDirtyTabs = useMemo(
    () => STEP_TABS.filter((tab) => dirtyTabs.has(tab) && (!locked || tab !== 'info')),
    [dirtyTabs, locked],
  );

  const canSaveCurrent =
    mode === 'admin' || editableDirtyTabs.length > 0 || !(locked && step === 0);

  function submit() {
    if (isBusy || submitLockRef.current) return;

    if (mode === 'report') {
      const currentTab = STEP_TABS[step];
      const tabsToSave: ReportTab[] =
        editableDirtyTabs.length > 0
          ? editableDirtyTabs
          : !locked || currentTab !== 'info'
            ? [currentTab]
            : [];

      if (!tabsToSave.length) {
        setStep(1);
        return;
      }

      const errs = validateTabs('report', form, tabsToSave, { canEditInfo });
      setErrors(errs);
      const firstBadTab = tabsToSave.find((tab) => TAB_KEYS[tab].some((k) => Boolean(errs[k])));
      if (firstBadTab) {
        setStep(STEP_TABS.indexOf(firstBadTab));
        return;
      }

      submitLockRef.current = true;
      setLocalSubmitting(true);
      onSubmit(
        toTabPayload(form, tabsToSave, {
          editing: true,
          canEditInfo,
          extraDepartmentIds: extraDeps,
          assigneeIds: assignees,
        }),
      );
      return;
    }

    // Admin create/edit mode: validate required fields + consistency rules across all tabs
    const errs = validateTabs('admin', form, STEP_TABS, { canEditInfo: true });
    setErrors(errs);
    const firstBadTab = STEP_TABS.find((tab) => TAB_KEYS[tab].some((k) => Boolean(errs[k])));
    if (firstBadTab) {
      setStep(STEP_TABS.indexOf(firstBadTab));
      return;
    }

    submitLockRef.current = true;
    setLocalSubmitting(true);
    onSubmit(toPayload('admin', form, { editing: !!project, extraDepartmentIds: extraDeps, assigneeIds: assignees }));
  }

  const { total: fundingTotal, gap } = funding(form);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    return (users.data ?? []).filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
  }, [users.data, userQuery]);

  const hasErrors = Object.keys(errors).length > 0;
  const saveButtonText = submitLabel ?? t('common.saveChanges');

  return (
    <Card className="overflow-hidden">
      {/* Stepper — Issue 11: Free tab switching in all modes */}
      <ol className="flex overflow-x-auto border-b border-ink-100 bg-ink-50/60 px-2 scrollbar-thin sm:px-6">
        {steps.map((label, i) => {
          const tab = STEP_TABS[i];
          const done = i < step;
          const active = i === step;
          const tabHasError = TAB_KEYS[tab].some((k) => Boolean(errors[k]));
          const tabIsDirty = dirtyTabs.has(tab);
          return (
            <li key={tab} className="min-w-[120px] flex-1 sm:min-w-0">
              <button
                type="button"
                aria-current={active ? 'step' : undefined}
                onClick={() => setStep(i)}
                className={cn(
                  'relative flex min-h-[52px] w-full flex-col items-center justify-center gap-1.5 border-b-2 px-2 py-3 text-center text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 sm:flex-row sm:gap-2 sm:py-4 sm:text-sm',
                  active
                    ? 'border-brand-600 text-brand-800'
                    : tabHasError
                      ? 'border-red-500 text-red-700 hover:text-red-900'
                      : 'border-transparent text-ink-600 hover:text-ink-900',
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                    tabHasError
                      ? 'bg-red-100 text-red-700 ring-1 ring-red-500'
                      : active
                        ? 'bg-brand-700 text-white'
                        : done
                          ? 'bg-brand-100 text-brand-700'
                          : 'bg-white text-ink-600 ring-1 ring-ink-500',
                  )}
                >
                  {done && !tabHasError ? <Check className="h-4 w-4" /> : i + 1}
                </span>
                <span className="leading-tight">{label}</span>
                {tabHasError ? (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-red-600"
                    title={t('wiz.tabHasErrors')}
                    aria-label={t('wiz.tabHasErrors')}
                  />
                ) : tabIsDirty ? (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-brand-600"
                    title={t('wiz.tabEdited')}
                    aria-label={t('wiz.tabEdited')}
                  />
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>

      <div className="p-5 sm:p-8">
        {/* Issue 3b: Compact summary of colleagues' latest updates on shared projects */}
        {!!peerUpdates?.length && (
          <div className="mb-6 rounded-xl border border-brand-200 bg-brand-50/40">
            <button
              type="button"
              onClick={() => setPeersOpen((o) => !o)}
              aria-expanded={peersOpen}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-start text-sm font-medium text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <span className="flex items-center gap-2">
                <Users className="h-4 w-4 shrink-0 text-brand-700" aria-hidden="true" />
                <span>{t('wiz.peerUpdatesTitle', { n: peerUpdates.length })}</span>
              </span>
              <span className="flex items-center gap-1 text-xs text-brand-700">
                <span>{t('wiz.peerUpdatesToggle')}</span>
                {peersOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </span>
            </button>
            {peersOpen && (
              <ul className="divide-y divide-brand-100 border-t border-brand-100 px-4 py-1">
                {peerUpdates.map((peer) => {
                  const dept = peer.authorDepartment ? n(peer.authorDepartment) : null;
                  const rep = peer.latestReport;
                  return (
                    <li key={peer.authorKey} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-ink-900">{peer.authorName || t('users.deletedUser')}</span>
                        {dept && <span className="text-ink-600"> · {dept}</span>}
                        {peer.isDeletedUser && (
                          <Badge className="ms-1.5 bg-ink-100 text-ink-600">{t('users.deletedUserBadge')}</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {rep.payload.status && (
                          <Badge className="bg-white text-ink-700 ring-1 ring-ink-200">
                            {t(`status.${rep.payload.status}` as DictKey)}
                          </Badge>
                        )}
                        {rep.payload.completionPercent != null && (
                          <span className="font-medium tabular-nums text-ink-800">{rep.payload.completionPercent}%</span>
                        )}
                        <ReportBadge status={rep.status} />
                        <span className="text-ink-600">{date(lang, rep.updatedAt ?? rep.createdAt, true)}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {step === 0 && (
          <div className="space-y-5">
            {locked && (
              <div className="flex items-center gap-2 rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-600">
                <Lock className="h-4 w-4 shrink-0" aria-hidden="true" /> {t('wiz.adminOnly')}
              </div>
            )}
            {locked && incompleteInfo && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>{t('warnings.incompleteInfoStaff')}</span>
              </div>
            )}
            {!locked && assignees.length > 0 && incompleteInfo && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>{t('warnings.incompleteInfoAdmin')}</span>
              </div>
            )}
            <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
              <div className="space-y-5">
                <div className="grid gap-5 sm:grid-cols-[1fr_140px]">
                  <Field label={t('wiz.programName')} required={isReq('programName', 0)} error={errorText('programName')}>
                    <Input value={form.programName} onChange={set('programName')} disabled={locked} invalid={Boolean(errors.programName)} />
                  </Field>
                  <Field label={t('wiz.programNumber')} required={isReq('programNumber', 0)} error={errorText('programNumber')}>
                    <Input value={form.programNumber} onChange={set('programNumber')} disabled={locked} dir="ltr" />
                  </Field>
                </div>
                <div className="grid gap-5 sm:grid-cols-[1fr_140px]">
                  <Field label={t('wiz.componentName')} required={isReq('componentName', 0)} error={errorText('componentName')}>
                    <Input value={form.componentName} onChange={set('componentName')} disabled={locked} invalid={Boolean(errors.componentName)} />
                  </Field>
                  <Field label={t('wiz.componentNumber')} required={isReq('componentNumber', 0)} error={errorText('componentNumber')}>
                    <Input value={form.componentNumber} onChange={set('componentNumber')} disabled={locked} dir="ltr" />
                  </Field>
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label={t('wiz.totalCost')} required={isReq('totalCostK', 0)} error={errorText('totalCostK')}>
                    <Input type="number" min={0} step="0.01" value={form.totalCostK} onChange={set('totalCostK')} disabled={locked} />
                  </Field>
                  <Field label={t('wiz.yearCost', { year })} required={isReq('yearCostK', 0)} error={errorText('yearCostK')}>
                    <Input type="number" min={0} step="0.01" value={form.yearCostK} onChange={set('yearCostK')} disabled={locked} />
                  </Field>
                </div>
                <div className="grid gap-5 sm:grid-cols-3">
                  <Field label={t('wiz.startDate')} required={isReq('startDate', 0)} error={errorText('startDate')}>
                    <Input type="date" value={form.startDate} onChange={set('startDate')} disabled={locked} />
                  </Field>
                  <Field label={t('wiz.dueDate')} required={isReq('dueDate', 0)} error={errorText('dueDate')}>
                    <Input type="date" value={form.dueDate} onChange={set('dueDate')} disabled={locked} />
                  </Field>
                  <Field label={t('dash.planYear')} required={isReq('planYear', 0)} error={errorText('planYear')}>
                    <Input type="number" min={2000} max={2100} value={form.planYear} placeholder={String(planYear)} onChange={set('planYear')} disabled={locked} />
                  </Field>
                </div>
              </div>

              <div className="space-y-5 rounded-xl bg-ink-50 p-4">
                <Field label={t('wiz.department')} required={isReq('departmentId', 0)} error={errorText('departmentId')}>
                  <Select value={form.departmentId} onChange={set('departmentId')} disabled={locked} invalid={Boolean(errors.departmentId)}>
                    <option value="">{t('wiz.selectDept')}</option>
                    {departments.map((d) => <option key={d.id} value={d.id}>{n(d)}</option>)}
                  </Select>
                </Field>
                <div>
                  <div className="mb-1.5 text-sm font-medium text-ink-800">{t('wiz.extraDepartments')}</div>
                  <div className="flex flex-wrap gap-2">
                    {departments.filter((d) => d.id !== form.departmentId).map((d) => {
                      const on = extraDeps.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          disabled={locked}
                          aria-pressed={on}
                          onClick={() => {
                            markDirty('info');
                            setExtraDeps((x) => (on ? x.filter((i) => i !== d.id) : [...x, d.id]));
                          }}
                          className={cn(
                            'min-h-[44px] rounded-full border px-3 py-2 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:opacity-60 sm:min-h-[34px] sm:py-1.5',
                            on ? 'border-brand-600 bg-brand-600 text-white' : 'border-ink-500 bg-white text-ink-700 hover:border-brand-600',
                          )}
                        >
                          {n(d)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {canPickAssignees && (
              <div className="rounded-xl border border-ink-100 p-4">
                <div className="mb-1 text-sm font-medium text-ink-800">{t('wiz.assignees')}</div>
                <p className="mb-3 text-xs text-ink-500">{t('wiz.assigneesHint')}</p>
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute start-3 top-3.5 h-4 w-4 text-ink-500 sm:top-3" />
                  <Input value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder={t('users.searchPh')} className="ps-9" />
                </div>
                <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
                  {filteredUsers.map((u) => {
                    const on = assignees.includes(u.id);
                    return (
                      <label key={u.id} className={cn('flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-ink-50', on && 'bg-brand-50')}>
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => {
                            markDirty('info');
                            setAssignees((x) => (on ? x.filter((i) => i !== u.id) : [...x, u.id]));
                          }}
                          className="h-4 w-4 rounded border-ink-300 text-brand-600 accent-brand-600"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-ink-800">{u.name}</span>
                          <span className="block truncate text-xs text-ink-500">{u.department ? n(u.department) : u.email}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-5">
            {completedLowAchievement && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>{t('warnings.completedLowAchievement')}</span>
              </div>
            )}
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <Field label={t('wiz.status')} required={isReq('status', 1)} error={errorText('status')}>
                  <Select value={form.status} onChange={set('status')} invalid={Boolean(errors.status)}>
                    <option value="">{t('wiz.selectStatus')}</option>
                    {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
                  </Select>
                </Field>
                <PeerFieldHint fieldKey="status" peerUpdates={peerUpdates} />
              </div>
              <div role="group" aria-labelledby="wiz-completion-label">
                <span id="wiz-completion-label" className="mb-1.5 block text-sm font-medium leading-relaxed text-ink-800">
                  {t('wiz.completion')}
                  {isReq('completionPercent', 1) && <span className="ms-1 text-accent-600">**</span>}
                </span>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    aria-label={t('wiz.completion')}
                    value={Number(form.completionPercent) || 0}
                    onChange={set('completionPercent')}
                    className="h-11 flex-1 cursor-pointer accent-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 sm:h-10"
                  />
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    aria-label={t('wiz.completion')}
                    value={form.completionPercent}
                    onChange={set('completionPercent')}
                    invalid={Boolean(errors.completionPercent)}
                    className="w-20 text-center"
                  />
                </div>
                {errors.completionPercent && <span className="mt-1 block text-xs text-red-600">{errorText('completionPercent')}</span>}
                <PeerFieldHint fieldKey="completionPercent" peerUpdates={peerUpdates} />
              </div>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <Field label={t('wiz.reasons')} required={isReq('nonExecutionReasons', 1)} error={errorText('nonExecutionReasons')}>
                  <Textarea rows={3} value={form.nonExecutionReasons} onChange={set('nonExecutionReasons')} invalid={Boolean(errors.nonExecutionReasons)} />
                </Field>
                <PeerFieldHint fieldKey="nonExecutionReasons" peerUpdates={peerUpdates} />
              </div>
              <div>
                <Field label={t('wiz.spent', { year })} required={isReq('spentK', 1)} error={errorText('spentK')}>
                  <Input type="number" min={0} step="0.01" value={form.spentK} onChange={set('spentK')} invalid={Boolean(errors.spentK)} />
                </Field>
                <PeerFieldHint fieldKey="spentK" peerUpdates={peerUpdates} />
              </div>
            </div>
            <div>
              <Field label={t('wiz.activities')} required={isReq('activities', 1)} error={errorText('activities')}>
                <Textarea rows={5} value={form.activities} onChange={set('activities')} invalid={Boolean(errors.activities)} />
              </Field>
              <PeerFieldHint fieldKey="activities" peerUpdates={peerUpdates} />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            {completedLowAchievement && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>{t('warnings.completedLowAchievement')}</span>
              </div>
            )}
            <div>
              <div className="mb-2 text-sm font-medium text-ink-800">{t('wiz.level')}</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {LEVELS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={form.achievementLevel === l}
                    onClick={() => {
                      markDirty('evaluation');
                      setForm((f) => ({ ...f, achievementLevel: f.achievementLevel === l ? '' : l }));
                    }}
                    className={cn(
                      'min-h-[44px] rounded-xl border px-3 py-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2',
                      form.achievementLevel === l ? 'border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-brand-600' : 'border-ink-500 text-ink-700 hover:border-brand-600',
                    )}
                  >
                    {t(`level.${l}`)}
                  </button>
                ))}
              </div>
              <PeerFieldHint fieldKey="achievementLevel" peerUpdates={peerUpdates} />
            </div>
            <div className="grid gap-5 sm:grid-cols-3">
              <div>
                <Field label={t('wiz.kpiName')} required={isReq('kpiName', 2)} error={errorText('kpiName')}>
                  <Input value={form.kpiName} onChange={set('kpiName')} />
                </Field>
                <PeerFieldHint fieldKey="kpiName" peerUpdates={peerUpdates} />
              </div>
              <div>
                <Field label={t('wiz.kpiTarget')} required={isReq('kpiTarget', 2)} error={errorText('kpiTarget')}>
                  <Input value={form.kpiTarget} onChange={set('kpiTarget')} />
                </Field>
                <PeerFieldHint fieldKey="kpiTarget" peerUpdates={peerUpdates} />
              </div>
              <div>
                <Field label={t('wiz.kpiActual')} required={isReq('kpiActual', 2)} error={errorText('kpiActual')}>
                  <Input value={form.kpiActual} onChange={set('kpiActual')} />
                </Field>
                <PeerFieldHint fieldKey="kpiActual" peerUpdates={peerUpdates} />
              </div>
            </div>
            <div>
              <Field label={t('wiz.evalNotes')} required={isReq('evaluationNotes', 2)} error={errorText('evaluationNotes')}>
                <Textarea rows={4} value={form.evaluationNotes} onChange={set('evaluationNotes')} />
              </Field>
              <PeerFieldHint fieldKey="evaluationNotes" peerUpdates={peerUpdates} />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <h3 className="font-semibold text-ink-900">{t('wiz.fundingTitle')}</h3>
            <div className="grid gap-5 md:grid-cols-2">
              <div className="space-y-4 rounded-xl border border-ink-100 p-4">
                <div className="font-medium text-brand-800">{t('wiz.local')}</div>
                <div>
                  <Field label={t('wiz.budgetLine')} required={isReq('localBudgetLine', 3)} error={errorText('localBudgetLine')}>
                    <Input value={form.localBudgetLine} onChange={set('localBudgetLine')} invalid={Boolean(errors.localBudgetLine)} />
                  </Field>
                  <PeerFieldHint fieldKey="localBudgetLine" peerUpdates={peerUpdates} />
                </div>
                <div>
                  <Field label={t('wiz.contribution')} required={isReq('localContributionK', 3)} error={errorText('localContributionK')}>
                    <Input type="number" min={0} step="0.01" value={form.localContributionK} onChange={set('localContributionK')} invalid={Boolean(errors.localContributionK)} />
                  </Field>
                  <PeerFieldHint fieldKey="localContributionK" peerUpdates={peerUpdates} />
                </div>
              </div>
              <div className="space-y-4 rounded-xl border border-ink-100 p-4">
                <div className="font-medium text-brand-800">{t('wiz.partner')}</div>
                <div>
                  <Field label={t('wiz.partnerName')} required={isReq('partnerName', 3)} error={errorText('partnerName')}>
                    <Input value={form.partnerName} onChange={set('partnerName')} invalid={Boolean(errors.partnerName)} />
                  </Field>
                  <PeerFieldHint fieldKey="partnerName" peerUpdates={peerUpdates} />
                </div>
                <div>
                  <Field label={t('wiz.contribution')} required={isReq('partnerContributionK', 3)} error={errorText('partnerContributionK')}>
                    <Input type="number" min={0} step="0.01" value={form.partnerContributionK} onChange={set('partnerContributionK')} invalid={Boolean(errors.partnerContributionK)} />
                  </Field>
                  <PeerFieldHint fieldKey="partnerContributionK" peerUpdates={peerUpdates} />
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-8 gap-y-1 rounded-xl bg-ink-50 px-4 py-3 text-sm">
              <span>{t('wiz.fundingTotal')}: <b className="tabular-nums">{money(lang, fundingTotal)}</b></span>
              {Number(form.totalCostK) > 0 && (
                <span>
                  {t('wiz.fundingGap')}: <b className={cn('tabular-nums', gap > 0 ? 'text-accent-700' : 'text-brand-700')}>{money(lang, Math.max(gap, 0))}</b>
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col-reverse gap-3 border-t border-ink-100 bg-ink-50/60 px-5 py-4 sm:flex-row sm:items-center sm:px-8">
        <div className="text-xs leading-relaxed text-ink-600 sm:flex-1">
          {locked && <div>{t('wiz.adminOnly')}</div>}
          {mode === 'report' && <div>{t('common.required')}</div>}
          {mode === 'report' && editableDirtyTabs.length > 0 && (
            <div className="font-medium text-brand-700">
              {t('wiz.unsavedTabs', { tabs: editableDirtyTabs.map((tab) => t(`tabs.${tab}` as DictKey)).join(' · ') })}
            </div>
          )}
          {mode === 'report' && !canSaveCurrent && (
            <div className="text-ink-600">{t('wiz.nothingToSaveHint')}</div>
          )}
          {hasErrors && <div className="font-medium text-red-600">{t('wiz.fixErrors')}</div>}
        </div>
        <div className="flex flex-wrap gap-2">
          {step > 0 && (
            <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => setStep(step - 1)}>
              {t('common.back')}
            </Button>
          )}
          {step < 3 ? (
            <>
              <Button
                variant="outline"
                icon={<Save className="h-4 w-4" />}
                className="flex-1 sm:flex-none"
                onClick={submit}
                loading={isBusy}
                disabled={!canSaveCurrent || isBusy}
              >
                {saveButtonText}
              </Button>
              <Button className="flex-1 sm:flex-none" onClick={() => setStep(step + 1)}>
                {t('common.next')}
              </Button>
            </>
          ) : (
            <Button
              icon={<Save className="h-4 w-4" />}
              className="flex-1 sm:flex-none"
              onClick={submit}
              loading={isBusy}
              disabled={!canSaveCurrent || isBusy}
            >
              {saveButtonText}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
