import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTER, toggle, universeParams } from './universe';

describe('universeParams', () => {
  it('defaults to likely + possible tech, sorted by name, first page', () => {
    expect(universeParams(DEFAULT_FILTER)).toBe('tech=likely%2Cpossible&sort=name&limit=50');
  });
  it('encodes every filter; facets drop paging', () => {
    const f = {
      ...DEFAULT_FILTER,
      q: ' razor ',
      segments: ['gcc', 'mnc'],
      cities: ['Bengaluru'],
      foundedFrom: '2015',
      foundedTo: '20',
      hasJobs: true,
      offset: 100,
    };
    expect(new URLSearchParams(universeParams(f))).toEqual(
      new URLSearchParams(
        'q=razor&tech=likely,possible&segments=gcc,mnc&cities=Bengaluru&foundedFrom=2015&hasJobs=1&sort=name&limit=50&offset=100',
      ),
    );
    expect(universeParams(f, { paging: false })).not.toContain('limit');
  });
  it('toggles chips', () => {
    expect(toggle(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggle(['a', 'b'], 'a')).toEqual(['b']);
  });
});
