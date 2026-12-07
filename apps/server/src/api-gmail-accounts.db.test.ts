import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { parseAppConfig } from '@quarry/shared';
import { recordSentEmail } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { DomainRateLimiter, GmailAccounts, type OutreachDeps } from '@quarry/core';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import { createRegistry } from '@quarry/plugins';
import pino from 'pino';
import { buildApi } from './api.js';

const adminUrl = testDbAdminUrl();
const H = { 'x-quarry': '1', 'content-type': 'application/json' };

// Several Gmail accounts through the HTTP API (fake mailboxes; nothing leaves the process).
describe.skipIf(!adminUrl)('Gmail accounts API (postgres)', () => {
  let t: TestDb;
  let app: FastifyInstance;

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    const config = parseAppConfig({});
    const one = fakeGmail('one@gmail.com');
    const two = fakeGmail('two@gmail.com');
    const gmailAccounts = new GmailAccounts(
      [
        { alias: 'user1', slot: 1, address: 'one@gmail.com', connected: true, error: null, handle: one },
        { alias: 'user2', slot: 2, address: 'two@gmail.com', connected: true, error: null, handle: two },
        { alias: 'user3', slot: 3, address: null, connected: false, error: 'invalid_grant', handle: null },
      ],
      { defaultAccount: 'user2' },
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
    app = await buildApi({ db: t.db, config, policy: config.outreach, outreachDeps: async () => deps });
    for (const [from, to] of [['two@gmail.com', 'a@acme.com'], [null, 'b@acme.com'], ['ONE@gmail.com', 'c@acme.com']] as const) {
      await recordSentEmail(t.db, { source: 'compose', status: 'sent', fromAddress: from, toAddress: to, subject: 's', body: 'b', sentAt: new Date() });
    }
  });
  afterAll(async () => {
    await app?.close();
    await t?.drop();
  });

  it('GET /api/gmail/accounts and the compose context list every account; legacy rows count for the default', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/gmail/accounts' });
    expect(res.statusCode).toBe(200);
    const { accounts } = res.json() as { accounts: Array<Record<string, unknown>> };
    expect(accounts).toEqual([
      { alias: 'user1', slot: 1, address: 'one@gmail.com', connected: true, error: null, isDefault: false, sentToday: 1, scheduledToday: 0 },
      { alias: 'user2', slot: 2, address: 'two@gmail.com', connected: true, error: null, isDefault: true, sentToday: 2, scheduledToday: 0 },
      { alias: 'user3', slot: 3, address: null, connected: false, error: 'invalid_grant', isDefault: false, sentToday: 0, scheduledToday: 0 },
    ]);
    expect(JSON.stringify(accounts)).not.toMatch(/token/i);
    const ctx = (await app.inject({ method: 'GET', url: '/api/compose/context' })).json() as { gmail: { connected: boolean; address: string; accounts: unknown[] } };
    expect(ctx.gmail).toMatchObject({ connected: true, address: 'two@gmail.com' });
    expect(ctx.gmail.accounts).toEqual(accounts);
  });

  it('schedule-preview and send take `from`; an unknown or disconnected account is a 400', async () => {
    const ok = await app.inject({ method: 'POST', url: '/api/compose/schedule-preview', headers: H, payload: { recipients: [{ to: 'x@y.co' }], from: 'user1' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ from: 'one@gmail.com' });
    expect((await app.inject({ method: 'POST', url: '/api/compose/schedule-preview', headers: H, payload: { recipients: [{ to: 'x@y.co' }] } })).json()).toMatchObject({ from: 'two@gmail.com' });
    const bad = await app.inject({ method: 'POST', url: '/api/compose/schedule-preview', headers: H, payload: { recipients: [{ to: 'x@y.co' }], from: 'user3' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/not connected/);
    const send = await app.inject({
      method: 'POST',
      url: '/api/compose/send',
      headers: H,
      payload: { form: { purpose: 'thanks' }, recipients: [{ to: 'a@b.co', subject: 's', body: 'Hi, thanks a lot for the chat.' }], from: 'nobody@gmail.com', pace: false },
    });
    expect(send.statusCode).toBe(400);
    expect(send.json().message).toMatch(/unknown Gmail account "nobody@gmail.com"/);
  });

  it('the sent-mail log carries fromAddress and filters by it', async () => {
    const all = (await app.inject({ method: 'GET', url: '/api/sent-emails' })).json() as { items: Array<{ fromAddress: string | null }> };
    expect(all.items.map((i) => i.fromAddress).sort()).toEqual(['ONE@gmail.com', 'two@gmail.com', null].sort());
    const one = (await app.inject({ method: 'GET', url: '/api/sent-emails?from=one%40GMAIL.com' })).json() as { items: Array<{ toAddress: string; id: string }> };
    expect(one.items.map((i) => i.toAddress)).toEqual(['c@acme.com']);
    const detail = (await app.inject({ method: 'GET', url: `/api/sent-emails/${one.items[0]!.id}` })).json() as { fromAddress: string };
    expect(detail.fromAddress).toBe('ONE@gmail.com');
  });
});
