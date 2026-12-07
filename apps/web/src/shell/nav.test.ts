import { describe, expect, it } from 'vitest';
import { railPathFor, titleFor } from './nav';

describe('railPathFor', () => {
  it('lights up the parent of a sub-page', () => {
    expect(railPathFor('/outreach/import')).toBe('/outreach');
    expect(railPathFor('/jobs/sources')).toBe('/jobs');
    expect(railPathFor('/auto-apply')).toBe('/applications');
    expect(railPathFor('/onboarding')).toBe('/settings');
  });
  it('is home for / and unknown paths', () => {
    expect(railPathFor('/')).toBe('/');
    expect(railPathFor('/nope')).toBe('/');
  });
});

describe('titleFor', () => {
  it('names the page and its crumb', () => {
    expect(titleFor('/outreach')).toEqual({ title: 'Outreach', crumb: 'Review drafts' });
    expect(titleFor('/outreach/import').crumb).toBe('Import list');
    expect(titleFor('/')).toEqual({ title: 'Home' });
  });
});
