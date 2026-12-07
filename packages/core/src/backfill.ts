import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import {
  bounceInfo,
  type BounceInfo,
  type GmailHandle,
  type GmailMessageMeta,
} from '@quarry/plugin-sdk';
import {
  appendEvent,
  bouncedAwaitingBackfill,
  cancelPendingFollowups,
  composeSentSince,
  countBackfillsSince,
  countEvents,
  countEventsSince,
  createReviewItem,
  getContact,
  getReviewItem,
  getState,
  liveMailToAddressSince,
  listStandbyEmails,
  markSentEmailBounced,
  markThread,
  recordEmailBounce,
  releaseLease,
  setApprovedDraftSendAt,
  setState,
  tryLease,
  updateSentEmail,
  type SentEmailRow,
} from '@quarry/db';
import {
  COMPOSE_PURPOSES,
  composeRecipientChecks,
  defaultSenderAddress,
  pacingLoad,
  type ComposeDeps,
  type ComposePurpose,
} from './compose.js';
import { gmailForSender, sendApprovedNow } from './outreach.js';
import {
  domainOf,
  localDate,
  localTimeToUtc,
  pacingPolicyFrom,
  planSendSlots,
  splitBySender,
} from './pacing.js';

// Bounce backfill. A compose mail that bounces ("Address not found") never
// reached anyone, so its slot in the day's sending budget is free again. The
// sweeper finds such bounces in the account that sent the mail and, when
// `outreach.backfill.enabled`, schedules one pre-approved standby mail in its
// place: same account, same pacing rules, every blocking check run again.

const DAY = 86_400_000;
/** Compose mails sent this recently are checked for a bounce. */
const BOUNCE_WINDOW_DAYS = 14;
/** Threads of mails sent this recently are read directly (bounces usually arrive within minutes). */
const THREAD_SCAN_DAYS = 3;
/** A bounce this old without a replacement is no longer backfilled. */
const BACKFILL_WINDOW_DAYS = 3;
/** The DSN search re-reads this much before its cursor (a mail can reconcile to `sent` after its DSN arrived). */
const CURSOR_OVERLAP_MS = 2 * DAY;
const STATE_CURSOR = 'compose.bounces.cursor';
const LEASE = 'compose.bounces';
/** DSN senders searched per account. */
const DSN_SEARCHES = ['from:mailer-daemon', 'from:postmaster'];

export interface DetectedBounce {
  sentEmailId: string;
  to: string;
  from: string | null;
  reason: string;
  via: 'thread' | 'search';
}

export interface BackfillOutcome {
  bouncedId: string;
  bouncedTo: string;
  from: string | null;
  status: 'scheduled' | 'dry_run' | 'empty' | 'capped' | 'no_candidate' | 'failed' | 'no_account';
  standbyId?: string;
  standbyTo?: string;
  at?: string;
  reason?: string;
}

export interface DetectBouncesResult {
  skipped?: string;
  checked: number;
  bounced: DetectedBounce[];
  /** Matches that were not clear enough to act on (never marked). */
  ambiguous: string[];
  errors: string[];
  backfill: { skipped?: string; outcomes: BackfillOutcome[] };
}

/**
 * Find bounces of compose mails sent in the last 14 days and mark them; then
 * backfill. Safe to run any time: rows already bounced are not scanned again,
 * a row is marked once (sent -> bounced), and each bounce is replaced at most once.
 */
export async function detectComposeBounces(deps: ComposeDeps): Promise<DetectBouncesResult> {
  const out: DetectBouncesResult = {
    checked: 0,
    bounced: [],
    ambiguous: [],
    errors: [],
    backfill: { outcomes: [] },
  };
  const owner = randomUUID();
  if (!(await tryLease(deps.db, LEASE, owner, 30 * 60_000)))
    return { ...out, skipped: 'another bounce check is running' };
  try {
    await detect(deps, out);
    out.backfill = await backfillBounced(deps);
    return out;
  } finally {
    await releaseLease(deps.db, LEASE, owner);
  }
}

async function detect(deps: ComposeDeps, out: DetectBouncesResult): Promise<void> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const rows = await composeSentSince(db, new Date(now.getTime() - BOUNCE_WINDOW_DAYS * DAY));
  out.checked = rows.length;
  if (!rows.length) return;

  // Group by the account that sent each mail: its bounce lands in that mailbox only.
  const byAccount = new Map<GmailHandle, SentEmailRow[]>();
  for (const r of rows) {
    const g = gmailForSender(deps, r.fromAddress);
    if (!g) {
      out.errors.push(
        `${r.toAddress}: the Gmail account ${r.fromAddress ?? '(default)'} it went from is not connected`,
      );
      continue;
    }
    byAccount.set(g, [...(byAccount.get(g) ?? []), r]);
  }

  const cursors = (await getState<Record<string, string>>(db, STATE_CURSOR)) ?? {};
  for (const [g, list] of byAccount) {
    const open = new Map(list.map((r) => [r.id, r]));
    const mark = async (
      r: SentEmailRow,
      m: GmailMessageMeta,
      info: BounceInfo,
      via: 'thread' | 'search',
    ) => {
      open.delete(r.id);
      if (await applyBounce(deps, r, m, info))
        out.bounced.push({
          sentEmailId: r.id,
          to: r.toAddress,
          from: r.fromAddress,
          reason: info.reason,
          via,
        });
    };
    try {
      // 1) The mail's own thread: Gmail files the DSN there.
      if (g.threadMessages) {
        const recent = list.filter(
          (r) =>
            r.gmailThreadId &&
            r.sentAt &&
            r.sentAt.getTime() >= now.getTime() - THREAD_SCAN_DAYS * DAY,
        );
        for (const r of recent) {
          for (const m of await g.threadMessages(r.gmailThreadId!)) {
            const info = dsnFor(m, r);
            if (info) {
              await mark(r, m, info, 'thread');
              break;
            }
          }
        }
      }
      // 2) DSNs since the cursor: in a known thread, or naming exactly one recipient we mailed.
      if (open.size && g.search && g.getMessage) {
        const key = g.address.toLowerCase();
        const floor = now.getTime() - BOUNCE_WINDOW_DAYS * DAY;
        const since = Math.max(
          floor,
          cursors[key] ? new Date(cursors[key]).getTime() - CURSOR_OVERLAP_MS : floor,
        );
        const after = Math.floor(since / 1000);
        const seen = new Set<string>();
        for (const q of DSN_SEARCHES) {
          for (const ref of await g.search(`${q} after:${after}`, 100)) {
            if (seen.has(ref.id) || !open.size) continue;
            seen.add(ref.id);
            const inThread = [...open.values()].find(
              (r) => r.gmailThreadId && r.gmailThreadId === ref.threadId,
            );
            const m = await g.getMessage(ref.id);
            if (inThread) {
              const info = dsnFor(m, inThread);
              if (info) await mark(inThread, m, info, 'search');
              continue;
            }
            const info = bounceInfo(m);
            if (!info) continue;
            if (!info.failedRecipients.length) continue; // nothing to match on: never guess
            for (const addr of info.failedRecipients) {
              const candidates = [...open.values()].filter(
                (r) =>
                  r.toAddress.toLowerCase() === addr &&
                  r.sentAt &&
                  r.sentAt.getTime() <= m.internalDate.getTime() + 60_000,
              );
              let pick = candidates.length === 1 ? candidates[0]! : null;
              if (candidates.length > 1 && g.getMessageBody) {
                // Several mails to one address: the DSN quotes the original Message-ID.
                const body = await g.getMessageBody(ref.id);
                const text = `${body.text ?? ''}\n${body.html ?? ''}`;
                const byId = candidates.filter((r) => r.messageId && text.includes(r.messageId));
                pick = byId.length === 1 ? byId[0]! : null;
              }
              if (pick) await mark(pick, m, info, 'search');
              else if (candidates.length > 1)
                out.ambiguous.push(
                  `${addr}: a bounce matches ${candidates.length} mails; not marked`,
                );
            }
          }
        }
        cursors[key] = now.toISOString();
      }
    } catch (err) {
      out.errors.push(`${g.address}: ${(err as Error).message}`);
    }
  }
  await setState(db, STATE_CURSOR, cursors);
}

/**
 * The bounce info when `m` is a permanent-failure DSN for row `r` (same thread):
 * it must not be our own message, must come after the send, and must name r's
 * recipient (or name nobody, which in r's own thread can only mean r).
 */
function dsnFor(m: GmailMessageMeta, r: SentEmailRow): BounceInfo | null {
  if (m.labelIds.includes('SENT') || m.labelIds.includes('DRAFT')) return null;
  if (r.sentAt && m.internalDate.getTime() < r.sentAt.getTime() - 60_000) return null;
  const info = bounceInfo(m);
  if (!info) return null;
  if (info.failedRecipients.length && !info.failedRecipients.includes(r.toAddress.toLowerCase()))
    return null;
  return info;
}

/** sent -> bounced, the event, and the contact / thread like the outreach tracker does. False when already done. */
async function applyBounce(
  deps: ComposeDeps,
  r: SentEmailRow,
  m: GmailMessageMeta,
  info: BounceInfo,
): Promise<boolean> {
  const { db } = deps;
  const row = await markSentEmailBounced(db, r.id, m.internalDate, info.reason);
  if (!row) return false;
  let contactMarked = false;
  if (r.threadId) {
    // The outreach tracker may have handled this DSN already (thread no longer `sent`): then the contact is done too.
    const t = await markThread(db, r.threadId, 'bounced', m.internalDate);
    if (t) {
      await cancelPendingFollowups(db, t.id, 'cancelled: bounce');
      if (r.contactId) {
        await recordEmailBounce(db, r.contactId, r.toAddress);
        contactMarked = true;
      }
    }
  } else if (r.contactId) {
    const c = await getContact(db, r.contactId);
    if (c && !c.bouncedEmails.includes(r.toAddress.toLowerCase())) {
      await recordEmailBounce(db, r.contactId, r.toAddress);
      contactMarked = true;
    }
  }
  await appendEvent(db, {
    kind: 'compose.bounced',
    subjectType: 'sent_email',
    subjectId: r.id,
    payload: {
      to: r.toAddress,
      from: r.fromAddress,
      reason: info.reason,
      gmailMessageId: m.id,
      contactMarked,
    },
  });
  deps.log.info({ sentEmailId: r.id, reason: info.reason }, 'compose mail bounced');
  return true;
}

// ---------------------------------------------------------------------------
// Backfill
// ---------------------------------------------------------------------------

/**
 * For each bounced compose mail (last 3 days) that nothing replaced yet,
 * schedule one standby mail from the same account. Dry run: only logs.
 */
export async function backfillBounced(
  deps: ComposeDeps,
): Promise<{ skipped?: string; outcomes: BackfillOutcome[] }> {
  const cfg = deps.policy.backfill;
  if (!cfg.enabled) return { skipped: 'outreach.backfill.enabled is false', outcomes: [] };
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const tz = deps.policy.pacing.timezone;
  const dayStart = localTimeToUtc(localDate(now, tz), '00:00', tz);
  const outcomes: BackfillOutcome[] = [];
  const fallback = defaultSenderAddress(deps);

  for (const b of await bouncedAwaitingBackfill(
    db,
    new Date(now.getTime() - BACKFILL_WINDOW_DAYS * DAY),
  )) {
    const from = b.fromAddress ?? fallback;
    const base = { bouncedId: b.id, bouncedTo: b.toAddress, from };
    const gmail = gmailForSender(deps, b.fromAddress);
    if (!gmail && !deps.dryRun) {
      outcomes.push({
        ...base,
        status: 'no_account',
        reason: `the Gmail account ${from ?? '(default)'} is not connected`,
      });
      continue;
    }
    if ((await countBackfillsSince(db, from, dayStart)) >= cfg.maxPerDay) {
      outcomes.push({
        ...base,
        status: 'capped',
        reason: `${cfg.maxPerDay} backfills already today from ${from ?? 'the default account'}`,
      });
      continue;
    }
    const pool = (await listStandbyEmails(db, { domain: domainOf(b.toAddress) })).filter(
      (s) => !s.fromAddress || (from && s.fromAddress.toLowerCase() === from.toLowerCase()),
    );
    if (!pool.length) {
      outcomes.push({ ...base, status: 'empty' });
      await noteEmptyPool(deps, b, from, dayStart);
      continue;
    }
    outcomes.push(await promoteOne(deps, b, from, gmail, pool, now, dayStart));
  }
  return { outcomes };
}

async function promoteOne(
  deps: ComposeDeps,
  b: SentEmailRow,
  from: string | null,
  gmail: GmailHandle | undefined,
  pool: SentEmailRow[],
  now: Date,
  dayStart: Date,
): Promise<BackfillOutcome> {
  const { db } = deps;
  const base = { bouncedId: b.id, bouncedTo: b.toAddress, from };
  // Everything already sent / scheduled counts (the bounced mail no longer does: it is not `sent` any more).
  const load = splitBySender(await pacingLoad(db, now), from, defaultSenderAddress(deps));
  const reasons: string[] = [];
  for (const s of pool) {
    const problems = await standbyProblems(deps, s, now);
    let slot: Date | null = null;
    if (!problems.length) {
      const plan = planSendSlots({
        mails: [{ to: s.toAddress }],
        now,
        policy: pacingPolicyFrom(deps.policy),
        ...load,
        ...(deps.random ? { random: deps.random } : {}),
      });
      slot = plan.slots[0]?.at ?? null;
      if (!slot)
        problems.push(
          `no send slot within ${deps.policy.pacing.maxDaysAhead} days: ${plan.slots[0]?.reason ?? 'pacing limits reached'}`,
        );
    }
    if (problems.length) {
      reasons.push(`${s.toAddress}: ${problems.join('; ')}`);
      // Left in the pool; one warning a day per standby mail.
      if (!(await countEventsSince(db, 'compose.standby_skipped', dayStart, s.id))) {
        await appendEvent(db, {
          kind: 'compose.standby_skipped',
          subjectType: 'sent_email',
          subjectId: s.id,
          payload: { to: s.toAddress, bouncedId: b.id, problems },
        });
      }
      continue;
    }
    const at = slot!.toISOString();
    if (deps.dryRun) {
      deps.log.info(
        { bouncedId: b.id, standbyId: s.id, from, at },
        'backfill (dry run): would schedule a standby mail in the bounced slot',
      );
      return { ...base, status: 'dry_run', standbyId: s.id, standbyTo: s.toAddress, at };
    }
    // The paced compose path: set the slot on the approved draft, then the same send (a Gmail draft + X-Quarry-Send-At).
    const item = await setApprovedDraftSendAt(db, s.reviewItemId!, at);
    if (!item) {
      reasons.push(`${s.toAddress}: its review item is no longer approved`);
      continue;
    }
    await updateSentEmail(db, s.id, {
      status: 'queued',
      scheduledFor: slot,
      fromAddress: from,
      replaces: b.id,
    });
    let ok = false;
    let error: string | undefined;
    try {
      const r = await sendApprovedNow({ ...deps, ...(gmail ? { gmail } : {}) }, item.id);
      ok = r.ok;
      error = r.error;
    } catch (err) {
      error = (err as Error).message;
      // Thrown before the send started: never leave the row queued.
      await updateSentEmail(db, s.id, { status: 'failed', error });
    }
    if (!ok) {
      await appendEvent(db, {
        kind: 'compose.backfill_failed',
        subjectType: 'sent_email',
        subjectId: b.id,
        payload: { from, standbyId: s.id, to: s.toAddress, error: error ?? null },
      });
      return {
        ...base,
        status: 'failed',
        standbyId: s.id,
        standbyTo: s.toAddress,
        reason: error ?? 'send failed',
      };
    }
    await updateSentEmail(db, b.id, { replacedBy: s.id });
    await appendEvent(db, {
      kind: 'compose.backfilled',
      subjectType: 'sent_email',
      subjectId: b.id,
      payload: { from, standbyId: s.id, to: s.toAddress, bouncedTo: b.toAddress, at },
    });
    return { ...base, status: 'scheduled', standbyId: s.id, standbyTo: s.toAddress, at };
  }
  return { ...base, status: 'no_candidate', reason: reasons.join(' | ') || 'no standby mail fits' };
}

/** The blocking checks again at promotion time (things may have changed since the mail joined the pool). */
async function standbyProblems(deps: ComposeDeps, s: SentEmailRow, now: Date): Promise<string[]> {
  const { db } = deps;
  const item = s.reviewItemId ? await getReviewItem(db, s.reviewItemId) : null;
  if (!item || item.status !== 'approved')
    return [`its review item is ${item?.status ?? 'missing'}, not approved`];
  const form = ((s.input ?? {}) as { form?: { purpose?: string; role?: string } }).form ?? {};
  const purpose = (COMPOSE_PURPOSES as readonly string[]).includes(form.purpose ?? '')
    ? (form.purpose as ComposePurpose)
    : 'intro';
  const draft = item.draft as { attachments?: Array<{ filename: string; path?: string }> };
  const attachments = draft.attachments ?? [];
  const c = await composeRecipientChecks(
    deps,
    {
      to: s.toAddress,
      subject: s.subject,
      body: s.body,
      attachmentCount: attachments.length,
      purpose,
      role: form.role,
    },
    now,
    { excludeItemId: item.id },
  );
  const problems = [...c.blocking];
  const later = await liveMailToAddressSince(db, s.toAddress, s.createdAt, s.id);
  if (later) problems.push(`${s.toAddress} was already mailed after this standby mail was added`);
  for (const a of attachments)
    if (!a.path || !(await stat(a.path).catch(() => null)))
      problems.push(`attachment ${a.filename} is no longer on disk`);
  return problems;
}

/** Pool empty: one event per bounced mail, one attention item a day. Never throws the sweep. */
async function noteEmptyPool(
  deps: ComposeDeps,
  b: SentEmailRow,
  from: string | null,
  dayStart: Date,
): Promise<void> {
  const { db } = deps;
  if (await countEvents(db, 'compose.backfill_empty', b.id)) return;
  const firstToday = !(await countEventsSince(db, 'compose.backfill_empty', dayStart));
  await appendEvent(db, {
    kind: 'compose.backfill_empty',
    subjectType: 'sent_email',
    subjectId: b.id,
    payload: { from, to: b.toAddress },
  });
  if (firstToday && !deps.dryRun) {
    await createReviewItem(db, {
      kind: 'attention',
      pluginId: 'compose-backfill',
      jobId: null,
      contactId: null,
      companyId: null,
      draft: {
        title: 'A mail bounced and the standby pool is empty',
        message: `The mail to ${b.toAddress}${from ? ` from ${from}` : ''} bounced (${b.bounceReason ?? 'bounced'}), and no standby mail could take its slot. Add some with \`quarry standby add\` or Compose → Add to standby. Approve to dismiss.`,
        reason: 'backfill_empty',
        url: null,
      },
    });
  }
}
