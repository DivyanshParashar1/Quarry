import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAppConfig } from '@quarry/shared';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import { createReviewItem, getReviewItem, listContacts, listSentEmails, listThreads, sql, transitionReviewItem, upsertCompany, upsertContact } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { createFakeProvider, createLLMClient } from '@quarry/llm';
import actor from '@quarry/actor-gmail-outreach';
import tracker from '@quarry/tracker-gmail';
import { cancelScheduled, composeSend, gmailAccountStats, planComposeSchedule, reconcileScheduled, resendSentEmail, type ComposeDeps } from './compose.js';
import { GmailAccounts } from './gmail-accounts.js';
import { pollTracker, runSendTick } from './outreach.js';
import { PluginRegistry } from './plugins.js';
import { DomainRateLimiter } from './rate-limiter.js';
import { silentLogger } from './test-utils.js';

const adminUrl = testDbAdminUrl();

describe.skipIf(!adminUrl)('compose + sent-mail log (postgres)', () => {
  let t: TestDb;
  let gmail: ReturnType<typeof fakeGmail>;
  let deps: ComposeDeps;
  const clock = new Date('2026-10-29T09:00:00Z');
  const config = parseAppConfig({ plugins: { 'actor-gmail-outreach': { senderName: 'Asha Rao', signature: '' } } });
  const pdf = join(mkdtempSync(join(tmpdir(), 'compose-')), 'resume.pdf');
  writeFileSync(pdf, '%PDF-1.4 fake');

  const form = { purpose: 'referral', about: 'Backend role 4411', projectIds: [], projectNotes: '', tone: 'neutral', length: 'medium' };
  const recipient = (over: Record<string, unknown> = {}) => ({
    to: 'jane@acme.com',
    toName: 'Jane Doe',
    company: 'Acme',
    receiverInfo: 'Met at GopherCon',
    subject: 'GopherCon follow-up',
    body: 'Hi Jane, great meeting you at GopherCon. Would you refer me for role 4411?',
    variants: [
      { angle: 'connection', subject: 'GopherCon follow-up', body: 'Hi Jane, great meeting you. Would you refer me?' },
      { angle: 'project', subject: 'Go ledger', body: 'Hi Jane, I built a Go ledger. Would you refer me?' },
    ],
    chosenVariant: 0,
    notes: 'role 4411',
    ...over,
  });

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
  });
  beforeEach(async () => {
    await t.db.execute(sql`truncate sent_emails, actions, outreach_threads, review_items, contacts, companies cascade`);
    gmail = fakeGmail('asha@gmail.com');
    const registry = new PluginRegistry();
    registry.register(actor, config.plugins['actor-gmail-outreach'] ?? {});
    deps = { db: t.db, registry, log: silentLogger, limiter: new DomainRateLimiter(), dryRun: false, gmail, policy: config.outreach, now: () => clock, signature: 'Asha',
      // The actor declares the LLM (for drafting); sending never calls it.
      llm: createLLMClient({ providers: { 'claude-code': createFakeProvider(() => { throw new Error('no LLM calls when sending'); }) }, defaultProvider: 'claude-code' }) };
  });
  afterAll(async () => {
    await t?.drop();
  });

  it('Send: one approved compose item per recipient, sent now, logged with every input', async () => {
    const r = await composeSend(deps, { form, recipients: [recipient({ attachments: [{ filename: 'resume.pdf', contentType: 'application/pdf', path: pdf, resumeVariantId: null }] })] });
    expect(r.results).toMatchObject([{ status: 'sent', to: 'jane@acme.com' }]);
    expect(gmail.sent()).toHaveLength(1);

    const item = (await getReviewItem(t.db, r.results[0]!.reviewItemId!))!;
    expect(item).toMatchObject({ kind: 'compose', status: 'executed', decidedBy: 'human' });
    expect((item.draft as { body: string }).body).toMatch(/refer me for role 4411\?\n\nAsha$/); // signature appended
    expect((item.originalDraft as { body: string }).body).toBe('Hi Jane, great meeting you. Would you refer me?'); // as generated

    const [log] = await listSentEmails(t.db);
    expect(log).toMatchObject({ status: 'sent', source: 'compose', toAddress: 'jane@acme.com', fromAddress: 'asha@gmail.com', batchKey: r.batchKey, contactName: 'Jane Doe', companyName: 'Acme' });
    expect(log!.gmailId).toBeTruthy();
    expect(log!.input).toMatchObject({ form: { about: 'Backend role 4411' }, recipient: { receiverInfo: 'Met at GopherCon', notes: 'role 4411' }, chosenVariant: 0, editedAfterPick: true });
    expect((log!.input as { variants: unknown[] }).variants).toHaveLength(2);
    expect(log!.attachments).toMatchObject([{ filename: 'resume.pdf', size: 13, path: pdf }]);
    expect((log!.attachments as Array<{ sha256: string }>)[0]!.sha256).toHaveLength(64);
    // The named company made a contact, so replies are tracked on a thread.
    expect(log!.threadId).toBeTruthy();
    expect(await listThreads(t.db)).toHaveLength(1);
  });

  it('a referral ask to someone asked within the cooldown is blocked and nothing is sent', async () => {
    await composeSend(deps, { form, recipients: [recipient()] });
    const again = await composeSend(deps, { form, recipients: [recipient(), recipient({ to: 'raj@acme.com', toName: 'Raj' })] });
    expect(again.results[0]).toMatchObject({ status: 'blocked' });
    expect(again.results[0]!.blocking[0]).toMatch(/already asked/);
    expect(again.results[1]!.status).toBe('blocked'); // the batch goes together or not at all
    expect(gmail.sent()).toHaveLength(1);
    // A thank-you to the same person is fine.
    const thanks = await composeSend(deps, { form: { ...form, purpose: 'thanks' }, recipients: [recipient({ subject: 'Thank you', body: 'Hi Jane, thank you for the referral!' })] });
    expect(thanks.results[0]!.status).toBe('sent');
  });

  it('warnings stop the send until the user confirms', async () => {
    const r = await composeSend(deps, { form, recipients: [recipient({ body: 'Hi Jane, my resume is attached.' })] });
    expect(r.results[0]).toMatchObject({ status: 'warnings', warnings: [expect.stringMatching(/attachment/)] });
    expect(gmail.sent()).toHaveLength(0);
    const ok = await composeSend(deps, { form, recipients: [recipient({ body: 'Hi Jane, my resume is attached.' })], ignoreWarnings: true });
    expect(ok.results[0]!.status).toBe('sent');
  });

  it('batch: every recipient gets its own item and log row under one batch key', async () => {
    const r = await composeSend(deps, {
      form,
      recipients: [recipient(), recipient({ to: 'raj@globex.com', toName: 'Raj', company: '', body: 'Hi Raj, would you refer me?' })],
    });
    expect(r.results.map((x) => x.status)).toEqual(['sent', 'sent']);
    const logs = await listSentEmails(t.db);
    expect(new Set(logs.map((l) => l.batchKey))).toEqual(new Set([r.batchKey]));
    expect(logs.find((l) => l.toAddress === 'raj@globex.com')!.contactId).toBeNull(); // no company named: no contact
  });

  it('dry run sends nothing but still logs the mail', async () => {
    const r = await composeSend({ ...deps, dryRun: true }, { form, recipients: [recipient()] });
    expect(r).toMatchObject({ mode: 'dry_run', results: [{ status: 'dry_run' }] });
    expect(gmail.messages).toHaveLength(0);
    const [log] = await listSentEmails(t.db);
    expect(log).toMatchObject({ status: 'dry_run', dryRun: true });
    expect((await getReviewItem(t.db, r.results[0]!.reviewItemId!))!.status).toBe('executed'); // never picked up by a later tick
  });

  it('schedule: a Gmail draft with X-Quarry-Send-At; reconcile marks it sent once the Apps Script sends it', async () => {
    const r = await composeSend(deps, { form, recipients: [recipient()], sendAt: '2026-10-30T03:30:00Z' });
    expect(r.results[0]!.status).toBe('scheduled');
    expect(gmail.sent()).toHaveLength(0);
    const [draftId, draft] = [...gmail.drafts.entries()][0]!;
    expect(draft.headers['x-quarry-send-at']).toBe('2026-10-30T03:30:00.000Z');
    let [log] = await listSentEmails(t.db);
    expect(log).toMatchObject({ status: 'scheduled', gmailDraftId: draftId });
    expect(log!.scheduledFor!.toISOString()).toBe('2026-10-30T03:30:00.000Z');

    expect(await reconcileScheduled(deps)).toMatchObject({ waiting: 1, sent: 0 });
    gmail.sendDraft(draftId, new Date('2026-10-30T03:31:00Z')); // the Apps Script, with Quarry off
    expect(await reconcileScheduled(deps)).toMatchObject({ sent: 1 });
    [log] = await listSentEmails(t.db);
    expect(log).toMatchObject({ status: 'sent' });
    expect(log!.sentAt!.toISOString()).toBe('2026-10-30T03:31:00.000Z');
    expect(log!.threadId).toBeTruthy();
  });

  it('a scheduled mail can be cancelled (draft deleted); one deleted in Gmail reconciles to cancelled', async () => {
    const a = await composeSend(deps, { form, recipients: [recipient()], sendAt: '2026-10-30T03:30:00Z' });
    await cancelScheduled(deps, a.results[0]!.sentEmailId!);
    expect(gmail.drafts.size).toBe(0);
    expect((await listSentEmails(t.db))[0]!.status).toBe('cancelled');

    const b = await composeSend(deps, { form: { ...form, purpose: 'thanks' }, recipients: [recipient()], sendAt: '2026-10-30T03:30:00Z' });
    const [draftId] = [...gmail.drafts.keys()];
    await gmail.deleteDraft!(draftId!);
    expect(await reconcileScheduled(deps)).toMatchObject({ cancelled: 1 });
    expect((await listSentEmails(t.db, { ids: [b.results[0]!.sentEmailId!] }))[0]!.status).toBe('cancelled');
  });

  // The real case: several roles at one company, drafted separately, going out
  // spread apart instead of as one blast. The clock is Thu 2026-10-29 14:30 IST.
  it('pace: every recipient gets its own slot, 3 per company domain a day, the rest roll to the next working day', async () => {
    const people = ['jane', 'raj', 'mira', 'tom'].map((n) =>
      recipient({ to: `${n}@acme.com`, toName: n, body: `Hi ${n}, would you refer me for role 4411?` }),
    );
    let s = 7;
    const random = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    // Pacing is opt-in in the shipped defaults; this machine's config.yaml turns it on.
    const policy = { ...config.outreach, pacing: { ...config.outreach.pacing, enabled: true } };
    const r = await composeSend({ ...deps, policy, random }, { form, recipients: people, pace: true });

    expect(r.results.map((x) => x.status)).toEqual(['scheduled', 'scheduled', 'scheduled', 'scheduled']);
    expect(gmail.sent()).toHaveLength(0); // nothing goes now; the Apps Script sends each draft
    expect(gmail.drafts.size).toBe(4);

    const logs = await listSentEmails(t.db);
    const times = logs.map((l) => l.scheduledFor!).sort((a, b) => a.getTime() - b.getTime());
    expect(new Set(times.map((d) => d.getTime())).size).toBe(4); // four distinct times, not one shared sendAt

    const ist = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
    // Inside the hard window, on the 5-minute grid, never on the weekend.
    for (const at of times) {
      const hhmm = ist(at).slice(-5);
      expect(hhmm >= '09:30' && hhmm <= '18:30').toBe(true);
      expect(at.getTime() % (5 * 60_000)).toBe(0);
      expect(['2026-10-29', '2026-10-30']).toContain(day(at));
    }
    // 3 today (the per-domain cap), the 4th rolls to Friday.
    const byDay = times.reduce<Record<string, number>>((a, at) => ({ ...a, [day(at)]: (a[day(at)] ?? 0) + 1 }), {});
    expect(byDay).toEqual({ '2026-10-29': 3, '2026-10-30': 1 });
    // Same company, so at least 45 minutes apart.
    for (let i = 1; i < times.length; i++) {
      if (day(times[i]!) !== day(times[i - 1]!)) continue;
      expect((times[i]!.getTime() - times[i - 1]!.getTime()) / 60_000).toBeGreaterThanOrEqual(45);
    }
    // Each draft carries its own send time for the Apps Script to act on.
    const headers = [...gmail.drafts.values()].map((d) => d.headers['x-quarry-send-at']).sort();
    expect(headers).toEqual(times.map((t2) => t2.toISOString()).sort());
  });

  it('pace: a recipient with no slot inside maxDaysAhead is blocked with the reason', async () => {
    const policy = { ...config.outreach, pacing: { ...config.outreach.pacing, enabled: true, maxDaysAhead: 0, perDomainPerDay: 2 } };
    const people = ['a', 'b', 'c'].map((n) => recipient({ to: `${n}@acme.com`, toName: n, body: `Hi ${n}, would you refer me for role 4411?` }));
    const r = await composeSend({ ...deps, policy }, { form, recipients: people, pace: true });
    expect(r.results.filter((x) => x.status === 'blocked')).toHaveLength(3); // one has no slot, so the batch does not go
    expect(r.results.some((x) => x.blocking.some((b) => b.includes('No send slot free')))).toBe(true);
    expect(gmail.drafts.size).toBe(0);
    expect(await listSentEmails(t.db)).toHaveLength(0);
  });

  it('a past schedule time is refused', async () => {
    const r = await composeSend(deps, { form, recipients: [recipient()], sendAt: '2026-10-28T00:00:00Z' });
    expect(r.results[0]).toMatchObject({ status: 'blocked', blocking: ['The scheduled time is in the past'] });
  });

  describe('direct application', () => {
    const apply = { ...form, purpose: 'apply', role: 'Backend Engineer', jobLink: 'https://acme.com/jobs/1', jobPosting: 'Own payments.' };
    const resume = { filename: 'resume.pdf', contentType: 'application/pdf', path: pdf, resumeVariantId: null };
    const inbox = (over: Record<string, unknown> = {}) =>
      recipient({ to: 'careers@acme.com', toName: '', receiverInfo: '', subject: 'Backend Engineer application', body: 'Hi, I am applying for the Backend Engineer role. Resume attached.', variants: [], chosenVariant: null, notes: '', attachments: [resume], ...over });

    it('sends to a nameless inbox with reply tracking, but the inbox is never a person to ask', async () => {
      const r = await composeSend(deps, { form: apply, recipients: [inbox()] });
      expect(r.results).toMatchObject([{ status: 'sent' }]);
      expect(gmail.sent()).toHaveLength(1);
      expect(await listThreads(t.db)).toHaveLength(1);
      const all = await listContacts(t.db);
      expect(all).toMatchObject([{ name: 'Acme Hiring Team', source: 'compose_application', email: 'careers@acme.com' }]);
      expect(await listContacts(t.db, { peopleOnly: true })).toEqual([]);
    });

    it('warns before a resume-less application and before applying twice for the same role', async () => {
      const bare = await composeSend(deps, { form: apply, recipients: [inbox({ attachments: [] })] });
      expect(bare.results).toMatchObject([{ status: 'warnings', warnings: ['This is an application but no resume is attached'] }]);
      expect(gmail.sent()).toHaveLength(0);

      await composeSend(deps, { form: apply, recipients: [inbox()] });
      const again = await composeSend(deps, { form: apply, recipients: [inbox()] });
      expect(again.results[0]!.status).toBe('warnings');
      expect(again.results[0]!.warnings[0]).toMatch(/already applied to careers@acme.com for Backend Engineer/);
      expect(gmail.sent()).toHaveLength(1);

      // A different role at the same inbox is a new application, with no cooldown.
      const other = await composeSend(deps, { form: { ...apply, role: 'Platform Engineer' }, recipients: [inbox()] });
      expect(other.results).toMatchObject([{ status: 'sent' }]);
    });
  });

  describe('resend', () => {
    const apply = { ...form, purpose: 'apply', role: 'Backend Engineer', jobLink: '', jobPosting: '' };
    const resume = { filename: 'resume.pdf', contentType: 'application/pdf', path: pdf, resumeVariantId: null };
    const inbox = () =>
      recipient({ to: 'careers@acme.com', toName: '', receiverInfo: '', subject: 'Backend Engineer application', body: 'Hi, I am applying for the Backend Engineer role. Resume attached.', variants: [], chosenVariant: null, notes: '', attachments: [resume] });
    let later: Date;
    beforeEach(() => {
      later = new Date(clock.getTime() + 10 * 60_000);
    });

    it('a mail that failed (Gmail not connected) can be resent as logged; the old row points at the new one', async () => {
      const failed = await composeSend({ ...deps, gmail: undefined as never }, { form: apply, recipients: [inbox()] });
      expect(failed.results[0]!.status).toBe('failed');
      expect(gmail.sent()).toHaveLength(0);

      // Without Resend, the failed row would still trip the "already applied" warning on a plain re-send of a queued row.
      const out = await resendSentEmail({ ...deps, now: () => later }, failed.results[0]!.sentEmailId!);
      expect(out.results).toMatchObject([{ status: 'sent', to: 'careers@acme.com' }]);
      expect(gmail.sent()).toHaveLength(1);
      const rows = await listSentEmails(t.db);
      expect(rows.map((r) => r.status).sort()).toEqual(['cancelled', 'sent']);
      expect(rows.find((r) => r.status === 'cancelled')!.error).toBe(`resent as ${out.results[0]!.sentEmailId}`);
      expect(rows.find((r) => r.status === 'sent')).toMatchObject({ subject: 'Backend Engineer application', attachments: [expect.objectContaining({ filename: 'resume.pdf' })] });
    });

    it('overrides the already-applied warning, but a mail that went out cannot be resent', async () => {
      const first = await composeSend(deps, { form: apply, recipients: [inbox()] });
      await expect(resendSentEmail(deps, first.results[0]!.sentEmailId!)).rejects.toMatchObject({ statusCode: 409 });
      expect(gmail.sent()).toHaveLength(1);
    });

    it('a mail queued a moment ago may still be sending, so it is refused', async () => {
      const failed = await composeSend({ ...deps, gmail: undefined as never }, { form: apply, recipients: [inbox()] });
      const [row] = await listSentEmails(t.db);
      await t.db.execute(sql`update sent_emails set status = 'queued' where id = ${row!.id}`);
      await expect(resendSentEmail(deps, failed.results[0]!.sentEmailId!)).rejects.toMatchObject({ statusCode: 409 });
      expect(gmail.sent()).toHaveLength(0);
    });

    it('refuses when the kept attachment is gone', async () => {
      const failed = await composeSend({ ...deps, gmail: undefined as never }, { form: apply, recipients: [inbox()] });
      await t.db.execute(sql`update sent_emails set attachments = '[{"filename":"resume.pdf","contentType":"application/pdf","path":"/nope/resume.pdf"}]'::jsonb`);
      await expect(resendSentEmail({ ...deps, now: () => later }, failed.results[0]!.sentEmailId!)).rejects.toMatchObject({ statusCode: 410 });
    });
  });

  it('outreach sent by the send tick lands in the log too', async () => {
    const { id: companyId } = await upsertCompany(t.db, { name: 'Initech', domain: 'initech.com' });
    const { contact } = await upsertContact(t.db, { companyId, name: 'Bob', email: 'bob@initech.com' });
    const item = await createReviewItem(t.db, {
      kind: 'outreach',
      pluginId: 'actor-gmail-outreach',
      jobId: null,
      contactId: contact.id,
      companyId,
      draft: { to: 'bob@initech.com', toName: 'Bob', subject: 'Hello', body: 'Hi Bob, a short note about the backend role.', factIds: ['exp-1'], confidence: 0.9 },
    });
    await transitionReviewItem(t.db, item.id, ['pending'], 'approved', { decided: true, decidedBy: 'human' });
    const tick = await runSendTick(deps);
    expect(tick.outcomes[0]!.ok).toBe(true);
    const [log] = await listSentEmails(t.db);
    expect(log).toMatchObject({ source: 'outreach', status: 'sent', toAddress: 'bob@initech.com', input: { factIds: ['exp-1'], confidence: 0.9, decidedBy: 'human' } });
  });

  describe('several Gmail accounts', () => {
    let one: ReturnType<typeof fakeGmail>;
    let two: ReturnType<typeof fakeGmail>;
    let multi: ComposeDeps;
    const sendAt = '2026-10-30T03:30:00Z';
    beforeEach(() => {
      one = gmail; // the default account, user1
      two = fakeGmail('two@gmail.com');
      const accounts = new GmailAccounts([
        { alias: 'user1', slot: 1, address: 'asha@gmail.com', connected: true, error: null, handle: one },
        { alias: 'user2', slot: 2, address: 'two@gmail.com', connected: true, error: null, handle: two },
        { alias: 'user3', slot: 3, address: null, connected: false, error: 'invalid_grant', handle: null },
      ]);
      multi = { ...deps, gmail: accounts.default()!, gmailAccounts: accounts };
    });

    it('from=user2: sent from account two and logged with its address', async () => {
      const r = await composeSend(multi, { form, recipients: [recipient()], from: 'user2' });
      expect(r.results[0]!.status).toBe('sent');
      expect(two.sent()).toHaveLength(1);
      expect(one.sent()).toHaveLength(0);
      expect(two.sent()[0]!.headers.from).toContain('two@gmail.com');
      expect((await listSentEmails(t.db))[0]).toMatchObject({ fromAddress: 'two@gmail.com', status: 'sent' });
      // Omitted: the default account.
      await composeSend(multi, { form: { ...form, purpose: 'thanks' }, recipients: [recipient({ to: 'raj@globex.com', company: '' })] });
      expect(one.sent()).toHaveLength(1);
      expect((await listSentEmails(t.db, { from: 'ASHA@gmail.com' })).map((x) => x.toAddress)).toEqual(['raj@globex.com']);
    });

    it('an unknown or disconnected account is a 400 and nothing is written', async () => {
      await expect(composeSend(multi, { form, recipients: [recipient()], from: 'nobody@gmail.com' })).rejects.toMatchObject({ statusCode: 400 });
      await expect(composeSend(multi, { form, recipients: [recipient()], from: 'user3' })).rejects.toThrow(/not connected/);
      expect(await listSentEmails(t.db)).toHaveLength(0);
    });

    it('a scheduled mail lives in its own account: draft, reconcile and cancel all go there', async () => {
      const a = await composeSend(multi, { form, recipients: [recipient()], sendAt, from: 'two@gmail.com' });
      expect(a.results[0]!.status).toBe('scheduled');
      expect(two.drafts.size).toBe(1);
      expect(one.drafts.size).toBe(0);
      expect(await reconcileScheduled(multi)).toMatchObject({ waiting: 1, cancelled: 0 });
      const [draftId] = [...two.drafts.keys()];
      two.sendDraft(draftId!, new Date('2026-10-30T03:31:00Z'));
      expect(await reconcileScheduled(multi)).toMatchObject({ sent: 1 });

      const b = await composeSend(multi, { form: { ...form, purpose: 'thanks' }, recipients: [recipient()], sendAt, from: 'user2' });
      expect(two.drafts.size).toBe(1);
      await cancelScheduled(multi, b.results[0]!.sentEmailId!);
      expect(two.drafts.size).toBe(0);
      expect((await listSentEmails(t.db, { ids: [b.results[0]!.sentEmailId!] }))[0]!.status).toBe('cancelled');
    });

    it('a row with no sender (logged before multi-account) reconciles and cancels through the default account', async () => {
      const a = await composeSend(multi, { form, recipients: [recipient()], sendAt });
      const b = await composeSend(multi, { form: { ...form, purpose: 'thanks' }, recipients: [recipient()], sendAt });
      await t.db.execute(sql`update sent_emails set from_address = null`);
      expect(one.drafts.size).toBe(2);
      expect(await reconcileScheduled(multi)).toMatchObject({ waiting: 2, cancelled: 0, errors: [] });
      await cancelScheduled(multi, a.results[0]!.sentEmailId!);
      expect(one.drafts.size).toBe(1);
      const [left] = [...one.drafts.keys()];
      one.sendDraft(left!, new Date('2026-10-30T03:31:00Z'));
      expect(await reconcileScheduled(multi)).toMatchObject({ sent: 1 });
      expect((await listSentEmails(t.db, { ids: [b.results[0]!.sentEmailId!] }))[0]!.status).toBe('sent');
    });

    it('a mail scheduled from an account that is no longer connected is never cancelled by reconcile', async () => {
      await composeSend(multi, { form, recipients: [recipient()], sendAt, from: 'user2' });
      await t.db.execute(sql`update sent_emails set from_address = 'gone@gmail.com'`);
      const r = await reconcileScheduled(multi);
      expect(r).toMatchObject({ cancelled: 0, sent: 0 });
      expect(r.errors[0]).toMatch(/gone@gmail.com .* not connected/);
      expect((await listSentEmails(t.db))[0]!.status).toBe('scheduled');
      const [row] = await listSentEmails(t.db);
      await expect(cancelScheduled(multi, row!.id)).rejects.toMatchObject({ statusCode: 503 });
    });

    it('a follow-up in a thread goes from the account that sent the first mail; new outreach from the default; tracking reads every account', async () => {
      // The first mail went from account two (a compose mail to a known contact opens a thread).
      const first = await composeSend(multi, { form: { ...form, purpose: 'thanks' }, recipients: [recipient()], from: 'user2' });
      const [log] = await listSentEmails(t.db, { ids: [first.results[0]!.sentEmailId!] });
      const thread = (await listThreads(t.db))[0]!;
      const fu = await createReviewItem(t.db, {
        kind: 'followup',
        pluginId: 'actor-gmail-outreach',
        jobId: null,
        contactId: log!.contactId,
        companyId: log!.companyId,
        threadId: thread.id,
        draft: { to: 'jane@acme.com', toName: 'Jane Doe', subject: 'Re: GopherCon follow-up', body: 'Hi Jane, just bumping this up.', gmailThreadId: log!.gmailThreadId, inReplyTo: log!.messageId, references: [log!.messageId!] },
      });
      await transitionReviewItem(t.db, fu.id, ['pending'], 'approved', { decided: true, decidedBy: 'human' });
      await t.db.execute(sql`delete from app_state where key in ('outreach.nextSendAt', 'tracker.gmail.cursor')`); // left by earlier tests
      const tick = await runSendTick(multi);
      expect(tick, JSON.stringify(tick)).toMatchObject({ outcomes: [{ ok: true }] });
      expect(two.sent()).toHaveLength(2);
      expect(two.sent()[1]!.threadId).toBe(two.sent()[0]!.threadId);
      expect(one.sent()).toHaveLength(0);
      expect((await listSentEmails(t.db, { source: ['followup'] }))[0]!.fromAddress).toBe('two@gmail.com');

      // Jane replies in account two: the tracker (reading all accounts) closes the thread.
      two.receive({ threadId: two.sent()[0]!.threadId, from: 'Jane Doe <jane@acme.com>', subject: 'Re: GopherCon follow-up', body: 'Sure!', at: new Date(clock.getTime() + 60_000) });
      multi.registry.register(tracker, {});
      const s = await pollTracker({ ...multi, now: () => new Date(clock.getTime() + 3600_000) }, { since: new Date(clock.getTime() - 86_400_000) });
      expect(s.replies).toBe(1);
      expect((await listThreads(t.db))[0]!.state).toBe('replied');
    });

    it('resend keeps the original sender unless another is picked', async () => {
      const failed = await composeSend({ ...multi, gmailAccounts: new GmailAccounts([{ alias: 'user2', slot: 2, address: 'two@gmail.com', connected: true, error: null, handle: { ...two, send: undefined } as never }]) }, { form: { ...form, purpose: 'thanks' }, recipients: [recipient()], from: 'user2' });
      expect(failed.results[0]!.status).toBe('failed');
      const later = new Date(clock.getTime() + 10 * 60_000);
      const out = await resendSentEmail({ ...multi, now: () => later }, failed.results[0]!.sentEmailId!);
      expect(out.results[0]!.status).toBe('sent');
      expect(two.sent()).toHaveLength(1);
      expect(one.sent()).toHaveLength(0);
    });

    it('pacing: per-account daily ceiling, company domains across accounts; per-account counts for the Compose tab', async () => {
      const policy = { ...config.outreach, pacing: { ...config.outreach.pacing, enabled: true, maxPerDay: 2 } };
      const p = { ...multi, policy };
      const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
      // Account one fills its 2 for today (Thu 2026-10-29) with acme + globex.
      const r1 = await composeSend(p, { form: { ...form, purpose: 'thanks' }, recipients: [recipient(), recipient({ to: 'raj@globex.com', company: '' })], pace: true });
      expect(r1.results.map((x) => x.status)).toEqual(['scheduled', 'scheduled']);
      // Account one is full today; account two still has room today.
      const oneMore = await planComposeSchedule(p, [{ to: 'x@initech.com' }]);
      expect(day(oneMore.slots[0]!.at!)).toBe('2026-10-30');
      const twoMore = await planComposeSchedule(p, [{ to: 'x@initech.com' }], undefined, 'user2');
      expect(twoMore.from).toBe('two@gmail.com');
      expect(day(twoMore.slots[0]!.at!)).toBe('2026-10-29');
      // Three acme mails a day in total, whichever account: account two gets one more acme today, not two.
      const acme = await planComposeSchedule({ ...p, policy: { ...policy, pacing: { ...policy.pacing, perDomainPerDay: 2 } } }, [{ to: 'b@acme.com' }, { to: 'c@acme.com' }], undefined, 'user2');
      expect(acme.slots.map((s) => day(s.at!))).toEqual(['2026-10-29', '2026-10-30']);

      const stats = await gmailAccountStats({ ...p, now: () => new Date('2026-10-29T12:00:00Z') });
      expect(stats.map((a) => [a.alias, a.address, a.isDefault, a.sentToday, a.scheduledToday])).toEqual([
        ['user1', 'asha@gmail.com', true, 0, 2],
        ['user2', 'two@gmail.com', false, 0, 0],
        ['user3', null, false, 0, 0],
      ]);
    });
  });
});
