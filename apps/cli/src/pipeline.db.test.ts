import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { countJobs, listJobs, listSourceTargets } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { DomainRateLimiter, runSourceTarget, type SourceRunDeps } from '@quarry/core';
import { boardUrl } from '@quarry/source-greenhouse';
import { postingsUrl } from '@quarry/source-lever';
import { importCompanies, parseCompaniesCsv } from './companies.js';
import { createRegistry } from '@quarry/plugins';

const adminUrl = testDbAdminUrl();
const fixture = (plugin: string, f: string) =>
  readFileSync(fileURLToPath(new URL(`../../../plugins/${plugin}/fixtures/${f}`, import.meta.url)), 'utf8');

/** Phase 25: Quarry keeps India jobs only, so tests that need stored jobs move the recorded postings to Indian cities. */
const CITIES = ['Bengaluru, India', 'Pune, India', 'Hyderabad, India', 'Chennai, India', 'Gurugram, India', 'Mumbai, India'];
function inIndia(plugin: 'source-greenhouse' | 'source-lever', json: string): string {
  const data = JSON.parse(json) as unknown;
  if (plugin === 'source-lever') {
    (data as { categories: { location?: string; allLocations?: string[] } }[]).forEach((p, i) => {
      p.categories.location = CITIES[i % CITIES.length]!;
      p.categories.allLocations = [CITIES[i % CITIES.length]!];
    });
  } else {
    (data as { jobs: { location: { name: string }; offices?: unknown[] }[] }).jobs.forEach((j, i) => {
      j.location = { name: CITIES[i % CITIES.length]! };
      j.offices = [];
    });
  }
  return JSON.stringify(data);
}

/** Recorded responses keyed by URL; anything else is a test failure, never a live request. */
const routes: Record<string, { status: number; body: string }> = {
  [boardUrl('airbnb', true)]: { status: 200, body: fixture('source-greenhouse', 'airbnb-jobs.json') },
  [boardUrl('gone', true)]: { status: 404, body: fixture('source-greenhouse', 'not-found.json') },
  // Airbnb as recorded: every posting is outside India. Lever moved to India.
  [postingsUrl('leverdemo')]: { status: 200, body: inIndia('source-lever', fixture('source-lever', 'leverdemo-postings.json')) },
};
const fakeFetch = (async (url: URL) => {
  const r = routes[url.href];
  if (!r) throw new Error(`unexpected request ${url.href}`);
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

const CSV = `name,ats_type,board_token,tags
Airbnb,greenhouse,airbnb,travel
Gone Inc,greenhouse,gone,
Lever Demo,lever,leverdemo,demo
`;

describe.skipIf(!adminUrl)('quarry pipeline with real plugins over fixtures (postgres)', () => {
  let t: TestDb;
  let deps: SourceRunDeps;

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    deps = {
      db: t.db,
      registry: createRegistry(),
      log: pino({ level: 'silent' }),
      limiter: new DomainRateLimiter({ tokens: 1000, intervalMs: 1 }),
      dryRun: true,
      fetch: fakeFetch,
    };
  });
  afterAll(async () => t?.drop());

  it('imports companies idempotently', async () => {
    const { rows, errors } = parseCompaniesCsv(CSV);
    expect(errors).toEqual([]);
    expect(await importCompanies(t.db, rows)).toEqual({
      companiesCreated: 3,
      companiesUpdated: 0,
      sourcesCreated: 3,
      sourcesExisting: 0,
    });
    expect(await importCompanies(t.db, rows)).toEqual({
      companiesCreated: 0,
      companiesUpdated: 3,
      sourcesCreated: 0,
      sourcesExisting: 3,
    });
  });

  it('fetches every board, isolates the failing one, and is idempotent on rerun', async () => {
    const targets = await listSourceTargets(t.db);
    const first = await Promise.all(targets.map((row) => runSourceTarget(deps, row)));
    const byCo = Object.fromEntries(first.map((r) => [r.companyName, r]));
    expect(byCo['Airbnb']).toMatchObject({ ok: true, postings: 6, jobsCreated: 0, outsideIndia: 6 });
    expect(byCo['Lever Demo']).toMatchObject({ ok: true, postings: 6, jobsCreated: 6, outsideIndia: 0 });
    expect(byCo['Gone Inc']).toMatchObject({ ok: false, permanent: true });

    const after1 = await countJobs(t.db);
    expect(after1.rawPostings).toBe(6);

    const second = await Promise.all(targets.map((row) => runSourceTarget(deps, row)));
    expect(second.reduce((a, r) => a + r.jobsCreated + r.jobsClosed, 0)).toBe(0);
    expect(await countJobs(t.db)).toEqual(after1);

    expect(await listJobs(t.db, { company: 'airbnb' })).toEqual([]);
    const jobs = await listJobs(t.db, { company: 'lever demo' });
    expect(jobs.find((j) => j.title === 'Dentist')).toMatchObject({ locations: [expect.stringMatching(/, India$/)] });
  });
});
