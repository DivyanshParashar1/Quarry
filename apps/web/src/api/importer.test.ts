import { describe, expect, it } from 'vitest';
import { companyIdsFor, type CommitResult } from './importer';

const commit: CommitResult = {
  companiesCreated: 1,
  companiesMatched: 1,
  contactsCreated: 2,
  contactsUpdated: 0,
  skipped: [],
  companies: [
    { name: 'Acme', id: 'a' },
    { name: 'Globex', id: 'g' },
  ],
};

describe('companyIdsFor', () => {
  it('returns the ids of the wanted companies only', () => {
    expect(companyIdsFor(['Globex'], commit)).toEqual(['g']);
  });

  it('ignores names the commit did not create or match', () => {
    expect(companyIdsFor(['Acme', 'Nope'], commit)).toEqual(['a']);
  });
});
