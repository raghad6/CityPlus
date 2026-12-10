'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CalendarDays, CheckCircle2, ChevronDown, ChevronUp, ClipboardEdit, Pencil, Trash2, Users } from 'lucide-react';
import { useI18n, type DictKey } from '@/i18n';
import { daysFromNow, date, money } from '@/lib/format';
import { Avatar, Badge, Button, Card, CardHeader, ConfirmModal, Loading, Progress, buttonClasses } from '@/components/ui';
import { useMe } from '@/features/auth/hooks';
import { ReportBadge } from '@/features/reports/components/ReportBadge';
import type { Report } from '@/features/reports/types';
import { useDeleteProject, useProject } from '../hooks';
import { isOpen, type ProjectWarning } from '../types';
import { StatusBadge } from './StatusBadge';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-2.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
      <dt className="text-sm text-ink-500">{label}</dt>
      <dd className="whitespace-pre-line text-sm text-ink-900">{value ?? '—'}</dd>
    </div>
  );
}

function warningText(w: ProjectWarning, area: 'admin' | 'portal', t: (k: DictKey) => string): string {
  switch (w.code) {
    case 'COMPLETED_LOW_ACHIEVEMENT':
      return t('warnings.completedLowAchievement');
    case 'COMPLETED_NO_REPORTS':
      return t('warnings.completedNoReports');
    case 'STATUS_PROGRESS_CONFLICT':
      return t('warnings.statusProgressConflict');
    case 'INCOMPLETE_PROJECT_INFO':
      return area === 'portal' ? t('warnings.incompleteInfoStaff') : t('warnings.incompleteInfoAdmin');
  }
}

interface TeamAuthorGroup {
  authorKey: string;
  authorName: string;
  departmentName: string | null;
  isDeletedUser: boolean;
  latest: Report;
  versions: Report[];
}

/** Read-only project page. Admins get edit/delete/update buttons; staff get submit or edit-pending report on open projects. */
export function ProjectDetail({ id, area }: { id: string; area: 'admin' | 'portal' }) {
  const { t, n, lang } = useI18n();
  const router = useRouter();
  const { data: me } = useMe();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [expandedAuthors, setExpandedAuthors] = useState<Record<string, boolean>>({});
  const { data: p, isLoading } = useProject(id);
  const del = useDeleteProject(id, { success: t('projects.deleted'), onSuccess: () => router.replace('/admin/projects') });

  const teamGroups = useMemo<TeamAuthorGroup[]>(() => {
    if (!p) return [];
    const byKey = new Map<string, TeamAuthorGroup>();
    const addReport = (r: Report) => {
      const key = r.author?.id ?? r.authorId ?? (r.authorName ? `deleted:${r.authorName}` : `anon:${r.id}`);
      const authorName = r.author?.name ?? r.authorName ?? t('users.deletedUser');
      const deptName = r.author?.department
        ? n(r.author.department)
        : (lang === 'en' ? r.authorDepartmentEn ?? r.authorDepartment : r.authorDepartment) ?? null;
      const isDeleted = !r.author;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          authorKey: key,
          authorName,
          departmentName: deptName,
          isDeletedUser: isDeleted,
          latest: r,
          versions: [r],
        });
      } else {
        if (!existing.versions.some((v) => v.id === r.id)) {
          existing.versions.push(r);
          if (new Date(r.createdAt).getTime() > new Date(existing.latest.createdAt).getTime()) {
            existing.latest = r;
          }
        }
      }
    };

    for (const r of p.reports ?? []) addReport(r);
    for (const peer of p.peerUpdates ?? []) {
      const existing = byKey.get(peer.authorKey);
      if (!existing) {
        byKey.set(peer.authorKey, {
          authorKey: peer.authorKey,
          authorName: peer.authorName || t('users.deletedUser'),
          departmentName: peer.authorDepartment ? n(peer.authorDepartment) : null,
          isDeletedUser: peer.isDeletedUser,
          latest: peer.latestReport,
          versions: [peer.latestReport],
        });
      } else if (!existing.versions.some((v) => v.id === peer.latestReport.id)) {
        existing.versions.push(peer.latestReport);
      }
    }

    const groups = Array.from(byKey.values());
    for (const g of groups) {
      g.versions.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      g.latest = g.versions[0];
    }
    return groups;
  }, [p, lang, n, t]);

  if (isLoading || !p) return <Loading />;
  const d = daysFromNow(p.dueDate);
  const open = isOpen(p.status);
  const reportHref = `/${area}/projects/${p.id}/report`;

  const hasMyPending = p.reports?.some(
    (r) => r.status === 'PENDING' && (!me?.id || r.author?.id === me.id || r.authorId === me.id),
  );

  const showTeamUpdates = (p.peerUpdates?.length ?? 0) > 0 || teamGroups.length > 1;

  const authorDisplay = (r: Report) => r.author?.name ?? r.authorName ?? t('users.deletedUser');

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/${area}/projects`} className="mb-3 inline-flex min-h-[44px] items-center gap-1 rounded-lg px-1 text-sm text-ink-600 hover:text-ink-900 sm:min-h-0">
          <ArrowRight className="h-4 w-4 ltr:rotate-180" aria-hidden="true" /> {t(area === 'admin' ? 'nav.projects' : 'nav.myProjects')}
        </Link>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <StatusBadge status={p.status} />
              {p.componentNumber && <Badge className="bg-ink-100 text-ink-600"><span dir="ltr">{p.componentNumber}</span></Badge>}
              {p.department && <Badge className="bg-brand-50 text-brand-800">{n(p.department)}</Badge>}
              {p.departments.map((x) => <Badge key={x.department.id} className="bg-ink-100 text-ink-600">{n(x.department)}</Badge>)}
            </div>
            <h1 className="text-2xl font-bold leading-snug text-ink-900">{p.componentName}</h1>
            <p className="mt-1 text-sm text-ink-500">{t('projects.program')}: {p.programName}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {area === 'admin' ? (
              <>
                <Button variant="secondary" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>{t('common.delete')}</Button>
                <Link href={reportHref} className={buttonClasses({ variant: 'secondary' })}>
                  <ClipboardEdit className="h-4 w-4" aria-hidden="true" /> {t('portal.update')}
                </Link>
                <Link href={`/admin/projects/${p.id}/edit`} className={buttonClasses()}>
                  <Pencil className="h-4 w-4" aria-hidden="true" /> {t('projects.editProject')}
                </Link>
              </>
            ) : (
              open && (
                hasMyPending ? (
                  <Link href={reportHref} className={buttonClasses()}>
                    <ClipboardEdit className="h-4 w-4" aria-hidden="true" /> {t('reports.editPending')}
                  </Link>
                ) : (
                  <>
                    <Link href={`${reportHref}?complete=1`} className={buttonClasses({ variant: 'secondary' })}>
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t('portal.markComplete')}
                    </Link>
                    <Link href={reportHref} className={buttonClasses()}>
                      <ClipboardEdit className="h-4 w-4" aria-hidden="true" /> {t('projects.submitReport')}
                    </Link>
                  </>
                )
              )
            )}
          </div>
        </div>
      </div>

      {/* Issues 12 & 26: Project data-quality & incomplete info warnings */}
      {!!p.warnings?.length && (
        <div className="space-y-2">
          {p.warnings.map((w) => (
            <div
              key={w.code}
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>{warningText(w, area, t)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <div className="text-sm text-ink-500">{t('projects.col.progress')}</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{p.completionPercent}%</div>
          <Progress value={p.completionPercent} className="mt-2" />
        </Card>
        <Card className="p-5">
          <div className="text-sm text-ink-500">{t('dash.totalCost')}</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{money(lang, p.totalCostK)}</div>
          <div className="mt-1 text-xs text-ink-500">{p.planYear}: {money(lang, p.yearCostK)}</div>
        </Card>
        <Card className="p-5">
          <div className="text-sm text-ink-500">{t('dash.spent')}</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{money(lang, p.spentK)}</div>
          {!!p.yearCostK && <Progress tone="brand" value={((p.spentK ?? 0) / p.yearCostK) * 100} className="mt-2" />}
        </Card>
        <Card className="p-5">
          <div className="flex items-center gap-1.5 text-sm text-ink-500"><CalendarDays className="h-4 w-4" /> {t('projects.timeline')}</div>
          <div className="mt-1 text-sm tabular-nums">{date(lang, p.startDate)} – {date(lang, p.dueDate)}</div>
          {d !== null && open && (
            <div className={`mt-1 text-xs font-medium ${d < 0 ? 'text-accent-700' : 'text-ink-500'}`}>
              {d === 0 ? t('dash.dueToday') : d > 0 ? t('dash.dueIn', { n: d }) : t('dash.lateBy', { n: -d })}
            </div>
          )}
        </Card>
      </div>

      {/* Issue 3b: Side-by-side updates by team member on shared projects */}
      {showTeamUpdates && (
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Users className="h-4 w-4 text-brand-700" aria-hidden="true" />
                {t('projects.teamUpdates')}
                <Badge className="bg-brand-50 text-brand-800">{t('projects.teamUpdatesCount', { n: teamGroups.length })}</Badge>
              </span>
            }
          />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            {teamGroups.map((g) => {
              const rep = g.latest;
              const isExpanded = Boolean(expandedAuthors[g.authorKey]);
              return (
                <div key={g.authorKey} className="flex flex-col rounded-xl border border-ink-100 bg-ink-50/40 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar name={g.authorName} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-ink-900">{g.authorName}</span>
                          {g.isDeletedUser && <Badge className="bg-ink-100 text-ink-600">{t('users.deletedUserBadge')}</Badge>}
                        </div>
                        {g.departmentName && <div className="truncate text-xs text-ink-600">{g.departmentName}</div>}
                      </div>
                    </div>
                    <ReportBadge status={rep.status} />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-600">
                    {rep.version != null && (
                      <Badge className="bg-white text-ink-700 ring-1 ring-ink-200">v{rep.version}</Badge>
                    )}
                    <span>{date(lang, rep.updatedAt ?? rep.createdAt, true)}</span>
                    {g.versions.length > 1 && (
                      <span className="text-brand-700">· {t('projects.versionCount', { n: g.versions.length })}</span>
                    )}
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-white p-2.5 text-xs ring-1 ring-ink-100">
                    <div>
                      <div className="text-ink-500">{t('projects.col.status')}</div>
                      <div className="mt-0.5 font-medium text-ink-900">
                        {rep.payload.status ? t(`status.${rep.payload.status}` as DictKey) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-ink-500">{t('projects.col.progress')}</div>
                      <div className="mt-0.5 font-medium tabular-nums text-ink-900">
                        {rep.payload.completionPercent != null ? `${rep.payload.completionPercent}%` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-ink-500">{t('dash.spent')}</div>
                      <div className="mt-0.5 font-medium tabular-nums text-ink-900">
                        {rep.payload.spentK != null ? money(lang, Number(rep.payload.spentK)) : '—'}
                      </div>
                    </div>
                  </div>

                  {!!rep.editedTabs?.length && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {rep.editedTabs.map((tab) => (
                        <Badge key={tab} className="bg-brand-50 text-brand-800">{t(`tabs.${tab}` as DictKey)}</Badge>
                      ))}
                    </div>
                  )}

                  {area === 'admin' && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-2.5">
                      <Link href={`/admin/reports/${rep.id}`} className="text-xs font-medium text-brand-700 hover:underline">
                        {t('reports.reviewPeer')}
                      </Link>
                      {g.versions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setExpandedAuthors((prev) => ({ ...prev, [g.authorKey]: !prev[g.authorKey] }))}
                          className="inline-flex items-center gap-1 text-xs font-medium text-ink-600 hover:text-ink-900"
                        >
                          {isExpanded ? t('projects.hideHistory') : t('projects.showHistory')}
                          {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                      )}
                    </div>
                  )}

                  {area === 'admin' && isExpanded && g.versions.length > 1 && (
                    <ol className="mt-2 space-y-1.5 border-t border-ink-100 pt-2">
                      {g.versions.map((ver) => (
                        <li key={ver.id}>
                          <Link
                            href={`/admin/reports/${ver.id}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-2 text-xs ring-1 ring-ink-100 hover:ring-brand-300"
                          >
                            <span className="flex items-center gap-1.5 font-medium text-ink-800">
                              {ver.version != null && <span>v{ver.version}</span>}
                              <ReportBadge status={ver.status} />
                            </span>
                            <span className="text-ink-600">{date(lang, ver.createdAt, true)}</span>
                          </Link>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title={t('projects.followup')} />
            <dl className="divide-y divide-ink-100 px-5 pb-3">
              <Row label={t('wiz.status')} value={<StatusBadge status={p.status} />} />
              <Row label={t('wiz.reasons')} value={p.nonExecutionReasons} />
              <Row label={t('wiz.spent', { year: p.planYear })} value={money(lang, p.spentK)} />
              <Row label={t('wiz.activities')} value={p.activities} />
            </dl>
          </Card>
          <Card>
            <CardHeader title={t('projects.evaluation')} />
            <dl className="divide-y divide-ink-100 px-5 pb-3">
              <Row label={t('wiz.level')} value={p.achievementLevel ? t(`level.${p.achievementLevel}`) : null} />
              <Row label={t('wiz.kpiName')} value={p.kpiName} />
              <Row label={`${t('wiz.kpiTarget')} / ${t('wiz.kpiActual')}`} value={p.kpiTarget || p.kpiActual ? `${p.kpiTarget ?? '—'} / ${p.kpiActual ?? '—'}` : null} />
              <Row label={t('wiz.evalNotes')} value={p.evaluationNotes} />
            </dl>
          </Card>
          <Card>
            <CardHeader title={t('projects.funding')} />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <div className="rounded-xl bg-brand-50 p-4">
                <div className="text-sm font-medium text-brand-800">{t('wiz.local')}</div>
                <div className="mt-1 text-xl font-bold tabular-nums">{money(lang, p.localContributionK)}</div>
                <div className="mt-1 text-xs text-ink-600">{p.localBudgetLine ?? '—'}</div>
              </div>
              <div className="rounded-xl bg-ink-50 p-4">
                <div className="text-sm font-medium text-ink-700">{t('wiz.partner')}</div>
                <div className="mt-1 text-xl font-bold tabular-nums">{money(lang, p.partnerContributionK)}</div>
                <div className="mt-1 text-xs text-ink-600">{p.partnerName ?? '—'}</div>
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title={t('projects.team')} />
            <ul className="space-y-1 p-3">
              {!p.assignments?.length && <li className="px-2 py-4 text-center text-sm text-ink-600">{t('projects.noTeam')}</li>}
              {p.assignments?.map(({ user }) => (
                <li key={user.id} className="flex items-center gap-3 rounded-lg px-2 py-2">
                  <Avatar name={user.name} />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-ink-800">{user.name}</div>
                    <div className="truncate text-xs text-ink-500">{user.department ? n(user.department) : user.email}</div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title={t('projects.history')} />
            <ol className="space-y-3 p-5">
              {!p.reports?.length && <li className="py-2 text-center text-sm text-ink-600">{t('projects.noReports')}</li>}
              {p.reports?.map((r) => {
                const deletedAuthor = !r.author;
                const inner = (
                  <div className="rounded-lg border border-ink-100 p-3 transition hover:border-brand-200">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <ReportBadge status={r.status} />
                        {r.version != null && (
                          <Badge className="bg-ink-100 text-ink-700">v{r.version}</Badge>
                        )}
                      </div>
                      <span className="text-xs text-ink-600">{date(lang, r.createdAt, true)}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-ink-700">
                      <span>{t('reports.submittedBy', { name: authorDisplay(r) })}</span>
                      {deletedAuthor && <Badge className="bg-ink-100 text-ink-600">{t('users.deletedUserBadge')}</Badge>}
                    </div>
                    {r.payload.completionPercent != null && (
                      <div className="text-xs text-ink-600">{t('projects.col.progress')}: {r.payload.completionPercent}%</div>
                    )}
                    {!!r.editedTabs?.length && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {r.editedTabs.map((tab) => (
                          <Badge key={tab} className="bg-brand-50 text-brand-800">{t(`tabs.${tab}` as DictKey)}</Badge>
                        ))}
                      </div>
                    )}
                    {r.reviewNote && <div className="mt-1.5 rounded bg-ink-50 px-2 py-1 text-xs text-ink-600">{r.reviewNote}</div>}
                  </div>
                );
                return (
                  <li key={r.id}>
                    {area === 'admin' ? <Link href={`/admin/reports/${r.id}`} className="block rounded-lg">{inner}</Link> : inner}
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>
      </div>

      <ConfirmModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => del.mutate(undefined)}
        loading={del.isPending}
        title={`${t('common.delete')}: ${p.componentName}`}
      />
    </div>
  );
}
