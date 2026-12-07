import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { parseAppConfig } from '@quarry/shared';
import { findCompanyByName, recordSentEmail } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { DomainRateLimiter, GmailAccounts, type OutreachDeps } from '@quarry/core';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import { createRegistry } from '@quarry/plugins';
import pino from 'pino';
import { buildApi } from './api.js';

const adminUrl = testDbAdminUrl();
const H = { 'x-quarry': '1' };
const JSON_H = { ...H, 'content-type': 'application/json' };
const FIXTURE = join(__dirname, '../../../packages/core/src/fixtures/outreach/startups.csv');
const MAPPING = { companyName: 'c3', contactEmail: 'c0', contactName: 'c4', role: 'c5', website: 'c1', notes: ['c2'] };

function multipart(filename: string, content: Buffer | string): { payload: Buffer; headers: Record<string, string> } {
  const boundary = '----oi' + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { ...H, 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describe.skipIf(!adminUrl)('outreach import + sessions API (postgres)', () => {
  let t: TestDb;
  let app: FastifyInstance;
  let importId: string;
  const companies = new Map<string, string>();

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    const config = parseAppConfig({});
    const gmailAccounts = new GmailAccounts(
      [
        { alias: 'user1', slot: 1, address: 'one@gmail.com', connected: true, error: null, handle: fakeGmail('one@gmail.com') },
        { alias: 'user2', slot: 2, address: 'two@gmail.com', connected: true, error: null, handle: fakeGmail('two@gmail.com') },
      ],
      { defaultAccount: 'user1' },
    );
    const deps: OutreachDeps = {
      db: t.db,
      registry: createRegistry(config),
      log: pino({ level: 'silent' }),
      limiter: new DomainRateLimiter(),
      dryRun: true,
      policy: config.outreach,
      gmail: gmailAccounts.default()!,
      gmailAccounts,
    };
    app = await buildApi({ db: t.db, config, policy: config.outreach, outreachDeps: async () => deps, outreachImportsDir: mkdtempSync(join(tmpdir(), 'oi-api-')) });
    await recordSentEmail(t.db, { source: 'compose', status: 'sent', fromAddress: 'two@gmail.com', toAddress: 'old@wayne.com', subject: 's', body: 'b', sentAt: new Date('2026-11-01T05:00:00Z') });
  });
  afterAll(async () => {
    await app?.close();
    await t?.drop();
  });

  it('upload returns the sheet\'s columns, samples, preview and a suggested mapping', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/outreach-import/upload', ...multipart('startups.csv', readFileSync(FIXTURE)) });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { importId: string; sheets: Array<Record<string, unknown> & { columns: Array<{ key: string; header: string; sample: string[] }>; preview: unknown[] }> };
    importId = body.importId;
    const [sheet] = body.sheets;
    expect(sheet).toMatchObject({ name: 'startups.csv', headerRow: 3, rowCount: 7, suggestedMapping: MAPPING });
    expect(sheet!.columns[0]).toEqual({ key: 'c0', header: 'Email', sample: ['asha@acme.com', 'priya@globex.io', 'not-an-email'] });
    expect(sheet!.preview).toHaveLength(7);
  });

  it('refuses unsupported uploads, a request without the x-quarry header and bad ids', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/outreach-import/upload', ...multipart('old.xls', 'x') })).statusCode).toBe(415);
    expect((await app.inject({ method: 'POST', url: '/api/outreach-import/upload', ...multipart('x.xlsx', 'not a zip') })).statusCode).toBe(422);
    expect((await app.inject({ method: 'PUT', url: `/api/outreach-import/${importId}/mapping`, payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/outreach-import/not-a-uuid/rows' })).statusCode).toBe(400);
  });

  it('needs a mapping before rows; validates it against the sheet', async () => {
    expect((await app.inject({ method: 'GET', url: `/api/outreach-import/${importId}/rows` })).statusCode).toBe(409);
    const put = (payload: unknown) => app.inject({ method: 'PUT', url: `/api/outreach-import/${importId}/mapping`, headers: JSON_H, payload: payload as object });
    expect((await put({ sheet: 'startups.csv', mapping: { companyName: 'c3' } })).statusCode).toBe(400);
    expect((await put({ sheet: 'startups.csv', mapping: { companyName: 'c3', contactEmail: 'c42' } })).statusCode).toBe(400);
    expect((await put({ sheet: 'other', mapping: MAPPING })).statusCode).toBe(400);
    const ok = await put({ sheet: 'startups.csv', mapping: MAPPING });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ sheet: 'startups.csv', mapping: MAPPING });
  });

  it('rows are grouped by company with a count per status', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/outreach-import/${importId}/rows` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { counts: Record<string, number>; companies: Array<{ companyName: string; rows: Array<{ rowNo: number; status: string; contacted: unknown }> }> };
    expect(body.counts).toEqual({ ok: 2, missing_company: 1, missing_email: 1, invalid_email: 1, duplicate_in_file: 1, already_contacted: 1 });
    // Rows with no company name form a nameless group, first.
    expect(body.companies.map((c) => [c.companyName, c.rows.map((r) => r.rowNo)])).toEqual([
      ['', [9]],
      ['Acme', [4, 5, 6]],
      ['Globex', [7]],
      ['Initech', [8]],
      ['Wayne Enterprises', [10]],
    ]);
    expect(body.companies[4]!.rows[0]).toMatchObject({ status: 'already_contacted', contacted: { at: '2026-11-01T05:00:00.000Z', from: 'two@gmail.com' } });
  });

  it('commit skips already-contacted rows unless asked, and reports counts', async () => {
    const commit = (payload: object) => app.inject({ method: 'POST', url: `/api/outreach-import/${importId}/commit`, headers: JSON_H, payload });
    expect((await commit({ rowNos: ['x'] })).statusCode).toBe(400);
    const first = await commit({});
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ companiesCreated: 2, contactsCreated: 2, contactsUpdated: 0 });
    expect(first.json().companies).toHaveLength(2);
    const second = await commit({ rowNos: [10], includeAlreadyContacted: true });
    expect(second.json()).toMatchObject({ companiesCreated: 1, contactsCreated: 1, skipped: [] });
    for (const name of ['Acme', 'Globex', 'Wayne Enterprises']) {
      companies.set(name, (await findCompanyByName(t.db, name))!.id);
    }
  });

  it('a session takes one connected account; a contact first mailed from another is a 409 with the list', async () => {
    const post = (payload: object) => app.inject({ method: 'POST', url: '/api/outreach-sessions', headers: JSON_H, payload });
    const ids = [companies.get('Globex')!, companies.get('Wayne Enterprises')!];
    const conflict = await post({ importId, companyIds: ids, sendingAccount: 'user1' });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({ error: 'account_conflict', conflicts: [{ email: 'old@wayne.com', firstEmailedFrom: 'two@gmail.com', companyName: 'Wayne Enterprises' }] });

    expect((await post({ importId, companyIds: ids, sendingAccount: 'user9' })).statusCode).toBe(400);
    expect((await post({ importId, companyIds: [], sendingAccount: 'user1' })).statusCode).toBe(400);
    expect((await post({ importId, companyIds: ids, sendingAccount: 'user1', extra: 1 })).statusCode).toBe(400);

    const ok = await post({ importId, companyIds: ids, sendingAccount: 'two@gmail.com' });
    expect(ok.statusCode).toBe(201);
    const session = ok.json() as { id: string };
    expect(session).toMatchObject({ importId, sendingAccount: 'two@gmail.com', status: 'draft', companyIds: ids });
    const got = await app.inject({ method: 'GET', url: `/api/outreach-sessions/${session.id}` });
    expect(got.json()).toEqual({ ...session, companies: [] });
  });
});
