import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import pino from 'pino';
import { parseAppConfig } from '@quarry/shared';
import { getOutreachSession, importContact, upsertCompany } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { DomainRateLimiter, GmailAccounts, runSessionDrafting, startOutreachSession, type DraftingDeps, type OutreachDeps } from '@quarry/core';
import { fakeLlm, fakePages, goodBody } from '@quarry/core/drafting-testing';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import { createRegistry } from '@quarry/plugins';
import { buildApi } from './api.js';

const adminUrl = testDbAdminUrl();
const H = { 'x-quarry': '1' };
const IMPORT_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-10-29T09:00:00Z'); // Thursday afternoon in Asia/Kolkata: inside the sending window
const research = { whatTheyDo: 'Acme sells a ledger API.', knownProblemsOrFeatures: ['Webhook retries are hard to debug'], sources: [] };

describe.skipIf(!adminUrl)('outreach drafting API (postgres)', () => {
  let t: TestDb;
  let app: FastifyInstance;
  let gmail: ReturnType<typeof fakeGmail>;
  let sessionId: string;
  let pdf: string;
  let draftingDeps: DraftingDeps;
  const queued: string[] = [];
  const post = (url: string, payload: object = {}) => app.inject({ method: 'POST', url, headers: H, payload });
  const sessionDrafts = async (status = 'pending') =>
    ((await app.inject({ url: `/api/review?kind=outreach&status=${status}&session=${sessionId}` })).json() as { items: Array<{ id: string; status: string; draft: { purpose: string; gate: { passed: boolean } | null; body: string }; contactEmail: string }> }).items;

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    const config = parseAppConfig({});
    gmail = fakeGmail('one@gmail.com');
    const gmailAccounts = new GmailAccounts([{ alias: 'user1', slot: 1, address: 'one@gmail.com', connected: true, error: null, handle: gmail }], { defaultAccount: 'user1' });
    const { llm: model } = fakeLlm((req) => {
      if (req.system.startsWith('You research')) return research;
      const [, first = 'Asha', company = 'Acme'] = /^# Recipient\n(\S+) .*? at (.+)$/m.exec(req.prompt) ?? [];
      const mail = { subject: `Backend work at ${company}`, body: goodBody(company, first) };
      if (req.system.startsWith('You edit')) return { ...mail, body: `${mail.body}\n\n(${/# What to change\n(.*)/.exec(req.prompt)?.[1]})` };
      return req.system.includes('researched variant') ? { ...mail, research: { whatTheyDo: research.whatTheyDo, connectingProject: 'Ledgerly', theirProblem: research.knownProblemsOrFeatures[0] } } : mail;
    });
    const deps: OutreachDeps = {
      db: t.db,
      registry: createRegistry(config),
      log: pino({ level: 'silent' }),
      limiter: new DomainRateLimiter(),
      dryRun: false,
      policy: { ...config.outreach, pacing: { ...config.outreach.pacing, enabled: true } },
      gmail,
      gmailAccounts,
      llm: model,
      now: () => NOW,
    };
    app = await buildApi({ db: t.db, config, policy: deps.policy, outreachDeps: async () => deps, enqueueDrafting: async (id) => queued.push(id), outreachImportsDir: mkdtempSync(join(tmpdir(), 'od-api-')) });

    pdf = join(mkdtempSync(join(tmpdir(), 'od-resume-')), 'Ada_Lovelace_Acme.pdf');
    writeFileSync(pdf, '%PDF-1.4 fake');
    const acme = (await upsertCompany(t.db, { name: 'Acme', domain: 'acme.com' })).id;
    for (const [name, email] of [['Asha Rao', 'asha@acme.com'], ['Raj Mehta', 'raj@acme.com']] as const) {
      await importContact(t.db, { companyId: acme, name, email, role: null, notes: null, importId: IMPORT_ID });
    }
    const { session } = await startOutreachSession({ db: t.db, gmail, gmailAccounts }, { importId: IMPORT_ID, companyIds: [acme], sendingAccount: 'user1' });
    sessionId = session!.id;
    // The worker's job runs in-process with fakes: no network, no model, no LaTeX.
    draftingDeps = {
      db: t.db,
      log: deps.log,
      llm: model,
      pages: fakePages({}),
      resume: async () => ({ pdfPath: pdf, candidateName: 'Ada Lovelace', facts: '## Ledgerly\nledgerly.f1: Built a ledger.' }),
    };
  });
  afterAll(async () => {
    await app?.close();
    await t?.drop();
  });

  it('POST /draft starts drafting once (409 after), queues the job and answers with each company\'s progress', async () => {
    const res = await post(`/api/outreach-sessions/${sessionId}/draft`);
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ id: sessionId, status: 'drafting', companies: [{ name: 'Acme', status: 'pending', researched: false, resumeVariantId: null, drafts: 0, error: null }] });
    expect(queued).toEqual([sessionId]);
    expect((await post(`/api/outreach-sessions/${sessionId}/draft`)).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/api/outreach-sessions/${sessionId}/draft` })).statusCode).toBe(403);
  });

  it('GET shows progress as the worker advances; the review list filters to the session', async () => {
    await runSessionDrafting(draftingDeps, (await getOutreachSession(t.db, sessionId))!);
    const got = (await app.inject({ url: `/api/outreach-sessions/${sessionId}` })).json();
    expect(got).toMatchObject({ status: 'ready', companies: [{ name: 'Acme', status: 'done', researched: true, resumeVariantId: expect.any(String), drafts: 4, error: null }] });
    const items = await sessionDrafts();
    expect(items).toHaveLength(4);
    expect(items.every((i) => i.draft.gate?.passed)).toBe(true);
    expect((await app.inject({ url: `/api/resume-variants/${got.companies[0].resumeVariantId}/pdf` })).headers['content-type']).toBe('application/pdf');
    expect((await app.inject({ url: `/api/review?kind=outreach&session=${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}` })).json()).toEqual({ items: [] });
  });

  it('PATCH re-checks the gate; a reject note comes back as a rewritten pending draft, an empty reason is a plain reject', async () => {
    const [a, b] = await sessionDrafts();
    const edited = await app.inject({ method: 'PATCH', url: `/api/review/${a!.id}`, headers: H, payload: { body: 'Hi, too short. Thank you. Could we talk?' } });
    expect(edited.json().draft.gate).toMatchObject({ passed: false });

    const rejected = await post(`/api/review/${b!.id}/reject`, { reason: 'lead with the ledger' });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json()).toMatchObject({ id: b!.id, status: 'rejected', decisionNote: 'lead with the ledger', replacement: { status: 'pending', outreachSessionId: sessionId } });
    expect(rejected.json().replacement.draft.body).toContain('lead with the ledger');

    const [, , c] = await sessionDrafts();
    const plain = await post(`/api/review/${c!.id}/reject`, {});
    expect(plain.json()).toMatchObject({ id: c!.id, status: 'rejected', decisionNote: null });
    expect(plain.json().replacement).toBeUndefined();
    expect(await sessionDrafts()).toHaveLength(3); // 4 - 1 rewritten - 1 plain rejected + 1 replacement
  });

  it('POST /rewrite applies an instruction to the named drafts and never approves', async () => {
    const ids = (await sessionDrafts()).slice(0, 2).map((i) => i.id);
    const res = await post(`/api/outreach-sessions/${sessionId}/rewrite`, { itemIds: ids, instruction: 'ask for a call' });
    expect(res.json()).toEqual({ results: ids.map((id) => ({ id, ok: true })) });
    expect((await sessionDrafts()).filter((i) => ids.includes(i.id)).every((i) => i.draft.body.includes('ask for a call') && i.status === 'pending')).toBe(true);
    expect((await post(`/api/outreach-sessions/${sessionId}/rewrite`, { itemIds: [], instruction: 'x' })).statusCode).toBe(400);
    expect((await post(`/api/outreach-sessions/${sessionId}/rewrite`, { itemIds: ids, instruction: '' })).statusCode).toBe(400);
  });

  it('approve schedules that one mail in a paced slot (never sends now) and cancels the person\'s other draft', async () => {
    const [first] = await sessionDrafts();
    const res = await post(`/api/review/${first!.id}/approve`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: first!.id, status: 'executed', cancelled: expect.any(Array), scheduledFor: expect.stringMatching(/^2026-10-29T/) });
    expect(gmail.sent()).toHaveLength(0);
    expect(gmail.drafts.size).toBe(1);
    const cancelled = (await app.inject({ url: `/api/review?kind=outreach&status=cancelled&session=${sessionId}` })).json().items;
    expect(cancelled.map((i: { id: string }) => i.id)).toEqual(res.json().cancelled);
    expect(cancelled[0].contactEmail).toBe(first!.contactEmail);
    const sent = (await app.inject({ url: '/api/sent-emails?status=scheduled' })).json();
    expect(JSON.stringify(sent)).toContain(first!.contactEmail);
  });
});
