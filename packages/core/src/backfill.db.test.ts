import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAppConfig } from '@quarry/shared';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import {
  getContact,
  getReviewItem,
  listReviewItems,
  listSentEmails,
  sql,
  type SentEmailRow,
} from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { createFakeProvider, createLLMClient } from '@quarry/llm';
import actor from '@quarry/actor-gmail-outreach';
import { detectComposeBounces } from './backfill.js';
import { cancelScheduled, composeSend, type ComposeDeps } from './compose.js';
import { GmailAccounts } from './gmail-accounts.js';
import { runSendTick } from './outreach.js';
import { PluginRegistry } from './plugins.js';
import { DomainRateLimiter } from './rate-limiter.js';
import { silentLogger } from './test-utils.js';

const adminUrl = testDbAdminUrl();

describe.skipIf(!adminUrl)('bounce detection + standby backfill (postgres)', () => {
  let t: TestDb;
  let gmail: ReturnType<typeof fakeGmail>;
  let deps: ComposeDeps;
  // Thursday 29 Oct 2026, 14:30 in Asia/Kolkata: inside the 09:30–18:30 window.
  const clock = new Date('2026-10-29T09:00:00Z');
  const config = parseAppConfig({
    plugins: { 'actor-gmail-outreach': { senderName: 'Asha Rao', signature: '' } },
  });
  const policy = {
    ...config.outreach,
    pacing: { ...config.outreach.pacing, enabled: true, warmupPerDay: [], maxPerDay: 30 },
    backfill: { enabled: true, maxPerDay: 10 },
  };
  const pdf = join(mkdtempSync(join(tmpdir(), 'backfill-')), 'resume.pdf');
  writeFileSync(pdf, '%PDF-1.4 fake');
  const form = { purpose: 'apply', about: 'SWE intern', role: 'SWE intern', length: 'full' };
  const mail = (to: string, over: Record<string, unknown> = {}) => ({
    to,
    subject: `Engineering intern - ${to}`,
    body: `Hi team, I would like to be considered for the SWE intern role.`,
    attachments: [
      { filename: 'resume.pdf', contentType: 'application/pdf', path: pdf, resumeVariantId: null },
    ],
    ...over,
  });
  const ist = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
  let s = 11;
  const random = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;

  /** Send now (a cold application, no contact) and return its log row. */
  async function sendNow(
    d: ComposeDeps,
    to: string,
    o: Record<string, unknown> = {},
  ): Promise<SentEmailRow> {
    const { from, ...over } = o;
    const r = await composeSend(d, {
      form,
      recipients: [mail(to, over)],
      ignoreWarnings: true,
      ...(from ? { from: from as string } : {}),
    });
    expect(r.results[0]!.status).toBe('sent');
    return (await listSentEmails(t.db, { ids: [r.results[0]!.sentEmailId!] }))[0]!;
  }
  async function standby(
    d: ComposeDeps,
    to: string,
    o: { forDomain?: string; rank?: number; from?: string } = {},
  ): Promise<string> {
    const r = await composeSend(d, {
      form,
      recipients: [{ ...mail(to) }],
      standby: true,
      standbyForDomain: o.forDomain ?? null,
      standbyRank: o.rank ?? null,
      ignoreWarnings: true,
      ...(o.from ? { from: o.from } : {}),
    });
    expect(r.results[0]).toMatchObject({ status: 'standby' });
    return r.results[0]!.sentEmailId!;
  }
  /** Gmail's "Address not found" DSN, filed in the original mail's thread. */
  function bounce(
    g: ReturnType<typeof fakeGmail>,
    row: SentEmailRow,
    o: { threadId?: string; failed?: string | null; at?: Date; body?: string } = {},
  ) {
    return g.receive({
      threadId: o.threadId ?? row.gmailThreadId!,
      from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
      subject: 'Delivery Status Notification (Failure)',
      headers: o.failed === null ? {} : { 'x-failed-recipients': o.failed ?? row.toAddress },
      body:
        o.body ??
        `Address not found Your message wasn't delivered to ${row.toAddress} because the address couldn't be found.`,
      at: o.at ?? new Date(clock.getTime() + 2 * 60_000),
    });
  }
  const row = async (id: string) => (await listSentEmails(t.db, { ids: [id] }))[0]!;
  const events = async (kind: string) =>
    (await t.db.execute(
      sql`select subject_id, payload from events where kind = ${kind} order by created_at`,
    )) as unknown as Array<{ subject_id: string; payload: Record<string, unknown> }>;

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
  });
  beforeEach(async () => {
    await t.db.execute(
      sql`truncate sent_emails, actions, outreach_threads, review_items, contacts, companies, events, app_state cascade`,
    );
    gmail = fakeGmail('asha@gmail.com');
    const registry = new PluginRegistry();
    registry.register(actor, config.plugins['actor-gmail-outreach'] ?? {});
    deps = {
      db: t.db,
      registry,
      log: silentLogger,
      limiter: new DomainRateLimiter(),
      dryRun: false,
      gmail,
      policy,
      now: () => clock,
      random,
      llm: createLLMClient({
        providers: {
          'claude-code': createFakeProvider(() => {
            throw new Error('no LLM calls');
          }),
        },
        defaultProvider: 'claude-code',
      }),
    };
  });
  afterAll(async () => {
    await t?.drop();
  });

  describe('detection', () => {
    it('marks a mail bounced on a DSN in its thread, once (idempotent)', async () => {
      const a = await sendNow(deps, 'talent@acme.com');
      const b = await sendNow(deps, 'jobs@globex.com');
      bounce(gmail, a);
      const r = await detectComposeBounces({
        ...deps,
        policy: { ...policy, backfill: { enabled: false, maxPerDay: 10 } },
      });
      expect(r.bounced).toEqual([
        expect.objectContaining({ sentEmailId: a.id, reason: 'Address not found', via: 'thread' }),
      ]);
      expect(await row(a.id)).toMatchObject({
        status: 'bounced',
        bounceReason: 'Address not found',
        replacedBy: null,
      });
      expect((await row(a.id)).bouncedAt).toBeTruthy();
      expect((await row(b.id)).status).toBe('sent');
      expect(await events('compose.bounced')).toHaveLength(1);

      const again = await detectComposeBounces(deps);
      expect(again.bounced).toHaveLength(0);
      expect(again.checked).toBe(1); // the bounced row is not scanned again
      expect(await events('compose.bounced')).toHaveLength(1);
    });

    it('never marks on an unclear match: a reply, a delay notice, a DSN for another address, an ambiguous search hit', async () => {
      const a = await sendNow(deps, 'talent@acme.com');
      gmail.receive({
        threadId: a.gmailThreadId!,
        from: 'HR <hr@acme.com>',
        subject: 'Re: Engineering intern',
        body: 'Thanks, we got it',
        at: new Date(clock.getTime() + 60_000),
      });
      gmail.receive({
        threadId: a.gmailThreadId!,
        from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
        subject: 'Delivery Status Notification (Delay)',
        body: 'Delivery incomplete: there was a temporary problem',
        at: new Date(clock.getTime() + 60_000),
      });
      bounce(gmail, a, { failed: 'someone-else@acme.com' });
      // Two mails to one address, and a DSN outside both threads that quotes neither Message-ID.
      const d1 = await sendNow(deps, 'hr@initech.com');
      const d2 = await sendNow(deps, 'hr@initech.com', { subject: 'Second role at Initech' });
      bounce(gmail, d1, { threadId: 't-elsewhere', body: 'Address not found' });
      const r = await detectComposeBounces(deps);
      expect(r.bounced).toHaveLength(0);
      expect(r.ambiguous).toEqual([expect.stringContaining('hr@initech.com')]);
      for (const id of [a.id, d1.id, d2.id]) expect((await row(id)).status).toBe('sent');
    });

    it('search fallback: a DSN outside the thread naming exactly one recipient, or quoting the Message-ID', async () => {
      const a = await sendNow(deps, 'talent@acme.com');
      bounce(gmail, a, { threadId: 't-elsewhere' });
      const d1 = await sendNow(deps, 'hr@initech.com');
      const d2 = await sendNow(deps, 'hr@initech.com', { subject: 'Second role at Initech' });
      bounce(gmail, d2, {
        threadId: 't-other',
        body: `Address not found\n\nMessage-ID: ${d2.messageId}`,
      });
      const r = await detectComposeBounces({
        ...deps,
        policy: { ...policy, backfill: { enabled: false, maxPerDay: 10 } },
      });
      expect(r.bounced.map((b) => [b.to, b.via]).sort()).toEqual([
        ['hr@initech.com', 'search'],
        ['talent@acme.com', 'search'],
      ]);
      expect((await row(d1.id)).status).toBe('sent');
      expect((await row(d2.id)).status).toBe('bounced');
    });

    it('a bounce on a mail with a contact marks the contact bounced and closes the thread', async () => {
      const a = await sendNow(deps, 'jane@acme.com', { toName: 'Jane Doe', company: 'Acme' });
      expect(a.contactId).toBeTruthy();
      bounce(gmail, a);
      await detectComposeBounces(deps);
      expect((await getContact(t.db, a.contactId!))!.status).toBe('bounced');
      expect((await row(a.id)).threadState).toBe('bounced');
    });
  });

  describe('backfill', () => {
    it('promotes the standby mail meant for the bounced domain first, then by rank', async () => {
      const a = await sendNow(deps, 'talent@acme.com');
      const g = await sendNow(deps, 'jobs@globex.com');
      const c = await standby(deps, 'c@one.com', { rank: 2 });
      const forAcme = await standby(deps, 'careers@acme.com', { forDomain: 'acme.com', rank: 9 });
      const first = await standby(deps, 'a@two.com', { rank: 1 });
      bounce(gmail, a);
      const r1 = await detectComposeBounces(deps);
      expect(r1.backfill.outcomes).toEqual([
        expect.objectContaining({ bouncedId: a.id, status: 'scheduled', standbyId: forAcme }),
      ]);
      expect(await row(a.id)).toMatchObject({
        status: 'bounced',
        replacedBy: forAcme,
        replacedByTo: 'careers@acme.com',
      });
      expect(await row(forAcme)).toMatchObject({
        status: 'scheduled',
        replaces: a.id,
        replacesTo: 'talent@acme.com',
        fromAddress: 'asha@gmail.com',
      });
      expect(gmail.drafts.size).toBe(1); // the paced compose path: a Gmail draft with X-Quarry-Send-At

      bounce(gmail, g);
      const r2 = await detectComposeBounces(deps);
      expect(r2.backfill.outcomes).toEqual([
        expect.objectContaining({ bouncedId: g.id, status: 'scheduled', standbyId: first }),
      ]);
      expect((await row(c)).status).toBe('standby');
      expect(await events('compose.backfilled')).toHaveLength(2);
      // Idempotent: nothing more to replace.
      expect((await detectComposeBounces(deps)).backfill.outcomes).toHaveLength(0);
    });

    it('goes from the bounced mail’s account, the same day when the bounce freed capacity', async () => {
      const two = fakeGmail('two@gmail.com');
      const accounts = new GmailAccounts([
        {
          alias: 'user1',
          slot: 1,
          address: 'asha@gmail.com',
          connected: true,
          error: null,
          handle: gmail,
        },
        {
          alias: 'user2',
          slot: 2,
          address: 'two@gmail.com',
          connected: true,
          error: null,
          handle: two,
        },
      ]);
      // user2's day is full (2 of 2) until one of its mails bounces.
      const tight = { ...policy, pacing: { ...policy.pacing, maxPerDay: 2 } };
      const multi: ComposeDeps = {
        ...deps,
        policy: tight,
        gmail: accounts.default()!,
        gmailAccounts: accounts,
      };
      const a = await sendNow(multi, 'talent@acme.com', { from: 'user2' });
      await sendNow(multi, 'jobs@globex.com', { from: 'user2' });
      expect(a.fromAddress).toBe('two@gmail.com');
      const sb = await standby(multi, 'careers@initech.com');
      bounce(two, a);
      const r = await detectComposeBounces(multi);
      expect(r.backfill.outcomes[0]).toMatchObject({ status: 'scheduled', from: 'two@gmail.com' });
      const promoted = await row(sb);
      expect(promoted).toMatchObject({ status: 'scheduled', fromAddress: 'two@gmail.com' });
      expect(ist(promoted.scheduledFor!)).toBe('2026-10-29'); // same day: the bounced mail no longer counts
      expect(two.drafts.size).toBe(1);
      expect(gmail.drafts.size).toBe(0);
      const hhmm = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(promoted.scheduledFor!);
      expect(hhmm >= '09:30' && hhmm <= '18:30').toBe(true);
    });

    it('respects the per-domain cap: a replacement to a company already at 3 today rolls to the next working day', async () => {
      for (const n of ['a', 'b', 'c']) await sendNow(deps, `${n}@acme.com`);
      const g = await sendNow(deps, 'jobs@globex.com');
      const sb = await standby(deps, 'careers@acme.com');
      bounce(gmail, g);
      await detectComposeBounces(deps);
      const promoted = await row(sb);
      expect(promoted.status).toBe('scheduled');
      expect(ist(promoted.scheduledFor!)).toBe('2026-10-30');
    });

    it('a standby mail that now fails a blocking check is skipped and stays in the pool; the next one goes', async () => {
      const a = await sendNow(deps, 'talent@acme.com');
      const stale = await standby(deps, 'hr@initech.com', { rank: 1 });
      const ok = await standby(deps, 'jobs@hooli.com', { rank: 2 });
      // Mailed directly since it joined the pool: sending the standby copy would be a duplicate.
      await sendNow(deps, 'hr@initech.com', { subject: 'Sent by hand' });
      bounce(gmail, a);
      const r = await detectComposeBounces(deps);
      expect(r.backfill.outcomes[0]).toMatchObject({ status: 'scheduled', standbyId: ok });
      expect((await row(stale)).status).toBe('standby');
      expect(await events('compose.standby_skipped')).toEqual([
        expect.objectContaining({ subject_id: stale }),
      ]);
    });

    it('empty pool: an event and one attention item, never a failure', async () => {
      const a = await sendNow(deps, 'talent@acme.com');
      bounce(gmail, a);
      const r = await detectComposeBounces(deps);
      expect(r.backfill.outcomes).toEqual([expect.objectContaining({ status: 'empty' })]);
      expect(await events('compose.backfill_empty')).toHaveLength(1);
      await detectComposeBounces(deps);
      expect(await events('compose.backfill_empty')).toHaveLength(1);
      const attention = await listReviewItems(t.db, { kind: ['attention'] });
      expect(attention).toHaveLength(1);
      // A standby mail added later still fills the slot (within the backfill window).
      const sb = await standby(deps, 'jobs@hooli.com');
      await detectComposeBounces(deps);
      expect(await row(a.id)).toMatchObject({ replacedBy: sb });
    });

    it('dry run only logs what it would do', async () => {
      const a = await sendNow(deps, 'talent@acme.com');
      const sb = await standby(deps, 'jobs@hooli.com');
      bounce(gmail, a);
      const r = await detectComposeBounces({ ...deps, dryRun: true });
      expect(r.backfill.outcomes).toEqual([
        expect.objectContaining({ status: 'dry_run', standbyId: sb }),
      ]);
      expect(await row(sb)).toMatchObject({ status: 'standby', scheduledFor: null });
      expect((await row(a.id)).replacedBy).toBeNull();
      expect(gmail.drafts.size).toBe(0);
      expect(await events('compose.backfilled')).toHaveLength(0);
    });

    it('off unless outreach.backfill.enabled', async () => {
      const a = await sendNow(deps, 'talent@acme.com');
      const sb = await standby(deps, 'jobs@hooli.com');
      bounce(gmail, a);
      const r = await detectComposeBounces({
        ...deps,
        policy: { ...policy, backfill: { enabled: false, maxPerDay: 10 } },
      });
      expect(r.backfill.skipped).toMatch(/enabled/);
      expect((await row(sb)).status).toBe('standby');
    });
  });

  describe('the standby pool', () => {
    it('takes no slot: standby mails do not count toward pacing, and the send tick never sends them', async () => {
      for (const n of ['a', 'b', 'c']) await standby(deps, `${n}@acme.com`);
      const r = await composeSend(deps, {
        form,
        recipients: ['x', 'y', 'z'].map((n) => mail(`${n}@acme.com`)),
        pace: true,
        ignoreWarnings: true,
      });
      expect(r.results.map((x) => x.status)).toEqual(['scheduled', 'scheduled', 'scheduled']);
      const days = (await listSentEmails(t.db, { status: ['scheduled'] })).map((x) =>
        ist(x.scheduledFor!),
      );
      expect(days).toEqual(['2026-10-29', '2026-10-29', '2026-10-29']); // 3 per domain today, standby not counted

      const tick = await runSendTick({
        ...deps,
        now: () => new Date(clock.getTime() + 3 * 3_600_000),
      });
      expect(tick.outcomes).toHaveLength(0);
      expect(await listSentEmails(t.db, { status: ['standby'] })).toHaveLength(3);
      expect(gmail.sent()).toHaveLength(0);
    });

    it('is created approved with the same blocking checks; refuses a send time and a duplicate', async () => {
      const id = await standby(deps, 'jobs@hooli.com', { forDomain: 'hooli.com', rank: 3 });
      const s1 = await row(id);
      expect(s1).toMatchObject({
        status: 'standby',
        standbyForDomain: 'hooli.com',
        standbyRank: 3,
        fromAddress: null,
        scheduledFor: null,
        gmailDraftId: null,
      });
      expect((await getReviewItem(t.db, s1.reviewItemId!))!).toMatchObject({
        kind: 'compose',
        status: 'approved',
        decidedBy: 'human',
      });

      const dup = await composeSend(deps, {
        form,
        recipients: [mail('jobs@hooli.com')],
        standby: true,
        ignoreWarnings: true,
      });
      expect(dup.results[0]!.blocking).toEqual([
        expect.stringMatching(/already in the standby pool/),
      ]);
      const timed = await composeSend(deps, {
        form,
        recipients: [mail('x@hooli.com')],
        standby: true,
        sendAt: '2026-10-30T05:00:00Z',
        ignoreWarnings: true,
      });
      expect(timed.results[0]!.status).toBe('blocked');
      const bad = await composeSend(deps, {
        form,
        recipients: [mail('not-an-address')],
        standby: true,
        ignoreWarnings: true,
      });
      expect(bad.results[0]!.status).toBe('blocked');
    });

    it('removing a standby mail cancels it and withdraws the approval', async () => {
      const id = await standby(deps, 'jobs@hooli.com');
      const out = await cancelScheduled(deps, id);
      expect(out.status).toBe('cancelled');
      expect((await getReviewItem(t.db, out.reviewItemId!))!.status).toBe('cancelled');
      const tick = await runSendTick(deps);
      expect(tick.outcomes).toHaveLength(0);
    });
  });
});
