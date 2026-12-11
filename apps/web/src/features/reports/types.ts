import type { NamedRef } from '@/lib/types';
import type { Project, ProjectWarning, ReportTab } from '@/features/projects/types';

export type ReportStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

/** A progress report. `payload` holds the proposed project changes for the edited tabs. */
export interface Report {
  id: string;
  projectId: string;
  status: ReportStatus;
  payload: Partial<Project>;
  editedTabs?: ReportTab[];
  version?: number;
  supersedesId?: string | null;
  authorId?: string | null;
  authorName?: string | null;
  authorDepartment?: string | null;
  authorDepartmentEn?: string | null;
  reviewNote?: string | null;
  createdAt: string;
  updatedAt?: string;
  reviewedAt?: string | null;
  author?: { id: string; name: string; email?: string; department?: NamedRef | null } | null;
  reviewer?: { id: string; name: string } | null;
  project?: Partial<Project> & { id: string; componentName: string };
  hasConflict?: boolean;
  pendingCountForProject?: number;
}

export interface PeerUserUpdate {
  authorKey: string;
  authorId: string | null;
  authorName: string | null;
  authorDepartment?: string | { name: string; nameEn?: string | null } | null;
  authorDepartmentEn?: string | null;
  isDeletedUser: boolean;
  latestReport: Report;
  hasPending: boolean;
}

export interface AuthorReportHistory {
  authorKey: string;
  authorId: string | null;
  authorName: string | null;
  authorDepartment?: string | { name: string; nameEn?: string | null } | null;
  authorDepartmentEn?: string | null;
  isDeletedUser: boolean;
  latest: Report;
  versions: Report[];
}

export function formatPeerDepartment(
  peer: Pick<PeerUserUpdate, 'authorDepartment' | 'authorDepartmentEn'>,
  lang: 'ar' | 'en',
): string | null {
  if (!peer.authorDepartment) return null;
  if (typeof peer.authorDepartment === 'string') {
    return (lang === 'en' ? peer.authorDepartmentEn ?? peer.authorDepartment : peer.authorDepartment) || null;
  }
  return (lang === 'en' ? peer.authorDepartment.nameEn ?? peer.authorDepartment.name : peer.authorDepartment.name) || null;
}

export interface ReportContext {
  project: Project;
  myPendingReport: Report | null;
  myLatestReport: Report | null;
  lastReportAt: string | null;
  otherUsersUpdates: PeerUserUpdate[];
  historyByAuthor: AuthorReportHistory[];
  hasConflict: boolean;
  warnings: ProjectWarning[];
}

/** A report together with the full current project, peer reports, author history, and warnings. */
export type ReportWithProject = Report & {
  project: Project;
  peerReports?: (Report | PeerUserUpdate)[];
  authorHistory?: Report[];
  hasConflict?: boolean;
  warnings?: ProjectWarning[];
};

export interface ReportFilters { status?: ReportStatus; projectId?: string }
