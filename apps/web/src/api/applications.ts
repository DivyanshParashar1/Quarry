import { getJson, send } from './http';
import type { ReviewStatus } from './review';

export const PIPELINE_STATES = [
  'candidate',
  'referral_pending',
  'ready_to_apply',
  'applied',
  'expired',
  'failed',
] as const;
export type PipelineState = (typeof PIPELINE_STATES)[number];

export interface ApplicationRow {
  jobId: string;
  title: string;
  company: string;
  applyUrl: string | null;
  state: PipelineState;
  enteredStateAt: string;
  metadata: { reason?: string; manualApply?: boolean; applyError?: string };
  inferredDeadline: string | null;
  applicationStatus: string | null;
}

export interface ApplicationsPage {
  rows: ApplicationRow[];
  total: number;
  counts: Record<PipelineState, number>;
}

export interface TimelineEntry {
  at: string;
  kind: string;
  summary: string;
}

export function listApplications(
  states: PipelineState[],
  company: string,
): Promise<ApplicationsPage> {
  const params = new URLSearchParams({ limit: '200' });
  if (states.length) params.set('state', states.join(','));
  if (company.trim()) params.set('company', company.trim());
  return getJson<ApplicationsPage>(`/api/applications?${params}`);
}

export const getTimeline = (jobId: string): Promise<TimelineEntry[]> =>
  getJson<{ timeline: TimelineEntry[] }>(`/api/applications/${jobId}/timeline`).then(
    (r) => r.timeline,
  );

export const advanceJob = (jobId: string): Promise<unknown> =>
  send(`/api/jobs/${jobId}/advance`, 'POST', {});
export const expireJob = (jobId: string, reason: string): Promise<unknown> =>
  send(`/api/jobs/${jobId}/expire`, 'POST', { reason });

// --- auto-apply: drafted application forms waiting for approval -------------------------------

export interface ApplicationField {
  key: string;
  label: string;
  required: boolean;
  value: string | null;
  source: string | null;
}

export interface ApplicationDraft {
  ats: string;
  title: string;
  company: string;
  jobUrl: string;
  fields: ApplicationField[];
  missingRequired: string[];
  previewScreenshots: string[];
}

export interface ApplicationItem {
  id: string;
  status: ReviewStatus;
  createdAt: string;
  draft: ApplicationDraft;
}

export const listApplicationDrafts = (): Promise<ApplicationItem[]> =>
  getJson<{ items: ApplicationItem[] }>(
    '/api/review?kind=application&status=pending&limit=200',
  ).then((r) => r.items);

export const answerFields = (id: string, answers: Record<string, string>): Promise<unknown> =>
  send(`/api/review/${id}`, 'PATCH', {
    fields: Object.entries(answers).map(([key, value]) => ({ key, value: value.trim() || null })),
  });

/** Opens the real form in a browser window on the machine running Quarry, filled in and not submitted. */
export const prefillForm = (id: string): Promise<{ url: string; notFound: string[] }> =>
  send(`/api/review/${id}/prefill`, 'POST', {});

export const screenshotUrl = (id: string, n: number): string =>
  `/api/review/${id}/screenshots/${n}`;

export interface ApplyAllSummary {
  considered?: number;
  drafted?: number;
  skipped?: number;
  [k: string]: unknown;
}

export const applyAll = (): Promise<ApplyAllSummary> =>
  send('/api/applications/apply-all', 'POST', {});
export const runSequencer = (): Promise<{ admitted: number; paused?: string }> =>
  send('/api/autopilot/sequence', 'POST', {});
