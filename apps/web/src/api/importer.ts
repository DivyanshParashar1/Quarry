import { getJson, send, sendForm, ApiError } from './http';

// Excel/CSV import for cold outreach: upload, map columns, preview row statuses, commit, open a drafting session.

export type SingleField = 'companyName' | 'contactEmail' | 'contactName' | 'role' | 'website';

/** The server's mapping: values are column keys (`c0`, `c1`, ...) of the chosen sheet. */
export type ColumnMapping = Partial<Record<SingleField, string>> & { notes?: string[] };

export interface SheetColumn {
  key: string;
  header: string;
  sample: string[];
}

export interface PreviewRow {
  rowNo: number;
  values: Record<string, string>;
}

export interface SheetInfo {
  name: string;
  columns: SheetColumn[];
  rowCount: number;
  preview: PreviewRow[];
  suggestedMapping: ColumnMapping | null;
}

export interface UploadResult {
  importId: string;
  sheets: SheetInfo[];
}

export type RowStatus =
  | 'ok'
  | 'missing_company'
  | 'missing_email'
  | 'invalid_email'
  | 'duplicate_in_file'
  | 'already_contacted';

export interface ImportRow {
  rowNo: number;
  companyName: string;
  contactEmail: string;
  contactName: string | null;
  status: RowStatus;
  contacted: { at: string; from: string | null } | null;
}

export interface CompanyGroup {
  companyName: string;
  rows: ImportRow[];
}

export interface RowsPreview {
  sheet: string;
  counts: Record<RowStatus, number>;
  companies: CompanyGroup[];
}

export interface CommitResult {
  companiesCreated: number;
  companiesMatched: number;
  contactsCreated: number;
  contactsUpdated: number;
  skipped: Array<{ rowNo: number; reason: string }>;
  /** Which company each committed name became. */
  companies: Array<{ name: string; id: string }>;
}

export interface SessionConflict {
  contactName: string;
  email: string;
  companyName: string;
  firstEmailedFrom: string;
}

export interface OutreachSession {
  id: string;
  importId: string;
  sendingAccount: string;
  companyIds: string[];
  status: string;
  createdAt: string;
}

export type CompanyStatus = 'pending' | 'running' | 'done' | 'failed';

/** One company of a session while its emails are drafted in the background. */
export interface CompanyProgress {
  companyId: string;
  name: string;
  status: CompanyStatus;
  researched: boolean;
  /** The resume built for this company: `/api/resume-variants/<id>/pdf`. */
  resumeVariantId: string | null;
  drafts: number;
  error: string | null;
}

export interface SessionProgress extends OutreachSession {
  companies: CompanyProgress[];
}

export const uploadSheet = (file: File): Promise<UploadResult> => {
  const form = new FormData();
  form.append('file', file);
  return sendForm<UploadResult>('/api/outreach-import/upload', form);
};

export const saveMapping = (
  importId: string,
  sheet: string,
  mapping: ColumnMapping,
): Promise<unknown> => send(`/api/outreach-import/${importId}/mapping`, 'PUT', { sheet, mapping });

export const getRows = (importId: string): Promise<RowsPreview> =>
  getJson<RowsPreview>(`/api/outreach-import/${importId}/rows`);

export const commitRows = (
  importId: string,
  rowNos: number[],
  includeAlreadyContacted: boolean,
): Promise<CommitResult> =>
  send<CommitResult>(`/api/outreach-import/${importId}/commit`, 'POST', {
    rowNos,
    includeAlreadyContacted,
  });

/** The ids of the companies the commit created or matched for `names`. */
export const companyIdsFor = (names: string[], commit: CommitResult): string[] => {
  const wanted = new Set(names);
  return [...new Set(commit.companies.filter((c) => wanted.has(c.name)).map((c) => c.id))];
};

export type StartSessionResult =
  { ok: true; session: OutreachSession } | { ok: false; conflicts: SessionConflict[] };

/** Open a drafting session. A 409 means some contacts were first emailed from another account. */
export async function startSession(input: {
  importId: string;
  companyIds: string[];
  sendingAccount: string;
}): Promise<StartSessionResult> {
  try {
    return {
      ok: true,
      session: await send<OutreachSession>('/api/outreach-sessions', 'POST', input),
    };
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      const conflicts = err.body.conflicts;
      return {
        ok: false,
        conflicts: Array.isArray(conflicts) ? (conflicts as SessionConflict[]) : [],
      };
    }
    throw err;
  }
}

export const getSession = (id: string): Promise<SessionProgress> =>
  getJson<SessionProgress>(`/api/outreach-sessions/${id}`);

/** Queue the background drafting of a session (research, one resume and the emails per company). */
export const draftSession = (id: string): Promise<SessionProgress> =>
  send<SessionProgress>(`/api/outreach-sessions/${id}/draft`, 'POST');
