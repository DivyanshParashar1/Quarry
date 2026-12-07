import { getJson, send } from './http';

// Review items of kind `outreach`: one drafted email per contact, waiting for a one-click decision.

export type ReviewStatus =
  'pending' | 'approved' | 'rejected' | 'executed' | 'failed' | 'cancelled';

export interface DraftAttachment {
  filename: string;
  contentType: string;
  path: string;
  resumeVariantId: string | null;
}

/** What the researched draft is built on; present only on researched drafts. */
export interface DraftResearch {
  whatTheyDo: string;
  connectingProject: string;
  theirProblem: string;
}

export interface EmailDraft {
  to: string;
  toName: string;
  subject: string;
  body: string;
  attachments: DraftAttachment[];
  purpose: string | null;
  /** ISO time of the reserved slot once scheduled. */
  sendAt: string | null;
  research?: DraftResearch | null;
}

export interface ReviewItem {
  id: string;
  kind: 'application' | 'outreach' | 'followup' | 'referral_ask' | 'attention';
  batchId: string | null;
  status: ReviewStatus;
  draft: EmailDraft;
  decisionNote: string | null;
  createdAt: string;
  contactName: string | null;
  contactEmail: string | null;
  companyName: string | null;
}

const OUTREACH_STATUSES: ReviewStatus[] = ['pending', 'approved', 'rejected', 'executed'];

export const listOutreachDrafts = (): Promise<ReviewItem[]> =>
  getJson<{ items: ReviewItem[] }>(
    `/api/review?kind=outreach&status=${OUTREACH_STATUSES.join(',')}&limit=500`,
  ).then((r) => r.items);

/** The decision endpoints answer the updated row; callers only need to know it worked. */
export interface Decided {
  id: string;
  status: ReviewStatus;
}

export const approveItem = (id: string): Promise<Decided> =>
  send<Decided>(`/api/review/${id}/approve`, 'POST', {});

export const rejectItem = (id: string, reason = ''): Promise<Decided> =>
  send<Decided>(`/api/review/${id}/reject`, 'POST', reason ? { reason } : {});

export const editDraft = (
  id: string,
  patch: { subject: string; body: string },
): Promise<ReviewItem> => send<ReviewItem>(`/api/review/${id}`, 'PATCH', patch);

/** The resume PDF a draft carries (a resume variant), or null when none is attached. */
export function resumePdfUrl(draft: EmailDraft): string | null {
  const id = draft.attachments.find((a) => a.resumeVariantId)?.resumeVariantId;
  return id ? `/api/resume-variants/${id}/pdf` : null;
}
