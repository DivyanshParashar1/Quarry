import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  appendEvent,
  companyFacetCounts,
  getCompanyDetail,
  linkEntity,
  queryCompanies,
  setCompanyPriority,
  sql,
  universeStats,
  type CompanyQuery,
  type DB,
} from '@quarry/db';
import { recomputeFacets } from '@quarry/core';

// Phase 26: the company universe (every company in India that employs engineers, with
// filterable metadata). Read-only apart from the user's own fields (priority, entity links).
// Imports run from the CLI (`quarry universe import`), not from here.

const csv = (max = 40) =>
  z
    .string()
    .optional()
    .transform((s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, max) : undefined));
const bool = z
  .enum(['0', '1', 'true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '1' || v === 'true'));

export const SEGMENTS = ['gcc', 'mnc', 'big-tech', 'startup', 'funded', 'unicorn', 'listed', 'it-services'] as const;
export const PRIORITIES = ['high', 'normal', 'low'] as const;

export const companyQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    tech: csv(3).pipe(z.array(z.enum(['likely', 'possible', 'unknown'])).optional()),
    segments: csv(),
    segmentsAll: bool,
    cities: csv(),
    states: csv(),
    lists: csv(),
    investors: csv(),
    industry: csv(),
    hqCountry: z.string().trim().max(10).optional(),
    listed: bool,
    foundedFrom: z.coerce.number().int().min(1800).max(2100).optional(),
    foundedTo: z.coerce.number().int().min(1800).max(2100).optional(),
    sizeBands: csv(),
    priority: csv(4).pipe(z.array(z.enum([...PRIORITIES, 'none'])).optional()),
    hasJobs: bool,
    hasBoard: bool,
    hasContacts: bool,
    tracked: bool,
    sort: z.enum(['name', 'founded', 'jobs', 'recent']).default('name'),
    limit: z.coerce.number().int().min(1).max(500).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export type CompanyQueryInput = z.input<typeof companyQuerySchema>;

const strip = (o: object): CompanyQuery => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as CompanyQuery;

export function registerUniverseRoutes(app: FastifyInstance, o: { db: DB }): void {
  const { db } = o;

  app.get('/api/universe/companies', async (req) => queryCompanies(db, strip(companyQuerySchema.parse(req.query))));

  app.get('/api/universe/facets', async (req) => {
    const { sort: _s, limit: _l, offset: _o, ...f } = companyQuerySchema.parse(req.query);
    return companyFacetCounts(db, strip(f));
  });

  app.get('/api/universe/stats', async () => universeStats(db));

  app.get('/api/companies/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const c = await getCompanyDetail(db, id);
    return c ?? reply.status(404).send({ error: 'not_found' });
  });

  app.post('/api/companies/:id/priority', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ priority: z.enum(PRIORITIES).nullable() }).strict().parse(req.body ?? {});
    if (!(await setCompanyPriority(db, id, b.priority))) return reply.status(404).send({ error: 'not_found' });
    await appendEvent(db, { kind: 'company.priority', subjectType: 'company', subjectId: id, payload: { priority: b.priority } });
    return { id, priority: b.priority };
  });

  /** Move a legal entity to another company (or detach it). The link is the user's from then on. */
  app.post('/api/legal-entities/:id/link', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ companyId: z.string().uuid().nullable() }).strict().parse(req.body ?? {});
    const before = await db.execute<{ companyId: string | null }>(sql`select company_id as "companyId" from legal_entities where id = ${id}::uuid`);
    if (!before.length) return reply.status(404).send({ error: 'not_found' });
    if (b.companyId && !(await getCompanyDetail(db, b.companyId))) return reply.status(404).send({ error: 'company_not_found' });
    await linkEntity(db, id, b.companyId);
    await recomputeFacets(db, { ids: [before[0]!.companyId, b.companyId].filter((x): x is string => !!x) });
    await appendEvent(db, { kind: 'legal_entity.link', subjectType: 'legal_entity', subjectId: id, payload: { from: before[0]!.companyId, to: b.companyId } });
    return { id, companyId: b.companyId };
  });
}
