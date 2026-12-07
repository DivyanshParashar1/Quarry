import { describe, expect, it } from 'vitest';
import type { ContactHistory } from '@quarry/db';
import { applyHistory, countStatuses, groupByCompany, nameFromEmail, normalizeRows, websiteDomain } from './rows.js';
import { columnsOf, parseSheet } from './sheet.js';
import { startupsSheet } from './test-sheets.js';

const MAPPING = { companyName: 'c3', contactEmail: 'c0', contactName: 'c4', role: 'c5', website: 'c1', notes: ['c2', 'c1'] };

async function rows(mapping = MAPPING) {
  const parsed = parseSheet((await startupsSheet()).grid);
  return normalizeRows(parsed.rows, columnsOf(parsed), mapping);
}

describe('normalizeRows', () => {
  it('normalises every row and gives each its status', async () => {
    const r = await rows();
    expect(r.map((x) => [x.rowNo, x.status])).toEqual([
      [4, 'ok'],
      [5, 'missing_email'],
      [6, 'duplicate_in_file'],
      [7, 'ok'],
      [8, 'invalid_email'],
      [9, 'missing_company'],
      [10, 'ok'],
    ]);
    expect(r[0]).toEqual({
      rowNo: 4,
      companyName: 'Acme',
      contactEmail: 'asha@acme.com',
      contactName: 'Asha Rao',
      role: 'CEO',
      website: 'https://www.acme.com',
      notes: 'Remarks: Seed stage\nWebsite: https://www.acme.com',
      status: 'ok',
      contacted: null,
    });
    expect(r[3]).toMatchObject({ contactName: null, role: null, notes: 'Remarks: Hiring, backend\nWebsite: globex.io' });
    expect(r[4]).toMatchObject({ contactEmail: 'not-an-email', status: 'invalid_email' });
  });

  it('takes only what is mapped and drops rows empty in every mapped column', async () => {
    const r = await rows({ companyName: 'c3', contactEmail: 'c0' } as typeof MAPPING);
    expect(r[0]).toMatchObject({ contactName: null, role: null, website: null, notes: null });
    expect(normalizeRows([{ rowNo: 2, values: { a: '', b: '', z: 'ignored' } }], [], { companyName: 'a', contactEmail: 'b' })).toEqual([]);
  });

  it('lower-cases a valid address and finds it inside "Name <addr>" cells', () => {
    const [row] = normalizeRows([{ rowNo: 2, values: { a: 'Acme', b: 'Asha <ASHA@Acme.com>;x@y.co' } }], [], { companyName: 'a', contactEmail: 'b' });
    expect(row).toMatchObject({ contactEmail: 'asha@acme.com', status: 'ok' });
  });
});

describe('applyHistory', () => {
  const at = new Date('2026-11-20T05:00:00Z');
  const history = new Map<string, ContactHistory>([
    ['asha@acme.com', { at, fromAddress: 'me@gmail.com' }],
    ['old@wayne.com', { at, fromAddress: null }],
    ['sam@hooli.com', { at, fromAddress: 'x@gmail.com' }],
  ]);

  it('marks only ok rows, with when and from which account (null → the default account)', async () => {
    const r = applyHistory(await rows(), history, 'default@gmail.com');
    expect(r[0]).toMatchObject({ status: 'already_contacted', contacted: { at: at.toISOString(), from: 'me@gmail.com' } });
    expect(r[6]).toMatchObject({ status: 'already_contacted', contacted: { from: 'default@gmail.com' } });
    expect(r[2]!.status).toBe('duplicate_in_file');
    expect(r[5]!.status).toBe('missing_company');
  });

  it('counts every status, zero included', async () => {
    expect(countStatuses(applyHistory(await rows(), history, null))).toEqual({
      ok: 1,
      missing_company: 1,
      missing_email: 1,
      invalid_email: 1,
      duplicate_in_file: 1,
      already_contacted: 2,
    });
  });
});

describe('groupByCompany', () => {
  it('groups names that normalise alike and sorts by name', () => {
    const mk = (companyName: string, rowNo: number) => ({ rowNo, companyName, contactEmail: `${rowNo}@x.co`, contactName: null, role: null, website: null, notes: null, status: 'ok' as const, contacted: null });
    const groups = groupByCompany([mk('Zed', 1), mk('Acme Inc.', 2), mk('ACME', 3)]);
    expect(groups.map((g) => [g.companyName, g.rows.map((r) => r.rowNo)])).toEqual([['Acme Inc.', [2, 3]], ['Zed', [1]]]);
  });
});

describe('helpers', () => {
  it('websiteDomain', () => {
    expect(websiteDomain('https://www.Acme.com/careers?x=1')).toBe('acme.com');
    expect(websiteDomain('globex.io')).toBe('globex.io');
    expect(websiteDomain('not a url')).toBeNull();
    expect(websiteDomain('localhost')).toBeNull();
    expect(websiteDomain(null)).toBeNull();
  });

  it('nameFromEmail', () => {
    expect(nameFromEmail('asha.rao@acme.com')).toBe('Asha Rao');
    expect(nameFromEmail('careers@acme.com')).toBe('Careers');
    expect(nameFromEmail('+@acme.com')).toBe('+@acme.com');
  });
});
