import { and, asc, desc, eq, ilike, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import type { DB } from './client.js';
import { companies, companySources, events, jobs, pluginRuns, rawPostings } from './schema.js';

export type AtsType = (typeof companySources.atsType.enumValues)[number];
export const ATS_TYPES = companySources.atsType.enumValues;

// ---------------------------------------------------------------------------
// companies / company_sources
// ---------------------------------------------------------------------------

export interface CompanyInput {
  name: string;
  domain?: string | null | undefined;
  tags?: string[] | undefined;
  location?: string | null | undefined;
  notes?: string | null | undefined;
  /** Provenance for discovered companies, e.g. `list:yc`. Only set on insert. */
  discoveredVia?: string | null | undefined;
}

/** Insert or update by unique name. Empty incoming fields never overwrite existing values. */
export async function upsertCompany(db: DB, c: CompanyInput): Promise<{ id: string; created: boolean }> {
  const [row] = await db
    .insert(companies)
    .values({
      name: c.name,
      domain: c.domain ?? null,
      tags: c.tags ?? [],
      location: c.location ?? null,
      notes: c.notes ?? null,
      ...(c.discoveredVia ? { discoveredVia: c.discoveredVia, discoveredAt: new Date() } : {}),
    })
    .onConflictDoUpdate({
      target: companies.name,
      set: {
        domain: sql`coalesce(excluded.domain, ${companies.domain})`,
        location: sql`coalesce(excluded.location, ${companies.location})`,
        notes: sql`coalesce(excluded.notes, ${companies.notes})`,
        tags: sql`case when cardinality(excluded.tags) > 0 then excluded.tags else ${companies.tags} end`,
        updatedAt: sql`now()`,
      },
    })
    .returning({ id: companies.id, created: sql<boolean>`(xmax = 0)` });
  return row!;
}

export async function upsertCompanySource(
  db: DB,
  s: {
    companyId: string;
    atsType: AtsType;
    boardToken: string;
    config?: Record<string, unknown> | undefined;
    detectedBy?: string | undefined;
  },
): Promise<{ id: string; created: boolean }> {
  const [inserted] = await db
    .insert(companySources)
    .values({
      companyId: s.companyId,
      atsType: s.atsType,
      boardToken: s.boardToken,
      config: s.config ?? {},
      detectedBy: s.detectedBy ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: companySources.id });
  if (inserted) return { id: inserted.id, created: true };
  const [existing] = await db
    .select({ id: companySources.id })
    .from(companySources)
    .where(
      and(
        eq(companySources.companyId, s.companyId),
        eq(companySources.atsType, s.atsType),
        eq(companySources.boardToken, s.boardToken),
      ),
    );
  return { id: existing!.id, created: false };
}

export interface SourceTargetRow {
  companySourceId: string;
  companyId: string;
  companyName: string;
  atsType: AtsType;
  boardToken: string;
  status: 'active' | 'paused' | 'error';
  /** company_sources.config — per-target plugin options. */
  options: Record<string, unknown>;
}

export async function listSourceTargets(
  db: DB,
  filter: { atsTypes?: AtsType[]; companyName?: string; includePaused?: boolean; ids?: string[] } = {},
): Promise<SourceTargetRow[]> {
  // Companies tagged `excluded` (by hand, from the /companies panel) are never fetched.
  const conds: SQL[] = [sql`${companySources.boardToken} is not null`, sql`not ('excluded' = any(${companies.tags}))`];
  if (filter.atsTypes?.length) conds.push(inArray(companySources.atsType, filter.atsTypes));
  if (filter.companyName) conds.push(ilike(companies.name, filter.companyName));
  if (!filter.includePaused) conds.push(ne(companySources.status, 'paused'));
  if (filter.ids?.length) conds.push(inArray(companySources.id, filter.ids));
  const rows = await db
    .select({
      companySourceId: companySources.id,
      companyId: companies.id,
      companyName: companies.name,
      atsType: companySources.atsType,
      boardToken: companySources.boardToken,
      status: companySources.status,
      options: companySources.config,
    })
    .from(companySources)
    .innerJoin(companies, eq(companies.id, companySources.companyId))
    .where(and(...conds))
    .orderBy(asc(companies.name));
  return rows.map((r) => ({ ...r, boardToken: r.boardToken!, options: (r.options ?? {}) as Record<string, unknown> }));
}

export async function markSourceResult(db: DB, companySourceId: string, error: string | null): Promise<void> {
  await db
    .update(companySources)
    .set(
      error === null
        ? { status: 'active', lastError: null, lastFetchedAt: new Date() }
        : { status: 'error', lastError: error.slice(0, 2000) },
    )
    .where(eq(companySources.id, companySourceId));
}

// ---------------------------------------------------------------------------
// raw_postings / jobs (normalize + dedup write path)
// ---------------------------------------------------------------------------

export interface CanonicalJobInput {
  companyId: string;
  title: string;
  normalizedTitle: string;
  locations: string[];
  remotePolicy: string | null;
  seniority: string | null;
  descriptionMd: string | null;
  applyUrl: string | null;
  postedAt: Date | null;
  fingerprint: string;
  /** Phase 25: `india` (default) or `unclear`. Outside-India postings never reach recordPosting. */
  locationScope?: 'india' | 'unclear';
  /** Phase 25: `manual` for a job added by hand; kept, like a user decision, when the posting is seen again. */
  scopeDecidedBy?: 'manual' | null;
}

export interface RawPostingInput {
  sourcePlugin: string;
  companySourceId: string | null;
  externalId: string;
  url: string | null;
  payload: unknown;
}

/**
 * Upsert the canonical job by fingerprint, then upsert the raw posting by
 * (source_plugin, external_id) and link it. One transaction, safe to repeat.
 */
export async function recordPosting(
  db: DB,
  job: CanonicalJobInput,
  raw: RawPostingInput,
  seenAt: Date,
): Promise<{ jobId: string; jobCreated: boolean; postingCreated: boolean }> {
  return db.transaction(async (tx) => {
    const [j] = await tx
      .insert(jobs)
      .values({ ...job, firstSeenAt: seenAt, lastSeenAt: seenAt })
      .onConflictDoUpdate({
        target: jobs.fingerprint,
        set: {
          lastSeenAt: seenAt,
          // A job that reappears on a board reopens, unless it was closed on
          // purpose (deadline passed, or closed by hand).
          closedAt: sql`case when ${jobs.closedReason} in ('deadline', 'manual') then ${jobs.closedAt} else null end`,
          closedReason: sql`case when ${jobs.closedReason} in ('deadline', 'manual') then ${jobs.closedReason} else null end`,
          // A changed description invalidates the embedding; the embed step recomputes it.
          embedding: sql`case when excluded.description_md is not null
            and excluded.description_md is distinct from ${jobs.descriptionMd} then null else ${jobs.embedding} end`,
          descriptionMd: sql`coalesce(excluded.description_md, ${jobs.descriptionMd})`,
          applyUrl: sql`coalesce(${jobs.applyUrl}, excluded.apply_url)`,
          remotePolicy: sql`coalesce(${jobs.remotePolicy}, excluded.remote_policy)`,
          seniority: sql`coalesce(${jobs.seniority}, excluded.seniority)`,
          postedAt: sql`least(${jobs.postedAt}, excluded.posted_at)`,
          // Phase 25: the latest locations win (a source may start reporting more of them, e.g. Greenhouse offices).
          locations: sql`case when cardinality(excluded.locations) > 0 then excluded.locations else ${jobs.locations} end`,
          // A scope the user (or a manual add) decided sticks; otherwise the latest classification wins.
          locationScope: sql`case when ${jobs.scopeDecidedBy} is not null then ${jobs.locationScope} else excluded.location_scope end`,
          scopeDecidedBy: sql`coalesce(${jobs.scopeDecidedBy}, excluded.scope_decided_by)`,
        },
      })
      .returning({ id: jobs.id, created: sql<boolean>`(xmax = 0)` });

    const [p] = await tx
      .insert(rawPostings)
      .values({
        ...raw,
        payload: raw.payload ?? {},
        fingerprint: job.fingerprint,
        canonicalJobId: j!.id,
        fetchedAt: seenAt,
        lastSeenAt: seenAt,
      })
      .onConflictDoUpdate({
        target: [rawPostings.sourcePlugin, rawPostings.externalId],
        set: {
          url: sql`excluded.url`,
          payload: sql`excluded.payload`,
          fingerprint: sql`excluded.fingerprint`,
          canonicalJobId: sql`excluded.canonical_job_id`,
          companySourceId: sql`excluded.company_source_id`,
          lastSeenAt: seenAt,
        },
      })
      .returning({ created: sql<boolean>`(xmax = 0)` });

    return { jobId: j!.id, jobCreated: j!.created, postingCreated: p!.created };
  });
}

/**
 * After a complete, successful fetch of one board: close this company's open
 * jobs that have no posting seen in this run and no posting from any other source.
 */
export async function closeStaleJobs(
  db: DB,
  companyId: string,
  companySourceId: string,
  runStartedAt: Date,
): Promise<number> {
  const closed = await db
    .update(jobs)
    .set({ closedAt: new Date(), closedReason: 'gone' })
    .where(
      and(
        eq(jobs.companyId, companyId),
        isNull(jobs.closedAt),
        sql`not exists (
          select 1 from ${rawPostings} r
          where r.canonical_job_id = ${jobs.id}
            and (r.company_source_id is distinct from ${companySourceId}::uuid
                 or r.last_seen_at >= ${runStartedAt.toISOString()}::timestamptz)
        )`,
      ),
    )
    .returning({ id: jobs.id });
  return closed.length;
}

export interface JobListRow {
  id: string;
  company: string;
  title: string;
  locations: string[];
  remotePolicy: string | null;
  seniority: string | null;
  applyUrl: string | null;
  postedAt: Date | null;
  firstSeenAt: Date;
  closedAt: Date | null;
  sources: number;
}

export async function listJobs(
  db: DB,
  f: { company?: string; q?: string; includeClosed?: boolean; limit?: number; scope?: 'india' | 'unclear' } = {},
): Promise<JobListRow[]> {
  const conds: SQL[] = [eq(jobs.locationScope, f.scope ?? 'india')];
  if (!f.includeClosed) conds.push(isNull(jobs.closedAt));
  if (f.company) conds.push(ilike(companies.name, `%${f.company}%`));
  if (f.q) conds.push(ilike(jobs.title, `%${f.q}%`));
  return db
    .select({
      id: jobs.id,
      company: companies.name,
      title: jobs.title,
      locations: jobs.locations,
      remotePolicy: jobs.remotePolicy,
      seniority: jobs.seniority,
      applyUrl: jobs.applyUrl,
      postedAt: jobs.postedAt,
      firstSeenAt: jobs.firstSeenAt,
      closedAt: jobs.closedAt,
      sources: sql<number>`(select count(*)::int from ${rawPostings} r where r.canonical_job_id = ${jobs.id})`,
    })
    .from(jobs)
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(jobs.postedAt), asc(companies.name), asc(jobs.title))
    .limit(f.limit ?? 50);
}

export async function countJobs(db: DB): Promise<{ open: number; closed: number; rawPostings: number; unclear: number }> {
  const [r] = await db.execute<{ open: number; closed: number; raw: number; unclear: number }>(sql`
    select
      (select count(*)::int from ${jobs} where closed_at is null and location_scope = 'india') as open,
      (select count(*)::int from ${jobs} where closed_at is not null and location_scope = 'india') as closed,
      (select count(*)::int from ${jobs} where closed_at is null and location_scope = 'unclear') as unclear,
      (select count(*)::int from ${rawPostings}) as raw`);
  return { open: r!.open, closed: r!.closed, rawPostings: r!.raw, unclear: r!.unclear };
}

// ---------------------------------------------------------------------------
// plugin_runs / events
// ---------------------------------------------------------------------------

export async function startPluginRun(
  db: DB,
  r: { pluginId: string; stage: string; targetKey: string | null },
): Promise<string> {
  const [row] = await db
    .insert(pluginRuns)
    .values({ ...r, status: 'started' })
    .returning({ id: pluginRuns.id });
  return row!.id;
}

export async function finishPluginRun(
  db: DB,
  id: string,
  r: { status: 'succeeded' | 'failed'; itemsIn: number; itemsOut: number; error?: string; meta?: unknown },
): Promise<void> {
  await db
    .update(pluginRuns)
    .set({
      status: r.status,
      finishedAt: new Date(),
      itemsIn: r.itemsIn,
      itemsOut: r.itemsOut,
      error: r.error?.slice(0, 4000) ?? null,
      meta: r.meta ?? null,
    })
    .where(eq(pluginRuns.id, id));
}

/** Append-only audit log. Callers must never put secrets in the payload. */
export async function appendEvent(
  db: DB,
  e: { kind: string; subjectType?: string; subjectId?: string; payload?: unknown },
): Promise<void> {
  await db.insert(events).values({
    kind: e.kind,
    subjectType: e.subjectType ?? null,
    subjectId: e.subjectId ?? null,
    payload: e.payload ?? null,
  });
}

const PREFIX_TABLES = { jobs, contacts: sql`contacts`, review_items: sql`review_items`, companies } as const;

/**
 * Resolve a full id or a unique id prefix (as printed by the CLI) to the full
 * uuid. Throws when nothing or more than one row matches.
 */
export async function resolveIdPrefix(db: DB, table: keyof typeof PREFIX_TABLES, prefix: string): Promise<string> {
  const p = prefix.trim().toLowerCase();
  if (!/^[0-9a-f-]{4,36}$/.test(p)) throw new Error(`"${prefix}" is not an id or id prefix`);
  const rows = await db.execute<{ id: string }>(
    sql`select id::text as id from ${PREFIX_TABLES[table]} where id::text like ${`${p}%`} limit 2`,
  );
  if (!rows.length) throw new Error(`no ${table.replace(/s$/, '').replace('_', ' ')} with id ${prefix}`);
  if (rows.length > 1) throw new Error(`id prefix ${prefix} is ambiguous; use more characters`);
  return rows[0]!.id;
}

export interface PipelineRunRow {
  pluginId: string;
  stage: string;
  status: string;
  startedAt: Date;
  finishedAt: Date | null;
  itemsIn: number;
  itemsOut: number;
  error: string | null;
}

/** Latest run per plugin plus boards currently failing (for `pipeline_status`). */
export async function pipelineStatus(db: DB): Promise<{
  lastRuns: PipelineRunRow[];
  failingSources: { company: string; atsType: string; boardToken: string | null; error: string | null }[];
}> {
  const lastRuns = await db.execute<PipelineRunRow & Record<string, unknown>>(sql`
    select distinct on (plugin_id) plugin_id as "pluginId", stage, status, started_at as "startedAt",
      finished_at as "finishedAt", items_in as "itemsIn", items_out as "itemsOut", error
    from ${pluginRuns} order by plugin_id, started_at desc`);
  const failingSources = await db
    .select({ company: companies.name, atsType: companySources.atsType, boardToken: companySources.boardToken, error: companySources.lastError })
    .from(companySources)
    .innerJoin(companies, eq(companies.id, companySources.companyId))
    .where(eq(companySources.status, 'error'))
    .orderBy(asc(companies.name));
  return { lastRuns: [...lastRuns], failingSources };
}

/**
 * Phase 18: boards the sweeper should fetch — not paused, not excluded, and not
 * attempted (successfully or not) since `before`. Attempts come from plugin_runs,
 * so a failing board is retried once per interval, not every sweep.
 */
export async function sourcesDueForFetch(db: DB, before: Date): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    select s.id from company_sources s join companies c on c.id = s.company_id
    where s.board_token is not null and s.status <> 'paused' and not ('excluded' = any(c.tags))
      and (s.last_fetched_at is null or s.last_fetched_at < ${before.toISOString()}::timestamptz)
      and not exists (
        select 1 from plugin_runs r
        where r.stage = 'source' and r.target_key = s.ats_type::text || ':' || s.board_token
          and r.started_at >= ${before.toISOString()}::timestamptz)
    order by s.last_fetched_at asc nulls first`);
  return rows.map((r) => r.id);
}

/** The most recent event of a kind (Phase 18: the last sweep, for the dashboard). */
export async function lastEvent(db: DB, kind: string): Promise<typeof events.$inferSelect | null> {
  const [r] = await db.select().from(events).where(eq(events.kind, kind)).orderBy(desc(events.createdAt)).limit(1);
  return r ?? null;
}

/** Phase 22: one board by id. */
export async function getCompanySource(db: DB, id: string): Promise<typeof companySources.$inferSelect | null> {
  const [r] = await db.select().from(companySources).where(eq(companySources.id, id));
  return r ?? null;
}

/** Phase 22: pause / resume a board (paused boards are not fetched). */
export async function setCompanySourceStatus(db: DB, id: string, status: 'active' | 'paused', note?: string): Promise<void> {
  await db
    .update(companySources)
    .set({ status, ...(note ? { lastError: note } : {}) })
    .where(eq(companySources.id, id));
}
