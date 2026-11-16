import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { countJobs, listJobs, recordPosting, sql, upsertCompany, type CanonicalJobInput } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { purgeNonIndia } from './india-scope.js';

const adminUrl = testDbAdminUrl();

describe.skipIf(!adminUrl)('purgeNonIndia (postgres)', () => {
  let t: TestDb;
  const job = (companyId: string, title: string, locations: string[], remotePolicy: string | null = null): CanonicalJobInput => ({
    companyId,
    title,
    normalizedTitle: title.toLowerCase(),
    locations,
    remotePolicy,
    seniority: null,
    descriptionMd: null,
    applyUrl: null,
    postedAt: null,
    fingerprint: `${companyId}|${title}`,
  });
  const add = (j: CanonicalJobInput, source = 'source-greenhouse') =>
    recordPosting(t.db, j, { sourcePlugin: source, companySourceId: null, externalId: j.fingerprint, url: null, payload: {} }, new Date());

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    // Jobs stored before Phase 25 carry no scope (the column defaults to india).
    const mixed = await upsertCompany(t.db, { name: 'Mixed' });
    await add(job(mixed.id, 'Backend', ['Bengaluru, India']));
    await add(job(mixed.id, 'Frontend', ['Remote - US'], 'remote'));
    await add(job(mixed.id, 'Platform', ['Remote'], 'remote'));
    const us = await upsertCompany(t.db, { name: 'US Only' });
    await add(job(us.id, 'Sales', ['New York, NY']));
    await add(job(us.id, 'Support', []));
    const remote = await upsertCompany(t.db, { name: 'Remote Only' });
    await add(job(remote.id, 'Writer', ['Anywhere']));
    const manual = await upsertCompany(t.db, { name: 'Hand Picked' });
    await add(job(manual.id, 'Engineer', ['Berlin, Germany']), 'manual');
    await upsertCompany(t.db, { name: 'No Jobs Yet' });
    // From an India list, but its board is abroad (like TCS UK): kept, its jobs go.
    const gcc = await upsertCompany(t.db, { name: 'Big GCC', discoveredVia: 'list:gcc-journal' });
    await add(job(gcc.id, 'Analyst', ['London, United Kingdom']));
  });
  afterAll(async () => t?.drop());

  it('dry run counts without changing anything', async () => {
    const r = await purgeNonIndia(t.db, { apply: false });
    expect(r).toMatchObject({ applied: false, jobs: { india: 1, unclear: 2, outside: 4, manual: 1, userDecided: 0 } });
    expect(r.companies.map((c) => c.name)).toEqual(['US Only']);
    expect(r.keptIndiaCompanies.map((c) => c.name)).toEqual(['Big GCC']);
    expect((await countJobs(t.db)).open).toBe(8);
  });

  it('deletes jobs outside India and companies whose jobs all were; keeps manual jobs and job-less companies', async () => {
    await purgeNonIndia(t.db, { apply: true });
    expect((await listJobs(t.db)).map((j) => j.title).sort()).toEqual(['Backend', 'Engineer']);
    expect((await listJobs(t.db, { scope: 'unclear' })).map((j) => j.title).sort()).toEqual(['Platform', 'Writer']);
    const names = (await t.db.execute<{ name: string }>(sql`select name from companies order by name`)).map((r) => r.name);
    expect(names).toEqual(['Big GCC', 'Hand Picked', 'Mixed', 'No Jobs Yet', 'Remote Only']);
    const raw = await t.db.execute<{ n: number }>(sql`select count(*)::int as n from raw_postings`);
    expect(raw[0]!.n).toBe(4);
    // Idempotent.
    expect((await purgeNonIndia(t.db, { apply: true })).jobs.outside).toBe(0);
  });
});
