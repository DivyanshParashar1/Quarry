import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCompanyDetail, linkEntity, queryCompanies, sql, upsertCompany, upsertCompanySource, universeStats } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { silentLogger } from '../test-utils.js';
import { importBrands, importGleif, recomputeFacets, regroupEntities } from './import.js';
import { parseWikiUnicorns, parseYc } from './lists.js';

const adminUrl = testDbAdminUrl();
const fixture = (f: string) => fileURLToPath(new URL(`../fixtures/universe/${f}`, import.meta.url));

describe.skipIf(!adminUrl)('company universe import (postgres)', () => {
  let t: TestDb;
  const deps = () => ({ db: t.db, log: silentLogger });
  const company = async (name: string) =>
    (await t.db.execute<{ id: string; name: string; tracked: boolean; group_key: string | null }>(sql`select id, name, tracked, group_key from companies where name = ${name}`))[0];

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    // Companies the user already follows: GLEIF entities must join them, not duplicate them.
    const rp = await upsertCompany(t.db, { name: 'Razorpay', domain: 'razorpay.com' });
    await upsertCompanySource(t.db, { companyId: rp.id, atsType: 'lever', boardToken: 'razorpay' });
    await upsertCompany(t.db, { name: 'Target' });
  });
  afterAll(async () => t?.drop());

  it('imports the GLEIF slice and groups entities into companies', async () => {
    const s = await importGleif(deps(), { lei2Path: fixture('gleif-lei2.csv.zip'), rrPath: fixture('gleif-rr.csv.zip') });
    expect(s).toMatchObject({ kept: 14, inserted: 14, companies: 13, llps: 1 });
    expect(s.regroup).toMatchObject({ entities: 14, companiesClaimed: 2 });

    // Two Google entities → one untracked company named Google.
    const g = await company('Google');
    expect(g).toMatchObject({ tracked: false, group_key: 'tok:google' });
    const gd = await getCompanyDetail(t.db, g!.id);
    expect(gd!.legalEntities.map((e) => e.name).sort()).toEqual(['GOOGLE INDIA DIGITAL SERVICES PRIVATE LIMITED', 'GOOGLE INDIA PRIVATE LIMITED']);
    expect(gd).toMatchObject({ tech: 'likely', hqCountry: 'US', parentName: 'ALPHABET INC.', indiaStates: ['Delhi', 'Karnataka'] });
    expect(gd!.segments).toEqual(['big-tech', 'gcc', 'mnc']);

    // The user's Razorpay claimed both Razorpay entities and stays tracked.
    const rp = await getCompanyDetail(t.db, (await company('Razorpay'))!.id);
    expect(rp).toMatchObject({ tracked: true, entities: 2, boards: 1, tech: 'likely' });
    // "Target" claimed TARGET CORPORATION INDIA (its parent confirms the brand word).
    expect((await getCompanyDetail(t.db, (await company('Target'))!.id))!.entities).toBe(1);
    // Flipkart is its own company; Zoho's stale energy code leaves it unknown until a list says otherwise.
    expect((await company('Flipkart Internet'))?.tracked).toBe(false);
    expect((await getCompanyDetail(t.db, (await company('Zoho Corporation'))!.id))!.tech).toBe('unknown');
  });

  it('re-importing is idempotent', async () => {
    const before = await universeStats(t.db);
    const s = await importGleif(deps(), { lei2Path: fixture('gleif-lei2.csv.zip'), rrPath: fixture('gleif-rr.csv.zip') });
    expect(s).toMatchObject({ inserted: 0, updated: 14 });
    expect(s.regroup).toMatchObject({ companiesCreated: 0 });
    expect(await universeStats(t.db)).toEqual(before);
  });

  it('attaches list brands to registry companies, creates the rest, skips non-India entries', async () => {
    const yc = parseYc(JSON.parse(readFileSync(fixture('yc-companies.json'), 'utf8')));
    const s1 = await importBrands(deps(), 'yc', yc);
    expect(s1).toMatchObject({ entries: 2, created: 2, matched: 0 });
    const meesho = await getCompanyDetail(t.db, (await company('Meesho'))!.id);
    expect(meesho).toMatchObject({ domain: 'meesho.com', tracked: false, lists: ['yc'], investors: ['Y Combinator'], sizeBand: '1001-5000', tech: 'likely' });

    const uni = parseWikiUnicorns(readFileSync(fixture('wiki-unicorns.html'), 'utf8'));
    const s2 = await importBrands(deps(), 'wikipedia:unicorns', uni);
    expect(s2.matched).toBeGreaterThanOrEqual(1); // Razorpay
    const rp = await getCompanyDetail(t.db, (await company('Razorpay'))!.id);
    expect(rp!.segments).toEqual(expect.arrayContaining(['startup', 'funded', 'unicorn']));
    expect(rp!.lists).toEqual(['gleif', 'wikipedia:unicorns']);
    // The registry-derived "Flipkart Internet" took the list's brand name.
    expect(await company('Flipkart')).toBeTruthy();

    const s3 = await importBrands(deps(), 'vc:test', [
      { list: 'vc:test', externalId: 'kopi', name: 'Kopi Co', domain: null, url: null, india: false, data: { segments: ['startup'] } },
    ]);
    expect(s3).toMatchObject({ skippedNotIndia: 1, created: 0 });
  });

  it('filters the list', async () => {
    const names = async (f: Parameters<typeof queryCompanies>[1]) => (await queryCompanies(t.db, f)).rows.map((r) => r.name).sort();
    expect(await names({ segments: ['big-tech'] })).toEqual(['Amazon Development Centre', 'Atlassian', 'Google']);
    expect(await names({ segments: ['unicorn'], cities: ['bengaluru'] })).toContain('Razorpay');
    expect(await names({ lists: ['vc:'] })).toEqual([]);
    expect(await names({ q: 'phonepe finance' })).toEqual(['Phonepe']);
    expect(await names({ hasBoard: true })).toEqual(['Razorpay']);
    expect(await names({ hqCountry: 'foreign', tech: ['likely'] })).toEqual(expect.arrayContaining(['Amazon Development Centre', 'Google', 'Target']));
  });

  it("keeps the user's entity links across regroups", async () => {
    const z = (await company('Zoho Corporation'))!;
    const [ent] = await t.db.execute<{ id: string }>(sql`select id from legal_entities where name = 'CHARGEBEE TECHNOLOGIES PRIVATE LIMITED'`);
    await linkEntity(t.db, ent!.id, z.id);
    await regroupEntities(t.db, silentLogger);
    const [after] = await t.db.execute<{ company_id: string }>(sql`select company_id from legal_entities where id = ${ent!.id}::uuid`);
    expect(after!.company_id).toBe(z.id);
    // The emptied Chargebee company is gone; Zoho now counts the IT entity.
    expect(await company('Chargebee Technologies')).toBeUndefined();
    await recomputeFacets(t.db, { ids: [z.id] });
    expect((await getCompanyDetail(t.db, z.id))!.tech).toBe('likely');
  });
});
