import { describe, expect, it } from 'vitest';
import type { CompanyProgress, SessionProgress } from '../api/importer';
import { pollInterval, reasonOf, statusTone, summarize } from './draftProgress';

const company = (status: CompanyProgress['status']): CompanyProgress => ({
  companyId: status,
  name: status,
  status,
  researched: status !== 'pending',
  resumeVariantId: null,
  drafts: 0,
  error: null,
});

describe('summarize', () => {
  it('counts a company as finished when it is done or failed', () => {
    const s = summarize([
      company('done'),
      company('failed'),
      company('running'),
      company('pending'),
    ]);
    expect(s).toEqual({ total: 4, finished: 2, failed: 1 });
  });
});

describe('pollInterval', () => {
  const session = (status: string) => ({ status, companies: [] }) as unknown as SessionProgress;

  it('polls only while the session is drafting', () => {
    expect(pollInterval(session('drafting'), 3000)).toBe(3000);
    expect(pollInterval(session('ready'), 3000)).toBe(false);
    expect(pollInterval(session('draft'), 3000)).toBe(false);
    expect(pollInterval(undefined, 3000)).toBe(false);
  });
});

describe('status display', () => {
  it('marks failures as errors and shows the first line of a reason', () => {
    expect(statusTone('failed')).toBe('error');
    expect(statusTone('done')).toBe('ok');
    expect(reasonOf('no approved resume after 3 cycle(s)\n  - cycle 1: x')).toBe(
      'no approved resume after 3 cycle(s)',
    );
  });
});
