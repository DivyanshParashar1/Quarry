import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pino from 'pino';
import { getOutreachSession, importContact, upsertCompany } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { GmailAccounts, startOutreachSession } from '@quarry/core';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import { loadEnv, parseAppConfig } from '@quarry/shared';
import type { CmdCtx } from './outreach-cmds.js';
import { outreachSessionCommand } from './outreach-session-cmd.js';

const adminUrl = testDbAdminUrl();
const IMPORT_ID = '55555555-5555-4555-8555-555555555555';

describe.skipIf(!adminUrl)('quarry outreach-session (postgres)', () => {
  let t: TestDb;
  let lines: string[];
  let ctx: CmdCtx;
  let sessionId: string;
  const queued: string[] = [];
  const run = (sub: string | undefined, id: string | undefined) => outreachSessionCommand(sub, id, ctx, async (s) => queued.push(s));

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    lines = [];
    ctx = { env: loadEnv({ DATABASE_URL: adminUrl! }), config: parseAppConfig({}), db: t.db, log: pino({ level: 'silent' }), out: (s) => lines.push(s) };
    const acme = (await upsertCompany(t.db, { name: 'Acme', domain: 'acme.com' })).id;
    await importContact(t.db, { companyId: acme, name: 'Asha Rao', email: 'asha@acme.com', role: null, notes: null, importId: IMPORT_ID });
    const gmail = fakeGmail('one@gmail.com');
    const accounts = new GmailAccounts([{ alias: 'user1', slot: 1, address: 'one@gmail.com', connected: true, error: null, handle: gmail }], { defaultAccount: 'user1' });
    sessionId = (await startOutreachSession({ db: t.db, gmail, gmailAccounts: accounts }, { importId: IMPORT_ID, companyIds: [acme], sendingAccount: 'user1' })).session!.id;
  });
  afterAll(async () => t?.drop());

  it('draft starts the session, only queues the job and says how to watch it', async () => {
    expect(await run('draft', sessionId)).toBe(0);
    expect(queued).toEqual([sessionId]);
    expect((await getOutreachSession(t.db, sessionId))!.status).toBe('drafting');
    expect(lines.join('\n')).toMatch(/queued drafting.*nothing is sent or scheduled until you approve/s);
    expect(lines.join('\n')).toContain(`quarry outreach-session show ${sessionId}`);
  });

  it('draft twice is refused without queueing again', async () => {
    await expect(run('draft', sessionId)).rejects.toThrow(/already drafting/);
    expect(queued).toHaveLength(1);
  });

  it('show lists each company with its progress', async () => {
    lines.length = 0;
    expect(await run('show', sessionId)).toBe(0);
    expect(lines[0]).toMatch(/^session .* · drafting · sending from one@gmail.com · 1 companies \(0 done, 0 failed\)$/);
    expect(lines[1]).toMatch(/Acme\s+pending\s+· research no · resume no · 0 drafts$/);
  });

  it('explains usage mistakes', async () => {
    await expect(run(undefined, undefined)).rejects.toThrow(/usage: quarry outreach-session/);
    await expect(run('show', undefined)).rejects.toThrow(/usage/);
    await expect(run('show', '00000000-0000-4000-8000-000000000000')).rejects.toThrow(/no outreach session/);
  });
});
