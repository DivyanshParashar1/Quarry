import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from './client.js';
import { companies, dismissedJobs, jobs, rawPostings } from './schema.js';

// Phase 25: the India-only scope. Jobs outside India are never stored; `unclear` ones (remote, no country) wait for
// the user, who either keeps them (scope `india`, decided by `user`) or drops them (deleted and remembered here).

/** Fingerprints the user dropped; ingest skips them. */
export async function listDismissedFingerprints(db: DB): Promise<Set<string>> {
  const rows = await db.select({ f: dismissedJobs.fingerprint }).from(dismissedJobs);
  return new Set(rows.map((r) => r.f));
}

/** Keep an unclear job (it then flows like any India job) or drop it for good. */
export async function decideJobScope(db: DB, jobId: string, decision: 'india' | 'drop'): Promise<'kept' | 'dropped' | null> {
  return db.transaction(async (tx) => {
    const [j] = await tx
      .select({ id: jobs.id, title: jobs.title, locations: jobs.locations, fingerprint: jobs.fingerprint, company: companies.name })
      .from(jobs)
      .innerJoin(companies, eq(companies.id, jobs.companyId))
      .where(eq(jobs.id, jobId));
    if (!j) return null;
    if (decision === 'india') {
      await tx.update(jobs).set({ locationScope: 'india', scopeDecidedBy: 'user' }).where(eq(jobs.id, jobId));
      return 'kept';
    }
    await tx
      .insert(dismissedJobs)
      .values({ fingerprint: j.fingerprint, company: j.company, title: j.title, locations: j.locations })
      .onConflictDoNothing();
    await tx.delete(rawPostings).where(eq(rawPostings.canonicalJobId, jobId));
    await tx.delete(jobs).where(eq(jobs.id, jobId));
    return 'dropped';
  });
}

export interface ScopeJobRow {
  id: string;
  companyId: string;
  locations: string[];
  remotePolicy: string | null;
  scopeDecidedBy: string | null;
  /** True when a raw posting came from a manual add. */
  manual: boolean;
}

/** Every stored job, with what the classifier needs. */
export async function listJobsForScope(db: DB): Promise<ScopeJobRow[]> {
  return db
    .select({
      id: jobs.id,
      companyId: jobs.companyId,
      locations: jobs.locations,
      remotePolicy: jobs.remotePolicy,
      scopeDecidedBy: jobs.scopeDecidedBy,
      manual: sql<boolean>`exists (select 1 from ${rawPostings} r where r.canonical_job_id = "jobs"."id" and r.source_plugin = 'manual')`,
    })
    .from(jobs)
    .orderBy(asc(jobs.id));
}

/** Apply a classification: delete `outside` jobs (and their raw postings), set the rest. */
export async function applyJobScopes(
  db: DB,
  s: { outside: string[]; unclear: string[]; india: string[]; manual: string[] },
): Promise<void> {
  const chunks = <T>(a: T[], n = 1000) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
  await db.transaction(async (tx) => {
    for (const ids of chunks(s.outside)) {
      await tx.delete(rawPostings).where(inArray(rawPostings.canonicalJobId, ids));
      await tx.delete(jobs).where(inArray(jobs.id, ids));
    }
    for (const ids of chunks(s.unclear)) await tx.update(jobs).set({ locationScope: 'unclear' }).where(inArray(jobs.id, ids));
    for (const ids of chunks(s.india)) await tx.update(jobs).set({ locationScope: 'india' }).where(inArray(jobs.id, ids));
    for (const ids of chunks(s.manual)) {
      await tx.update(jobs).set({ locationScope: 'india', scopeDecidedBy: 'manual' }).where(inArray(jobs.id, ids));
    }
  });
}

export async function deleteCompanies(db: DB, ids: string[]): Promise<void> {
  if (ids.length) await db.delete(companies).where(inArray(companies.id, ids));
}

export interface CompanyScopeRow {
  id: string;
  name: string;
  tags: string[];
  location: string | null;
  discoveredVia: string | null;
}

export async function companiesForScope(db: DB, ids: string[]): Promise<CompanyScopeRow[]> {
  if (!ids.length) return [];
  return db
    .select({ id: companies.id, name: companies.name, tags: companies.tags, location: companies.location, discoveredVia: companies.discoveredVia })
    .from(companies)
    .where(inArray(companies.id, ids));
}
