import { and, asc, eq, sql } from 'drizzle-orm';
import type { DB } from './client.js';
import { companies, outreachSessionCompanies, outreachSessions, reviewItems } from './schema.js';
import type { OutreachSessionRow, OutreachSessionStatus } from './outreach-import-repo.js';

// Storage for drafting a session: one progress row per company (research, resume, failure).

export type SessionCompanyRow = typeof outreachSessionCompanies.$inferSelect;
export type SessionCompanyStatus = SessionCompanyRow['status'];

export interface SessionCompanyProgress extends SessionCompanyRow {
  companyName: string;
  domain: string | null;
  /** Drafts written for this company in this session, whatever their review status. */
  drafts: number;
}

/** One pending row per company of the session; rows that exist (a restart) are kept as they are. */
export async function ensureSessionCompanies(db: DB, sessionId: string, companyIds: string[]): Promise<void> {
  if (!companyIds.length) return;
  await db
    .insert(outreachSessionCompanies)
    .values(companyIds.map((companyId) => ({ sessionId, companyId })))
    .onConflictDoNothing();
}

/** The session's companies in the order they were chosen, with their progress and draft counts. */
export async function listSessionCompanies(db: DB, sessionId: string): Promise<SessionCompanyProgress[]> {
  const rows = await db
    .select({
      row: outreachSessionCompanies,
      companyName: companies.name,
      domain: companies.domain,
      drafts: sql<number>`(select count(*)::int from ${reviewItems} where ${reviewItems.outreachSessionId} = ${outreachSessionCompanies.sessionId} and ${reviewItems.companyId} = ${outreachSessionCompanies.companyId})`,
    })
    .from(outreachSessionCompanies)
    .innerJoin(companies, eq(companies.id, outreachSessionCompanies.companyId))
    .innerJoin(outreachSessions, eq(outreachSessions.id, outreachSessionCompanies.sessionId))
    .where(eq(outreachSessionCompanies.sessionId, sessionId))
    .orderBy(sql`array_position(${outreachSessions.companyIds}, ${outreachSessionCompanies.companyId})`, asc(companies.name));
  return rows.map(({ row, ...rest }) => ({ ...row, ...rest }));
}

export async function updateSessionCompany(
  db: DB,
  sessionId: string,
  companyId: string,
  patch: Partial<Pick<SessionCompanyRow, 'status' | 'research' | 'resumeVariantId' | 'error'>>,
): Promise<void> {
  await db
    .update(outreachSessionCompanies)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(outreachSessionCompanies.sessionId, sessionId), eq(outreachSessionCompanies.companyId, companyId)));
}

export async function listSessionsByStatus(db: DB, status: OutreachSessionStatus): Promise<OutreachSessionRow[]> {
  return db.select().from(outreachSessions).where(eq(outreachSessions.status, status)).orderBy(asc(outreachSessions.createdAt));
}
