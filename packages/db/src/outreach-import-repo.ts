import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from './client.js';
import { companies, contacts, outreachSessions, outreachThreads, sentEmails } from './schema.js';
import type { ContactRow } from './contacts-repo.js';

// Storage for the outreach import: who was already emailed, import-safe upserts
// (never overwrite what the user entered with blanks) and drafting sessions.

export type OutreachSessionRow = typeof outreachSessions.$inferSelect;
export type OutreachSessionStatus = OutreachSessionRow['status'];

export interface ContactHistory {
  /** When the first mail to this address went out (or was queued). */
  at: Date;
  /** Sending address of that first mail; null when the log row has none (legacy rows: the default account). */
  fromAddress: string | null;
}

/** Mail that counts as "already contacted": sent, scheduled or queued (dry runs, bounces and cancellations never reached anyone). */
const CONTACTING_STATUSES = ['sent', 'scheduled', 'queued'] as const;

/**
 * The first live mail to each address (lower-cased keys): from `sent_emails`, else from
 * the outreach threads of a contact with that address (no sender is recorded there).
 */
export async function contactHistoryByEmail(db: DB, emails: string[]): Promise<Map<string, ContactHistory>> {
  const out = new Map<string, ContactHistory>();
  if (!emails.length) return out;
  const lowered = [...new Set(emails.map((e) => e.toLowerCase()))];
  const sentAt = sql<Date>`coalesce(${sentEmails.sentAt}, ${sentEmails.createdAt})`;
  const mails = await db
    .select({ to: sql<string>`lower(${sentEmails.toAddress})`, at: sentAt, fromAddress: sentEmails.fromAddress })
    .from(sentEmails)
    .where(and(inArray(sentEmails.status, [...CONTACTING_STATUSES]), inArray(sql`lower(${sentEmails.toAddress})`, lowered)))
    .orderBy(asc(sentAt));
  for (const m of mails) if (!out.has(m.to)) out.set(m.to, { at: new Date(m.at), fromAddress: m.fromAddress });
  const threads = await db
    .select({ email: sql<string>`lower(${contacts.email})`, at: outreachThreads.sentAt })
    .from(outreachThreads)
    .innerJoin(contacts, eq(contacts.id, outreachThreads.contactId))
    .where(and(eq(outreachThreads.channel, 'email'), inArray(sql`lower(${contacts.email})`, lowered)))
    .orderBy(asc(outreachThreads.sentAt));
  for (const t of threads) if (!out.has(t.email)) out.set(t.email, { at: t.at, fromAddress: null });
  return out;
}

/** Record the import on a company: fill an empty domain and add the import tag (once). */
export async function touchImportedCompany(db: DB, id: string, f: { domain: string | null; tag: string }): Promise<void> {
  await db
    .update(companies)
    .set({
      domain: sql`coalesce(${companies.domain}, ${f.domain})`,
      tags: sql`case when ${f.tag} = any(${companies.tags}) then ${companies.tags} else array_append(${companies.tags}, ${f.tag}) end`,
      updatedAt: new Date(),
    })
    .where(eq(companies.id, id));
}

export interface ImportedContactInput {
  companyId: string;
  name: string;
  email: string;
  role: string | null;
  notes: string | null;
  importId: string;
}

export type ImportedContactResult =
  | { outcome: 'created' | 'updated'; contact: ContactRow }
  /** Another person with this name already sits at the company under a different address. */
  | { outcome: 'conflict'; existing: ContactRow };

/**
 * Add a contact by email. An existing contact with this address (any company) is
 * only completed: blank role / notes are filled, nothing else changes. A same-name
 * contact at the company without an address adopts it; one with a different
 * address is a conflict, never overwritten.
 */
export async function importContact(db: DB, c: ImportedContactInput): Promise<ImportedContactResult> {
  const email = c.email.trim().toLowerCase();
  return db.transaction(async (tx) => {
    const [byEmail] = await tx.select().from(contacts).where(sql`lower(${contacts.email}) = ${email}`).limit(1);
    const sameName = byEmail
      ? undefined
      : (await tx.select().from(contacts).where(and(eq(contacts.companyId, c.companyId), sql`lower(${contacts.name}) = lower(${c.name})`, sql`${contacts.linkedinUrl} is null`)))[0];
    if (sameName?.email) return { outcome: 'conflict', existing: sameName };
    const existing = byEmail ?? sameName;
    if (!existing) {
      const [row] = await tx
        .insert(contacts)
        .values({ companyId: c.companyId, name: c.name, role: c.role, notes: c.notes, email, emailConfidence: 1, emailSource: 'manual', source: 'outreach_import', importId: c.importId })
        .returning();
      return { outcome: 'created', contact: row! };
    }
    const [row] = await tx
      .update(contacts)
      .set({
        role: sql`coalesce(${contacts.role}, ${c.role})`,
        notes: sql`coalesce(${contacts.notes}, ${c.notes})`,
        ...(byEmail ? {} : { email, emailConfidence: 1, emailSource: 'manual' }),
        importId: c.importId,
        updatedAt: new Date(),
      })
      .where(eq(contacts.id, existing.id))
      .returning();
    return { outcome: 'updated', contact: row! };
  });
}

export interface ImportContactRow extends ContactRow {
  companyName: string;
}

/** Contacts the import last touched, optionally limited to some companies. */
export async function contactsOfImport(db: DB, importId: string, companyIds?: string[]): Promise<ImportContactRow[]> {
  const rows = await db
    .select({ c: contacts, companyName: companies.name })
    .from(contacts)
    .innerJoin(companies, eq(companies.id, contacts.companyId))
    .where(and(eq(contacts.importId, importId), companyIds ? inArray(contacts.companyId, companyIds) : undefined))
    .orderBy(asc(companies.name), asc(contacts.name));
  return rows.map((r) => ({ ...r.c, companyName: r.companyName }));
}

export async function createOutreachSession(db: DB, s: { importId: string; sendingAccount: string; companyIds: string[] }): Promise<OutreachSessionRow> {
  const [row] = await db.insert(outreachSessions).values(s).returning();
  return row!;
}

export async function getOutreachSession(db: DB, id: string): Promise<OutreachSessionRow | null> {
  const [row] = await db.select().from(outreachSessions).where(eq(outreachSessions.id, id));
  return row ?? null;
}

/** Move a session `from` → `to` in one statement; null when it was not in `from`. */
export async function transitionOutreachSession(db: DB, id: string, from: OutreachSessionStatus, to: OutreachSessionStatus): Promise<OutreachSessionRow | null> {
  const [row] = await db
    .update(outreachSessions)
    .set({ status: to })
    .where(and(eq(outreachSessions.id, id), eq(outreachSessions.status, from)))
    .returning();
  return row ?? null;
}
