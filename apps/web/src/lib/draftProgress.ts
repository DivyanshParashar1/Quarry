import type { CompanyProgress, CompanyStatus, SessionProgress } from '../api/importer';
import type { Tone } from '../ui';

// Pure logic of the drafting progress view on the Import page.

export interface ProgressSummary {
  total: number;
  /** Companies that are finished, drafted or failed. */
  finished: number;
  failed: number;
}

export function summarize(companies: CompanyProgress[]): ProgressSummary {
  const failed = companies.filter((c) => c.status === 'failed').length;
  return {
    total: companies.length,
    finished: companies.filter((c) => c.status === 'done').length + failed,
    failed,
  };
}

/** Poll while the server is still drafting; a finished session needs no more requests. */
export const pollInterval = (
  session: SessionProgress | undefined,
  everyMs: number,
): number | false => (session?.status === 'drafting' ? everyMs : false);

export const STATUS_LABEL: Record<CompanyStatus, string> = {
  pending: 'Waiting',
  running: 'Drafting',
  done: 'Done',
  failed: 'Failed',
};

export const statusTone = (status: CompanyStatus): Tone =>
  status === 'done' ? 'ok' : status === 'failed' ? 'error' : 'neutral';

/** The first line of a failure, which is the reason; the rest is the builder's list of problems. */
export const reasonOf = (error: string): string => error.split('\n')[0] ?? error;
