import { getJson, send } from './http';

export type MatchMethod = 'llm' | 'keyword' | 'prefilter' | 'filtered';

export interface JobRow {
  id: string;
  company: string;
  title: string;
  locations: string[];
  remotePolicy: string | null;
  seniority: string | null;
  applyUrl: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  closedAt: string | null;
  score: number | null;
  method: MatchMethod | null;
}

export interface JobsPage {
  total: number;
  rows: JobRow[];
}

export interface Rubric {
  stack_fit?: number;
  seniority_fit?: number;
  location_fit?: number;
  eligibility?: number;
  concerns?: string[];
}

export interface JobDetail {
  id: string;
  company: { id: string; name: string; domain: string | null };
  title: string;
  locations: string[];
  remotePolicy: string | null;
  seniority: string | null;
  descriptionMd: string | null;
  applyUrl: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  /** `unclear`: remote with no country; waiting for the user to keep or drop it. */
  locationScope?: 'india' | 'unclear';
  deadline?: { date: string | null; confidence: number | null; rationale: string | null } | null;
  match: {
    method: MatchMethod;
    score: number;
    rubric: Rubric;
    reasons: string;
    createdAt: string;
  } | null;
  sources: Array<{ sourcePlugin: string; externalId: string; url: string | null }>;
}

export const listJobs = (params: URLSearchParams, signal?: AbortSignal): Promise<JobsPage> =>
  getJson<JobsPage>(`/api/jobs?${params}`, signal);

export const getJob = (id: string): Promise<JobDetail> => getJson<JobDetail>(`/api/jobs/${id}`);

export const decideScope = (
  id: string,
  decision: 'india' | 'drop',
): Promise<{ result: 'kept' | 'dropped' }> => send(`/api/jobs/${id}/scope`, 'POST', { decision });

/** Draft an application for the job into the review queue (Greenhouse, Lever, Ashby, ...). */
export const draftApplication = (
  id: string,
): Promise<{ id: string; draft: { missingRequired?: string[] } }> =>
  send(`/api/jobs/${id}/apply`, 'POST', {});

export interface DiscoveredCompany {
  id: string;
  name: string;
  domain: string | null;
  discoveredVia: string | null;
  discoveredAt: string | null;
  sources: Array<{ atsType: string; boardToken: string | null; status: string }>;
}

export interface DiscoveredPage {
  days: number;
  companies: DiscoveredCompany[];
  lastDay: number;
  alertThreshold: number;
  alert: boolean;
  running: string | null;
}

export const getDiscovered = (days: number): Promise<DiscoveredPage> =>
  getJson<DiscoveredPage>(`/api/companies/discovered?days=${days}`);

export const runDiscovery = (): Promise<{ started: string }> =>
  send('/api/discovery/nightly', 'POST', {});

export const recheckSources = (): Promise<{
  checked: number;
  newSources: number;
  staleSources: number;
}> => send('/api/discovery/recheck', 'POST', {});
