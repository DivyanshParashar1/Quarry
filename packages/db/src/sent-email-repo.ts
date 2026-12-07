import { and, asc, desc, eq, gte, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { DB } from './client.js';
import { companies, contacts, events, outreachThreads, sentEmails } from './schema.js';

// Phase 24: the sent-mail log. Written by the core on every send outcome.

export type SentEmailRow = typeof sentEmails.$inferSelect;
export type SentEmailStatus = SentEmailRow['status'];
export type NewSentEmail = typeof sentEmails.$inferInsert;

export interface SentEmailAttachment {
  filename: string;
  contentType: string;
  size?: number;
  sha256?: string;
  /** The kept copy on disk. */
  path?: string;
}

/** Insert, or replace the row for the same review item (a scheduled mail that was later sent). */
export async function recordSentEmail(db: DB, r: NewSentEmail): Promise<SentEmailRow> {
  if (!r.reviewItemId) {
    const [row] = await db.insert(sentEmails).values(r).returning();
    return row!;
  }
  // Only the fields given: a later outcome must not wipe the compose input saved when it was queued.
  const set = Object.fromEntries(Object.entries(r).filter(([k, v]) => v !== undefined && k !== 'reviewItemId' && k !== 'createdAt'));
  const [row] = await db
    .insert(sentEmails)
    .values(r)
    .onConflictDoUpdate({ target: sentEmails.reviewItemId, set: { ...set, updatedAt: new Date() } })
    .returning();
  return row!;
}

export async function updateSentEmail(
  db: DB,
  id: string,
  patch: Partial<
    Pick<
      SentEmailRow,
      | 'status'
      | 'gmailId'
      | 'gmailThreadId'
      | 'gmailDraftId'
      | 'threadId'
      | 'sentAt'
      | 'error'
      | 'contactId'
      | 'companyId'
      | 'fromAddress'
      | 'scheduledFor'
      | 'bouncedAt'
      | 'bounceReason'
      | 'replacedBy'
      | 'replaces'
    >
  >,
): Promise<SentEmailRow | null> {
  const [row] = await db.update(sentEmails).set({ ...patch, updatedAt: new Date() }).where(eq(sentEmails.id, id)).returning();
  return row ?? null;
}

export async function getSentEmail(db: DB, id: string): Promise<SentEmailListRow | null> {
  const [r] = await listSentEmails(db, { ids: [id], limit: 1 });
  return r ?? null;
}

export async function sentEmailForReviewItem(db: DB, reviewItemId: string): Promise<SentEmailRow | null> {
  const [r] = await db.select().from(sentEmails).where(eq(sentEmails.reviewItemId, reviewItemId));
  return r ?? null;
}

export interface SentEmailListRow extends SentEmailRow {
  contactName: string | null;
  companyName: string | null;
  /** From the outreach thread, when there is one: sent | replied | bounced | closed. */
  threadState: string | null;
  repliedAt: Date | null;
  /** Bounce backfill: the recipient of the standby mail that replaced this one / of the bounced mail this one replaced. */
  replacedByTo: string | null;
  replacesTo: string | null;
}

export async function listSentEmails(
  db: DB,
  f: { status?: SentEmailStatus[]; source?: string[]; q?: string; ids?: string[]; from?: string; limit?: number; offset?: number } = {},
): Promise<SentEmailListRow[]> {
  const conds: SQL[] = [];
  // The sending Gmail account, exact address, case-insensitive.
  if (f.from?.trim()) conds.push(sql`lower(${sentEmails.fromAddress}) = lower(${f.from.trim()})`);
  if (f.status?.length) conds.push(inArray(sentEmails.status, f.status));
  if (f.source?.length) conds.push(inArray(sentEmails.source, f.source));
  if (f.ids?.length) conds.push(inArray(sentEmails.id, f.ids));
  if (f.q?.trim()) {
    const like = `%${f.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(sentEmails.toAddress, like), ilike(sentEmails.toName, like), ilike(sentEmails.subject, like), ilike(sentEmails.body, like))!);
  }
  const rows = await db
    .select({
      s: sentEmails,
      contactName: contacts.name,
      companyName: companies.name,
      threadState: outreachThreads.state,
      repliedAt: outreachThreads.repliedAt,
      replacedByTo: sql<string | null>`(select r.to_address from sent_emails r where r.id = ${sentEmails.replacedBy})`,
      replacesTo: sql<string | null>`(select r.to_address from sent_emails r where r.id = ${sentEmails.replaces})`,
    })
    .from(sentEmails)
    .leftJoin(contacts, eq(contacts.id, sentEmails.contactId))
    .leftJoin(companies, eq(companies.id, sentEmails.companyId))
    .leftJoin(outreachThreads, eq(outreachThreads.id, sentEmails.threadId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(sql`coalesce(${sentEmails.sentAt}, ${sentEmails.scheduledFor}, ${sentEmails.createdAt})`))
    .limit(f.limit ?? 100)
    .offset(f.offset ?? 0);
  return rows.map(({ s, ...rest }) => ({ ...s, ...rest }));
}

export async function sentEmailCounts(db: DB): Promise<Record<SentEmailStatus, number>> {
  const rows = await db.select({ status: sentEmails.status, n: sql<number>`count(*)::int` }).from(sentEmails).groupBy(sentEmails.status);
  const out = { queued: 0, sent: 0, dry_run: 0, scheduled: 0, cancelled: 0, failed: 0, bounced: 0, standby: 0 };
  for (const r of rows) out[r.status] = r.n;
  return out;
}

/** The most recently used contact with this address (case-insensitive). */
export async function findContactByEmail(db: DB, email: string): Promise<typeof contacts.$inferSelect | null> {
  const [r] = await db
    .select()
    .from(contacts)
    .where(sql`lower(${contacts.email}) = lower(${email})`)
    .orderBy(desc(contacts.updatedAt))
    .limit(1);
  return r ?? null;
}

// ---------------------------------------------------------------------------
// Bounce backfill: bounced compose mails and the standby pool
// ---------------------------------------------------------------------------

/** Compose mails that went out since `since` and are not known to have bounced: what bounce detection scans. */
export async function composeSentSince(db: DB, since: Date, limit = 500): Promise<SentEmailRow[]> {
  return db
    .select()
    .from(sentEmails)
    .where(and(eq(sentEmails.source, 'compose'), eq(sentEmails.status, 'sent'), isNull(sentEmails.bouncedAt), gte(sentEmails.sentAt, since)))
    .orderBy(desc(sentEmails.sentAt))
    .limit(limit);
}

/** sent -> bounced, once (null when the row is no longer `sent`). */
export async function markSentEmailBounced(db: DB, id: string, at: Date, reason: string): Promise<SentEmailRow | null> {
  const [row] = await db
    .update(sentEmails)
    .set({ status: 'bounced', bouncedAt: at, bounceReason: reason.slice(0, 200), updatedAt: new Date() })
    .where(and(eq(sentEmails.id, id), eq(sentEmails.status, 'sent')))
    .returning();
  return row ?? null;
}

/** Bounced compose mails since `since` that no standby mail has replaced yet, oldest first. */
export async function bouncedAwaitingBackfill(db: DB, since: Date, limit = 100): Promise<SentEmailRow[]> {
  return db
    .select()
    .from(sentEmails)
    .where(and(eq(sentEmails.source, 'compose'), eq(sentEmails.status, 'bounced'), isNull(sentEmails.replacedBy), gte(sentEmails.bouncedAt, since)))
    .orderBy(asc(sentEmails.bouncedAt))
    .limit(limit);
}

/**
 * The standby pool in promotion order: mails meant for `domain` first (when
 * given), then by rank (no rank last), then oldest first.
 */
export async function listStandbyEmails(db: DB, opts: { domain?: string | null; limit?: number } = {}): Promise<SentEmailRow[]> {
  const domain = opts.domain?.trim().toLowerCase() || null;
  return db
    .select()
    .from(sentEmails)
    .where(eq(sentEmails.status, 'standby'))
    .orderBy(
      ...(domain ? [sql`case when lower(${sentEmails.standbyForDomain}) = ${domain} then 0 else 1 end`] : []),
      sql`${sentEmails.standbyRank} asc nulls last`,
      asc(sentEmails.createdAt),
    )
    .limit(opts.limit ?? 500);
}

/** True when a mail to this address is on record as bounced (any source). */
export async function addressBounced(db: DB, address: string): Promise<boolean> {
  const [r] = await db
    .select({ id: sentEmails.id })
    .from(sentEmails)
    .where(and(eq(sentEmails.status, 'bounced'), sql`lower(${sentEmails.toAddress}) = lower(${address})`))
    .limit(1);
  return !!r;
}

/** Live mail (queued / scheduled / sent) to this address created after `since`, other than `excludeId`. */
export async function liveMailToAddressSince(db: DB, address: string, since: Date, excludeId?: string): Promise<SentEmailRow | null> {
  const [r] = await db
    .select()
    .from(sentEmails)
    .where(
      and(
        inArray(sentEmails.status, ['queued', 'scheduled', 'sent']),
        sql`lower(${sentEmails.toAddress}) = lower(${address})`,
        gte(sentEmails.createdAt, since),
        excludeId ? sql`${sentEmails.id} <> ${excludeId}` : undefined,
      ),
    )
    .limit(1);
  return r ?? null;
}

/** Backfills done since `since` from one sending account (the per-day cap), counted from `compose.backfilled` events. */
export async function countBackfillsSince(db: DB, fromAddress: string | null, since: Date): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(events)
    .where(
      and(
        eq(events.kind, 'compose.backfilled'),
        gte(events.createdAt, since),
        fromAddress ? sql`lower(${events.payload}->>'from') = lower(${fromAddress})` : sql`${events.payload}->>'from' is null`,
      ),
    );
  return r!.n;
}

/** Events of `kind` about `subjectId` since `since` (dedupe for once-per-day notices). */
export async function countEventsSince(db: DB, kind: string, since: Date, subjectId?: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(events)
    .where(and(eq(events.kind, kind), gte(events.createdAt, since), subjectId ? eq(events.subjectId, subjectId) : undefined));
  return r!.n;
}
