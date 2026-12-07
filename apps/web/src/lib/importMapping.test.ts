import { describe, expect, it } from 'vitest';
import type { CompanyGroup, ImportRow, RowStatus } from '@/api/importer';
import {
  assignField,
  EMPTY_MAPPING,
  fromSuggestion,
  isComplete,
  labelsFor,
  readyCount,
  rowNosFor,
  selectableCompanies,
  toggleNote,
  toRequest,
} from './importMapping';

const row = (rowNo: number, status: RowStatus): ImportRow => ({
  rowNo,
  companyName: 'x',
  contactEmail: 'a@b.co',
  contactName: null,
  status,
  contacted: null,
});
const groups: CompanyGroup[] = [
  { companyName: 'Acme', rows: [row(2, 'ok'), row(3, 'missing_email')] },
  { companyName: 'Beta', rows: [row(4, 'already_contacted')] },
  { companyName: 'Gamma', rows: [row(5, 'ok'), row(6, 'ok')] },
];

describe('mapping state', () => {
  it('a column feeds one field: assigning moves it', () => {
    let s = assignField(EMPTY_MAPPING, 'companyName', 'c0');
    s = assignField(s, 'contactEmail', 'c0');
    expect(s.fields).toEqual({ contactEmail: 'c0' });
  });

  it('assigning null clears the field', () => {
    const s = assignField(assignField(EMPTY_MAPPING, 'role', 'c3'), 'role', null);
    expect(s.fields).toEqual({});
  });

  it('a column moved to a field leaves Notes, and a note column leaves its field', () => {
    let s = toggleNote(EMPTY_MAPPING, 'c4');
    s = assignField(s, 'website', 'c4');
    expect(s).toEqual({ fields: { website: 'c4' }, notes: [] });
    s = toggleNote(s, 'c4');
    expect(s).toEqual({ fields: {}, notes: ['c4'] });
    expect(toggleNote(s, 'c4').notes).toEqual([]);
  });

  it('is complete only with company and email', () => {
    expect(isComplete(assignField(EMPTY_MAPPING, 'companyName', 'c0'))).toBe(false);
    const s = assignField(assignField(EMPTY_MAPPING, 'companyName', 'c0'), 'contactEmail', 'c1');
    expect(isComplete(s)).toBe(true);
  });

  it('builds the server request, with notes only when present', () => {
    let s = assignField(assignField(EMPTY_MAPPING, 'companyName', 'c0'), 'contactEmail', 'c1');
    expect(toRequest(s)).toEqual({ companyName: 'c0', contactEmail: 'c1' });
    s = toggleNote(s, 'c5');
    expect(toRequest(s)).toEqual({ companyName: 'c0', contactEmail: 'c1', notes: ['c5'] });
    expect(toRequest(EMPTY_MAPPING)).toBeNull();
  });

  it('starts from the server suggestion', () => {
    expect(fromSuggestion({ companyName: 'c0', contactEmail: 'c2', notes: ['c3'] })).toEqual({
      fields: { companyName: 'c0', contactEmail: 'c2' },
      notes: ['c3'],
    });
    expect(fromSuggestion(null)).toEqual(EMPTY_MAPPING);
  });

  it('names what a column is mapped to', () => {
    const s = toggleNote(assignField(EMPTY_MAPPING, 'contactEmail', 'c1'), 'c2');
    expect(labelsFor(s, 'c1')).toEqual(['Contact email']);
    expect(labelsFor(s, 'c2')).toEqual(['Notes']);
    expect(labelsFor(s, 'c9')).toEqual([]);
  });
});

describe('row selection', () => {
  const counts = {
    ok: 3,
    missing_company: 0,
    missing_email: 1,
    invalid_email: 0,
    duplicate_in_file: 0,
    already_contacted: 2,
  };

  it('counts ready rows with or without already-contacted ones', () => {
    expect(readyCount(counts, false)).toBe(3);
    expect(readyCount(counts, true)).toBe(5);
  });

  it('lists companies that have a draftable row', () => {
    expect(selectableCompanies(groups, false)).toEqual([
      { name: 'Acme', contacts: 1 },
      { name: 'Gamma', contacts: 2 },
    ]);
    expect(selectableCompanies(groups, true).map((c) => c.name)).toEqual(['Acme', 'Beta', 'Gamma']);
  });

  it('commits only the chosen companies draftable rows', () => {
    expect(rowNosFor(groups, new Set(['Acme', 'Beta']), false)).toEqual([2]);
    expect(rowNosFor(groups, new Set(['Acme', 'Beta']), true)).toEqual([2, 4]);
    expect(rowNosFor(groups, new Set(), true)).toEqual([]);
  });
});
