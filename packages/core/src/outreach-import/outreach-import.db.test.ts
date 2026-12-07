import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findCompanyByName, getOutreachSession, listContacts, listSessionCompanies, recordSentEmail, upsertCompany, upsertContact, type DB } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import { GmailAccounts } from '../gmail-accounts.js';
import { commitImportRows, resolveRows } from './service.js';
import { startDrafting, startOutreachSession } from './session.js';
import { startupsSheet } from './test-sheets.js';

const adminUrl = testDbAdminUrl();
const IMPORT_ID = '11111111-1111-4111-8111-111111111111';
const MAPPING = { companyName: 'c3', contactEmail: 'c0', contactName: 'c4', role: 'c5', website: 'c1', notes: ['c2'] };

describe.skipIf(!adminUrl)('outreach import (postgres)', () => {
  let t: TestDb;
  let db: DB;
  let acme: string;
  const accounts = new GmailAccounts(
    [
      { alias: 'user1', slot: 1, address: 'one@gmail.com', connected: true, error: null, handle: fakeGmail('one@gmail.com') },
      { alias: 'user2', slot: 2, address: 'two@gmail.com', connected: true, error: null, handle: fakeGmail('two@gmail.com') },
      { alias: 'user3', slot: 3, address: null, connected: false, error: 'invalid_grant', handle: null },
    ],
    { defaultAccount: 'user1' },
  );

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    db = t.db;
    // Entered by the user earlier: the import may complete these, never replace them.
    acme = (await upsertCompany(db, { name: 'Acme Inc', domain: 'acme.example', tags: ['mine'] })).id;
    await upsertContact(db, { companyId: acme, name: 'Asha Rao', email: 'asha@acme.com', role: 'Founder', notes: 'met at a conference' });
    await recordSentEmail(db, { source: 'compose', status: 'sent', fromAddress: 'two@gmail.com', toAddress: 'Old@Wayne.com', subject: 's', body: 'b', sentAt: new Date('2026-11-01T05:00:00Z') });
    await recordSentEmail(db, { source: 'compose', status: 'dry_run', fromAddress: 'one@gmail.com', toAddress: 'priya@globex.io', subject: 's', body: 'b' });
  });
  afterAll(async () => t?.drop());

  const rows = async () => resolveRows(db, (await startupsSheet()).grid, MAPPING, 'one@gmail.com');

  it('marks addresses mailed before (sent, not dry-run) with when and from which account', async () => {
    const r = await rows();
    expect(r.map((x) => [x.rowNo, x.status])).toEqual([
      [4, 'ok'],
      [5, 'missing_email'],
      [6, 'duplicate_in_file'],
      [7, 'ok'],
      [8, 'invalid_email'],
      [9, 'missing_company'],
      [10, 'already_contacted'],
    ]);
    expect(r[6]!.contacted).toEqual({ at: '2026-11-01T05:00:00.000Z', from: 'two@gmail.com' });
  });

  it('commits ok rows: matches Acme by name, creates Globex, completes without overwriting, tags the import, skips already contacted', async () => {
    const res = await commitImportRows(db, IMPORT_ID, await rows());
    expect(res).toMatchObject({ companiesCreated: 1, companiesMatched: 1, contactsCreated: 1, contactsUpdated: 1 });
    expect(res.skipped).toEqual([
      { rowNo: 5, reason: 'no email address' },
      { rowNo: 6, reason: 'same address as an earlier row' },
      { rowNo: 8, reason: 'invalid email address' },
      { rowNo: 9, reason: 'no company name' },
      { rowNo: 10, reason: 'already contacted' },
    ]);

    const asha = (await listContacts(db, { companyId: acme }))[0]!;
    expect(asha).toMatchObject({ name: 'Asha Rao', role: 'Founder', notes: 'met at a conference', importId: IMPORT_ID });
    const company = (await findCompanyByName(db, 'Acme Inc'))!;
    expect(company).toMatchObject({ domain: 'acme.example', tags: ['mine', `import:${IMPORT_ID}`] });

    const globex = (await findCompanyByName(db, 'Globex'))!;
    expect(globex).toMatchObject({ domain: 'globex.io', tags: [`import:${IMPORT_ID}`], discoveredVia: 'outreach_import' });
    expect(res.companies).toEqual(
      expect.arrayContaining([
        { name: expect.any(String), id: acme },
        { name: 'Globex', id: globex.id },
      ]),
    );
    expect(res.companies).toHaveLength(2);
    expect((await listContacts(db, { companyId: globex.id }))[0]).toMatchObject({
      name: 'Priya',
      email: 'priya@globex.io',
      notes: 'Remarks: Hiring, backend',
      source: 'outreach_import',
      importId: IMPORT_ID,
    });
  });

  it('is idempotent: importing again creates nothing and never doubles tags', async () => {
    const res = await commitImportRows(db, IMPORT_ID, await rows());
    expect(res).toMatchObject({ companiesCreated: 0, companiesMatched: 2, contactsCreated: 0, contactsUpdated: 2 });
    expect((await findCompanyByName(db, 'Globex'))!.tags).toEqual([`import:${IMPORT_ID}`]);
  });

  it('imports an already-contacted row only when asked, limited to the chosen rows', async () => {
    const res = await commitImportRows(db, IMPORT_ID, await rows(), { rowNos: [10, 7, 99], includeAlreadyContacted: true });
    expect(res).toMatchObject({ companiesCreated: 1, contactsCreated: 1, contactsUpdated: 1 });
    expect(res.skipped).toEqual([{ rowNo: 99, reason: 'no such row' }]);
    const wayne = (await findCompanyByName(db, 'Wayne Enterprises'))!;
    expect((await listContacts(db, { companyId: wayne.id }))[0]).toMatchObject({ name: 'Old Friend', email: 'old@wayne.com', role: 'Founder' });
  });

  it('does not overwrite a same-named contact that has another address', async () => {
    const globex = (await findCompanyByName(db, 'Globex'))!;
    await upsertContact(db, { companyId: globex.id, name: 'Zoe Park', email: 'zoe@globex.io' });
    const clash = (await rows())[3]!;
    const res = await commitImportRows(db, IMPORT_ID, [{ ...clash, contactName: 'Zoe Park', contactEmail: 'zoe.p@globex.io' }]);
    expect(res.skipped).toEqual([{ rowNo: 7, reason: 'another contact named "Zoe Park" with a different address is already at Globex' }]);
    expect((await listContacts(db, { companyId: globex.id })).find((c) => c.name === 'Zoe Park')!.email).toBe('zoe@globex.io');
  });

  describe('sessions', () => {
    const deps = () => ({ db, gmail: accounts.default()!, gmailAccounts: accounts });
    const companyIdOf = async (name: string) => (await findCompanyByName(db, name))!.id;

    it('refuses a contact first emailed from another account, listing them', async () => {
      const wayne = await companyIdOf('Wayne Enterprises');
      const res = await startOutreachSession(deps(), { importId: IMPORT_ID, companyIds: [wayne, await companyIdOf('Globex')], sendingAccount: 'user1' });
      expect(res.session).toBeNull();
      expect(res.conflicts).toEqual([
        { contactId: expect.any(String), contactName: 'Old Friend', email: 'old@wayne.com', companyId: wayne, companyName: 'Wayne Enterprises', firstEmailedFrom: 'two@gmail.com', firstEmailedAt: '2026-11-01T05:00:00.000Z' },
      ]);
    });

    it('creates a draft session from the one chosen account, stored as its address', async () => {
      const ids = [await companyIdOf('Wayne Enterprises'), await companyIdOf('Globex'), await companyIdOf('Globex')];
      const { session, conflicts } = await startOutreachSession(deps(), { importId: IMPORT_ID, companyIds: ids, sendingAccount: 'two@gmail.com' });
      expect(conflicts).toEqual([]);
      expect(session).toMatchObject({ importId: IMPORT_ID, sendingAccount: 'two@gmail.com', status: 'draft', companyIds: ids.slice(0, 2) });
      expect(await getOutreachSession(db, session!.id)).toEqual(session);
    });

    it('rejects unknown or disconnected accounts and companies the import did not touch', async () => {
      const globex = await companyIdOf('Globex');
      await expect(startOutreachSession(deps(), { importId: IMPORT_ID, companyIds: [globex], sendingAccount: 'user3' })).rejects.toThrow(/not connected/);
      await expect(startOutreachSession(deps(), { importId: IMPORT_ID, companyIds: [globex], sendingAccount: 'nobody@gmail.com' })).rejects.toThrow(/unknown Gmail account/);
      await expect(startOutreachSession(deps(), { importId: IMPORT_ID, companyIds: [globex, '00000000-0000-4000-8000-000000000000'], sendingAccount: 'user1' })).rejects.toThrow(/no contact from this import/);
      await expect(startOutreachSession(deps(), { importId: '22222222-2222-4222-8222-222222222222', companyIds: [globex], sendingAccount: 'user1' })).rejects.toThrow(/no contact from this import/);
    });

    it('startDrafting moves draft to drafting once and gives each company a progress row', async () => {
      const { session } = await startOutreachSession(deps(), { importId: IMPORT_ID, companyIds: [await companyIdOf('Globex')], sendingAccount: 'user1' });
      expect((await startDrafting(db, session!.id)).status).toBe('drafting');
      expect((await listSessionCompanies(db, session!.id)).map((c) => [c.companyName, c.status])).toEqual([['Globex', 'pending']]);
      await expect(startDrafting(db, session!.id)).rejects.toMatchObject({ statusCode: 409 });
      await expect(startDrafting(db, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
