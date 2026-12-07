import { describe, expect, it } from 'vitest';
import { buildHash, isUnder, parseHash } from './route';

describe('parseHash', () => {
  it('reads path and query', () => {
    const r = parseHash('#/jobs?id=abc&view=all');
    expect(r.path).toBe('/jobs');
    expect(r.query.get('id')).toBe('abc');
    expect(r.query.get('view')).toBe('all');
  });
  it('treats an empty hash as home', () => {
    expect(parseHash('').path).toBe('/');
    expect(parseHash('#/').path).toBe('/');
  });
  it('drops a trailing slash and adds a leading one', () => {
    expect(parseHash('#/outreach/import/').path).toBe('/outreach/import');
    expect(parseHash('#jobs').path).toBe('/jobs');
  });
});

describe('buildHash', () => {
  it('omits empty values', () => {
    expect(buildHash('/jobs', { id: 'x', q: '', view: null, s: undefined })).toBe('#/jobs?id=x');
    expect(buildHash('/')).toBe('#/');
  });
  it('round-trips', () => {
    const r = parseHash(buildHash('/jobs', { q: 'a b&c' }));
    expect(r.query.get('q')).toBe('a b&c');
  });
});

describe('isUnder', () => {
  it('matches nested paths only on a segment boundary', () => {
    expect(isUnder('/jobs/sources', '/jobs')).toBe(true);
    expect(isUnder('/jobs', '/jobs')).toBe(true);
    expect(isUnder('/jobsy', '/jobs')).toBe(false);
    expect(isUnder('/jobs', '/')).toBe(false);
    expect(isUnder('/', '/')).toBe(true);
  });
});
