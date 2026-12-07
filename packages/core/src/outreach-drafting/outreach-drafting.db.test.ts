import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import actor from '@quarry/actor-gmail-outreach';
import { emailDraftSchema } from '@quarry/plugin-sdk';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import { parseAppConfig } from '@quarry/shared';
import {
  getOutreachSession,
  getResumeVariant,
  getReviewItem,
  importContact,
  listReviewItems,
  listSentEmails,
  recordSentEmail,
  sql,
  transitionOutreachSession,
  updateSessionCompany,
  upsertCompany,
  type DB,
  type OutreachSessionRow,
  type ReviewItemRow,
} from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import type { ProviderRequest } from '@quarry/llm';
import { GmailAccounts } from '../gmail-accounts.js';
import { approveReviewItem, OutreachError, type OutreachDeps } from '../outreach.js';
import { startDrafting, startOutreachSession } from '../outreach-import/session.js';
import { PluginRegistry } from '../plugins.js';
import { DomainRateLimiter } from '../rate-limiter.js';
import { silentLogger } from '../test-utils.js';
import { approveSessionDraft } from './approve.js';
import { checkDraft } from './gate.js';
import { sessionProgress } from './progress.js';
import type { CompanyResume } from './resume.js';
import { editReviewDraft, rejectWithRewrite, rewriteSessionDrafts } from './rewrite.js';
import { runSessionDrafting, type DraftingDeps } from './run.js';
import { DRAFTING_QUEUE, resumeDrafting } from './worker.js';
import { fakeLlm, fakePages, goodBody } from './testing.js';

const adminUrl = testDbAdminUrl();
const IMPORT_ID = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-10-29T09:00:00Z'); // Thursday 14:30 in Asia/Kolkata: inside the sending window
const research = { whatTheyDo: 'Acme sells a ledger API.', knownProblemsOrFeatures: ['Webhook retries are hard to debug'], sources: ['https://acme.com/blog'] };

describe.skipIf(!adminUrl)('outreach drafting (postgres)', () => {
  let t: TestDb;
  let db: DB;
  let gmail: ReturnType<typeof fakeGmail>;
  let ids: { acme: string; globex: string; asha: string; raj: string; priya: string };
  let session: OutreachSessionRow;
  let pdf: string;
  let shortBodyFor: Set<string>;
  let resumeFails: Set<string>;
  let llmCalls: ProviderRequest[];
  let draftingDeps: DraftingDeps;
  const config = parseAppConfig({});
  const accounts = () =>
    new GmailAccounts(
      [
        { alias: 'user1', slot: 1, address: 'one@gmail.com', connected: true, error: null, handle: gmail },
        { alias: 'user2', slot: 2, address: 'two@gmail.com', connected: true, error: null, handle: fakeGmail('two@gmail.com') },
      ],
      { defaultAccount: 'user1' },
    );

  /** What the model says for each prompt: the research, simple and researched mails, rewrites. */
  const answer = (req: ProviderRequest): unknown => {
    if (req.system.startsWith('You research')) return research;
    const [, first = 'Asha', company = 'Acme'] = /^# Recipient\n(\S+) .*? at (.+)$/m.exec(req.prompt) ?? [];
    const subject = `Backend work at ${company}`;
    if (req.system.startsWith('You edit')) return { subject, body: `${goodBody(company, first)}\n\n(edit: ${/# What to change\n(.*)/.exec(req.prompt)?.[1]?.slice(0, 40)})`.slice(0, 4000) };
    const body = shortBodyFor.has(company) && !req.system.startsWith('You edit') ? `Hi ${first}, thank you for reading. Could we talk?` : goodBody(company, first);
    return req.system.includes('researched variant')
      ? { subject, body, research: { whatTheyDo: research.whatTheyDo, connectingProject: 'Ledgerly', theirProblem: research.knownProblemsOrFeatures[0] } }
      : { subject, body };
  };

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    db = t.db;
    pdf = join(mkdtempSync(join(tmpdir(), 'drafting-')), 'Ada_Lovelace_Acme.pdf');
    writeFileSync(pdf, '%PDF-1.4 fake');
  });
  afterAll(async () => t?.drop());

  beforeEach(async () => {
    await t.db.execute(sql`truncate sent_emails, actions, outreach_threads, review_items, outreach_session_companies, outreach_sessions, resume_variants, contacts, companies cascade`);
    gmail = fakeGmail('one@gmail.com');
    shortBodyFor = new Set();
    resumeFails = new Set(['Globex']);
    const acme = (await upsertCompany(db, { name: 'Acme Inc', domain: 'acme.com' })).id;
    const globex = (await upsertCompany(db, { name: 'Globex', domain: null })).id;
    const contact = async (companyId: string, name: string, email: string, role: string | null) => {
      const r = await importContact(db, { companyId, name, email, role, notes: role ? `Role: ${role}` : null, importId: IMPORT_ID });
      return r.outcome === 'conflict' ? '' : r.contact.id;
    };
    ids = { acme, globex, asha: await contact(acme, 'Asha Rao', 'asha@acme.com', 'Founder'), raj: await contact(acme, 'Raj Mehta', 'raj@acme.com', null), priya: await contact(globex, 'Priya Nair', 'priya@globex.io', null) };
    const started = await startOutreachSession({ db, gmail, gmailAccounts: accounts() }, { importId: IMPORT_ID, companyIds: [acme, globex], sendingAccount: 'user1' });
    session = (await startDrafting(db, started.session!.id))!;
    const llm = fakeLlm((req) => answer(req), { used: true, citations: [] });
    llmCalls = llm.calls;
    draftingDeps = {
      db,
      log: silentLogger,
      llm: llm.llm,
      pages: fakePages({ 'https://acme.com/': '<html><a href="/about">About</a><p>Acme makes ledgers.</p></html>', 'https://acme.com/about': '<p>Founded in 2019.</p>' }),
      resume: async (info): Promise<CompanyResume> => {
        if ([...resumeFails].some((c) => info.startsWith(c))) throw new Error('no approved resume after 3 cycle(s)');
        return { pdfPath: pdf, candidateName: 'Ada Lovelace', facts: '## Ledgerly\nledgerly.f1: Built a FastAPI ledger with 20 tests.' };
      },
    };
  });

  const drafts = (extra: { companyId?: string; contactId?: string } = {}) => listReviewItems(db, { outreachSessionId: session.id, kind: ['outreach'], limit: 100, ...extra });
  const draftOf = (items: ReviewItemRow[], contactId: string, purpose: string) => items.find((i) => i.contactId === contactId && (i.draft as { purpose: string }).purpose === purpose)!;

  describe('drafting job', () => {
    it('researches, builds one resume, and writes a simple and a researched draft per contact; a failed company never stops the next', async () => {
      resumeFails.clear();
      resumeFails.add('Acme');
      const summary = await runSessionDrafting(draftingDeps, session);
      expect(summary).toEqual({ done: 1, failed: 1 });
      expect((await getOutreachSession(db, session.id))!.status).toBe('ready');

      const progress = await sessionProgress(db, session.id);
      expect(progress.companies).toEqual([
        { companyId: ids.acme, name: 'Acme Inc', status: 'failed', researched: true, resumeVariantId: null, drafts: 0, error: expect.stringContaining('no approved resume') },
        { companyId: ids.globex, name: 'Globex', status: 'done', researched: true, resumeVariantId: expect.any(String), drafts: 2, error: null },
      ]);
      // Research kept for Acme even though its resume failed: a retry would not search again.
      expect(llmCalls.filter((c) => c.system.startsWith('You research'))).toHaveLength(2);
    });

    it('stores research and the resume, and every draft carries what the review page expects', async () => {
      resumeFails.clear();
      await runSessionDrafting(draftingDeps, session);
      const progress = await sessionProgress(db, session.id);
      const acme = progress.companies.find((c) => c.companyId === ids.acme)!;
      expect(acme).toMatchObject({ status: 'done', researched: true, drafts: 4 });
      expect(await getResumeVariant(db, acme.resumeVariantId!)).toMatchObject({ jobId: null, status: 'rendered', pdfPath: pdf, label: 'Outreach: Acme Inc', kind: 'generated' });

      const items = await drafts({ companyId: ids.acme });
      expect(items).toHaveLength(4);
      for (const item of items) expect(item).toMatchObject({ kind: 'outreach', status: 'pending', pluginId: 'actor-gmail-outreach', outreachSessionId: session.id, companyId: ids.acme });
      const simple = emailDraftSchema.parse(draftOf(items, ids.asha, 'cold_simple').draft);
      const researched = emailDraftSchema.parse(draftOf(items, ids.asha, 'cold_research').draft);
      expect(simple).toMatchObject({ to: 'asha@acme.com', toName: 'Asha Rao', purpose: 'cold_simple', research: null, gate: { passed: true, problems: [] }, sendAt: null });
      expect(simple.attachments).toEqual([{ filename: 'Ada_Lovelace_Acme.pdf', contentType: 'application/pdf', path: pdf, resumeVariantId: acme.resumeVariantId }]);
      expect(researched).toMatchObject({ purpose: 'cold_research', research: { whatTheyDo: research.whatTheyDo, connectingProject: 'Ledgerly', theirProblem: research.knownProblemsOrFeatures[0] } });
      // The prompts carry only the resume's features and the stored research.
      const written = llmCalls.filter((c) => c.system.startsWith('You write'));
      expect(written).toHaveLength(6);
      expect(written.every((c) => c.prompt.includes('ledgerly.f1: Built a FastAPI ledger') && c.prompt.includes('Webhook retries are hard to debug'))).toBe(true);
      expect(llmCalls.find((c) => c.system.startsWith('You research'))!.prompt).toContain('Founded in 2019.');
    });

    it('is idempotent and resumable: nothing is researched, built or written twice', async () => {
      resumeFails.clear();
      await runSessionDrafting(draftingDeps, session);
      const calls = llmCalls.length;
      await transitionOutreachSession(db, session.id, 'ready', 'drafting');
      await updateSessionCompany(db, session.id, ids.acme, { status: 'pending' });
      await runSessionDrafting(draftingDeps, session);
      expect(llmCalls).toHaveLength(calls);
      expect(await drafts()).toHaveLength(6);
      expect(await db.execute(sql`select count(*)::int as n from resume_variants`)).toMatchObject([{ n: 2 }]);
    });

    it('continues where a crash stopped: only the missing contact is written', async () => {
      resumeFails.clear();
      let failOnce = true;
      const flaky = fakeLlm((req) => {
        if (req.system.startsWith('You write') && /^# Recipient\nRaj/m.test(req.prompt) && failOnce) {
          failOnce = false;
          throw new Error('model unavailable');
        }
        return answer(req);
      });
      await runSessionDrafting({ ...draftingDeps, llm: flaky.llm }, session);
      expect((await sessionProgress(db, session.id)).companies[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('model unavailable'), drafts: 2 });
      await transitionOutreachSession(db, session.id, 'ready', 'drafting');
      await updateSessionCompany(db, session.id, ids.acme, { status: 'pending' });
      await runSessionDrafting({ ...draftingDeps, llm: flaky.llm }, session);
      expect(await drafts({ companyId: ids.acme })).toHaveLength(4);
      expect(flaky.calls.filter((c) => c.system.startsWith('You research') && c.prompt.startsWith('Company: Acme'))).toHaveLength(1);
    });

    it('rewrites a mail that fails the gate once; one that still fails is kept, flagged', async () => {
      resumeFails.clear();
      shortBodyFor.add('Acme Inc');
      await runSessionDrafting(draftingDeps, session);
      const acme = await drafts({ companyId: ids.acme });
      // The rewrite fixes it (the fake editor answers with a full-length mail).
      expect(emailDraftSchema.parse(acme[0]!.draft).gate).toEqual({ passed: true, problems: [] });
      expect(llmCalls.filter((c) => c.system.startsWith('You edit') && c.prompt.includes('too short'))).toHaveLength(4);

      const stuck = fakeLlm((req) => (req.system.startsWith('You write') || req.system.startsWith('You edit') ? { subject: 'Hello', body: 'Hi Asha, thank you. Could we talk?' } : answer(req)));
      await t.db.execute(sql`truncate review_items cascade`);
      await transitionOutreachSession(db, session.id, 'ready', 'drafting');
      await updateSessionCompany(db, session.id, ids.acme, { status: 'pending' });
      await runSessionDrafting({ ...draftingDeps, llm: stuck.llm }, session);
      const flagged = emailDraftSchema.parse((await drafts({ companyId: ids.acme }))[0]!.draft);
      expect(flagged.gate!.passed).toBe(false);
      expect(flagged.gate!.problems.join()).toMatch(/too short/);
    });

    it('queues the sessions that were drafting when the server stopped, one job per session', async () => {
      const sent: unknown[][] = [];
      const boss = { getQueue: async () => ({}), send: async (...args: unknown[]) => sent.push(args) } as unknown as PgBoss;
      expect(await resumeDrafting(boss, db)).toBe(1);
      expect(sent).toEqual([[DRAFTING_QUEUE, { sessionId: session.id }, { singletonKey: session.id }]]);
    });

    it('writes only the simple draft when the research found nothing real to speak to', async () => {
      resumeFails.clear();
      const bare = fakeLlm((req) => (req.system.startsWith('You research') ? { ...research, knownProblemsOrFeatures: [] } : answer(req)));
      await runSessionDrafting({ ...draftingDeps, llm: bare.llm }, session);
      expect((await drafts({ companyId: ids.acme })).map((i) => (i.draft as { purpose: string }).purpose)).toEqual(['cold_simple', 'cold_simple']);
    });
  });

  describe('approval schedules one paced mail', () => {
    let deps: OutreachDeps;
    const live = (over: Partial<OutreachDeps> = {}): OutreachDeps => ({ ...deps, ...over });

    beforeEach(async () => {
      resumeFails.clear();
      await runSessionDrafting(draftingDeps, session);
      const registry = new PluginRegistry();
      registry.register(actor, { senderName: 'Ada', signature: '' });
      const policy = { ...config.outreach, pacing: { ...config.outreach.pacing, enabled: true } };
      // The actor declares the LLM (for drafting); scheduling a mail never calls it.
      const noLlm = fakeLlm(() => {
        throw new Error('no LLM calls when scheduling');
      });
      deps = { db, registry, log: silentLogger, limiter: new DomainRateLimiter(), dryRun: false, gmail, gmailAccounts: accounts(), policy, now: () => NOW, random: () => 0.5, llm: noLlm.llm };
    });

    it('reserves a paced slot, saves a Gmail draft from the session account and cancels the contact\'s other variant; never sends now', async () => {
      const item = draftOf(await drafts(), ids.asha, 'cold_simple');
      const res = await approveSessionDraft(deps, item.id);
      expect(res.item.error).toBeNull();
      expect(res.item).toMatchObject({ status: 'executed', decidedBy: 'human' });
      expect(new Date(res.scheduledFor!).getTime()).toBeGreaterThanOrEqual(NOW.getTime());
      expect(gmail.sent()).toHaveLength(0);
      expect(gmail.drafts.size).toBe(1);
      const [log] = await listSentEmails(db);
      expect(log).toMatchObject({ status: 'scheduled', source: 'outreach', toAddress: 'asha@acme.com', fromAddress: 'one@gmail.com', batchKey: session.id });
      expect(log!.scheduledFor!.toISOString()).toBe(res.scheduledFor);
      expect(log!.attachments).toMatchObject([{ filename: 'Ada_Lovelace_Acme.pdf' }]);

      const other = (await getReviewItem(db, draftOf(await drafts(), ids.asha, 'cold_research').id))!;
      expect(other.status).toBe('cancelled');
      expect(other.decisionNote).toMatch(/another draft for this contact was approved/);
      expect(res.cancelled).toEqual([other.id]);
      // Raj's drafts are untouched.
      expect((await drafts({ contactId: ids.raj })).map((i) => i.status)).toEqual(['pending', 'pending']);
    });

    it('spaces the next approval after the first (same domain, same account)', async () => {
      const first = await approveSessionDraft(deps, draftOf(await drafts(), ids.asha, 'cold_simple').id);
      const second = await approveSessionDraft(deps, draftOf(await drafts(), ids.raj, 'cold_research').id);
      expect(new Date(second.scheduledFor!).getTime() - new Date(first.scheduledFor!).getTime()).toBeGreaterThanOrEqual(45 * 60_000);
    });

    it('two approvals at once run one after the other: both variants of a contact never both go, and slots never collide', async () => {
      const list = await drafts();
      const both = await Promise.allSettled([
        approveSessionDraft(deps, draftOf(list, ids.asha, 'cold_simple').id),
        approveSessionDraft(deps, draftOf(list, ids.asha, 'cold_research').id),
        approveSessionDraft(deps, draftOf(list, ids.raj, 'cold_simple').id),
      ]);
      expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
      expect(gmail.drafts.size).toBe(2);
      const logs = await listSentEmails(db);
      expect(logs.filter((l) => l.toAddress === 'asha@acme.com')).toHaveLength(1);
      const [a, b] = logs.map((l) => l.scheduledFor!.getTime()).sort((x, y) => x - y);
      expect(b! - a!).toBeGreaterThanOrEqual(45 * 60_000);
    });

    it('dry run only logs: no Gmail draft, no slot', async () => {
      const res = await approveSessionDraft(live({ dryRun: true }), draftOf(await drafts(), ids.asha, 'cold_simple').id);
      expect(res).toMatchObject({ scheduledFor: null, item: { status: 'executed' } });
      expect(gmail.drafts.size).toBe(0);
      expect(await listSentEmails(db)).toMatchObject([{ status: 'dry_run', toAddress: 'asha@acme.com' }]);
    });

    it('refuses to approve into no slot: pacing off leaves the draft pending', async () => {
      const item = draftOf(await drafts(), ids.asha, 'cold_simple');
      await expect(approveSessionDraft(live({ policy: config.outreach }), item.id)).rejects.toThrow(/pacing/);
      expect((await getReviewItem(db, item.id))!.status).toBe('pending');
      expect(await listSentEmails(db)).toEqual([]);
    });

    it('keeps the first-account rule at approval, and the cooldown against earlier asks', async () => {
      await recordSentEmail(db, { source: 'compose', status: 'sent', fromAddress: 'two@gmail.com', toAddress: 'Raj@Acme.com', subject: 's', body: 'b', sentAt: new Date('2026-09-01T05:00:00Z') });
      const item = draftOf(await drafts(), ids.raj, 'cold_simple');
      await expect(approveSessionDraft(deps, item.id)).rejects.toMatchObject({ code: 'account_conflict' });
      expect((await getReviewItem(db, item.id))!.status).toBe('pending');
    });

    it('never approves an item twice, nor the cancelled variant of an approved one', async () => {
      const item = draftOf(await drafts(), ids.asha, 'cold_simple');
      await approveSessionDraft(deps, item.id);
      await expect(approveSessionDraft(deps, item.id)).rejects.toThrow(/not pending/);
      await expect(approveSessionDraft(deps, draftOf(await drafts(), ids.asha, 'cold_research').id)).rejects.toThrow(/not pending/);
    });

    it('blocks a gate-failed draft that still has a leftover placeholder', async () => {
      const item = draftOf(await drafts(), ids.asha, 'cold_simple');
      await editReviewDraft(db, item.id, { body: `${goodBody('Acme Inc')} [Name]` });
      await expect(approveSessionDraft(deps, item.id)).rejects.toThrow(/placeholder/);
    });

    it('the generic approve path refuses session drafts (they would skip the paced scheduler)', async () => {
      const item = draftOf(await drafts(), ids.asha, 'cold_simple');
      await expect(approveReviewItem(db, config.outreach, item.id)).rejects.toBeInstanceOf(OutreachError);
      expect((await getReviewItem(db, item.id))!.status).toBe('pending');
    });
  });

  describe('changing drafts', () => {
    beforeEach(async () => {
      resumeFails.clear();
      await runSessionDrafting(draftingDeps, session);
    });

    it('reject with a note rewrites the draft as a new pending item of the same kind and contact, through the gate', async () => {
      const item = draftOf(await drafts(), ids.asha, 'cold_research');
      const res = await rejectWithRewrite({ db, llm: draftingDeps.llm }, item.id, 'mention the webhook retries more');
      expect(res).toMatchObject({ id: item.id, status: 'rejected', decisionNote: 'mention the webhook retries more' });
      expect(res.replacement).toMatchObject({ status: 'pending', contactId: ids.asha, outreachSessionId: session.id });
      const replaced = emailDraftSchema.parse(res.replacement.draft);
      expect(replaced).toMatchObject({ purpose: 'cold_research', research: { connectingProject: 'Ledgerly' }, gate: { passed: true } });
      expect(replaced.body).toContain('mention the webhook retries');
      expect(await drafts({ contactId: ids.asha })).toHaveLength(3);
    });

    it('leaves the draft pending when the rewrite fails', async () => {
      const item = draftOf(await drafts(), ids.asha, 'cold_simple');
      const down = fakeLlm(() => {
        throw new Error('model unavailable');
      });
      await expect(rejectWithRewrite({ db, llm: down.llm }, item.id, 'shorter')).rejects.toThrow(/model unavailable/);
      expect((await getReviewItem(db, item.id))!.status).toBe('pending');
    });

    it('applies an instruction in place to several drafts and re-gates them; one failure does not stop the rest', async () => {
      const [a, b] = (await drafts({ contactId: ids.raj })).map((i) => i.id);
      const results = await rewriteSessionDrafts({ db, llm: draftingDeps.llm }, session.id, [a!, '00000000-0000-4000-8000-000000000000', b!], 'make the ask about a call');
      expect(results).toEqual([{ id: a, ok: true }, { id: '00000000-0000-4000-8000-000000000000', ok: false, error: expect.stringContaining('not found') }, { id: b, ok: true }]);
      const after = await getReviewItem(db, a!);
      expect(after).toMatchObject({ status: 'pending', id: a });
      expect((after!.draft as { body: string }).body).toContain('make the ask about a call');
    });

    it('only rewrites pending drafts of the named session', async () => {
      const [item] = await drafts({ contactId: ids.raj });
      const other = await rewriteSessionDrafts({ db, llm: draftingDeps.llm }, '00000000-0000-4000-8000-000000000000', [item!.id], 'shorter');
      expect(other[0]).toMatchObject({ ok: false, error: expect.stringContaining('not in this session') });
    });

    it('a hand edit recomputes the gate verdict for the new text', async () => {
      const item = draftOf(await drafts(), ids.asha, 'cold_simple');
      const edited = await editReviewDraft(db, item.id, { body: 'Hi Asha, too short. Thank you. Could we talk?' });
      expect(emailDraftSchema.parse(edited.draft).gate).toEqual(checkDraft({ to: 'asha@acme.com', subject: 'Backend work at Acme Inc', body: 'Hi Asha, too short. Thank you. Could we talk?', companyName: 'Acme Inc', attachmentCount: 1 }));
      expect(emailDraftSchema.parse(edited.draft).gate!.passed).toBe(false);
    });
  });
});
