// Phase 26: build and refresh the company universe.
//
//   importGleif     registry → legal_entities, then regroup + facets
//   importBrandList a list (YC, Wikipedia, VC portfolio, GCC directory) → memberships on
//                   existing or new companies, then facets
//   regroupEntities legal entities → companies (see grouping.ts)
//   recomputeFacets companies' filterable metadata (see facets.ts)
//
// Companies created here are untracked: no automatic ATS check or discovery runs on them.

import { join } from 'node:path';
import type { LLMClient, Logger } from '@quarry/shared';
import { isIndiaLocation } from '@quarry/shared';
import {
  appendEvent,
  companyFactsPage,
  deleteEmptyUniverseCompanies,
  entityNamesByGroup,
  fillCompanyBlanks,
  finishPluginRun,
  insertUniverseCompanies,
  listCompanyKeys,
  listEntitiesForGrouping,
  listEntityNames,
  renameCompanies,
  unlockOrphanedNames,
  setCompanyGroupKeys,
  setEntityLinks,
  startPluginRun,
  upsertLegalEntities,
  upsertMemberships,
  writeFacets,
  type CompanyKeyRow,
  type DB,
  type LegalEntityInput,
  type MembershipInput,
} from '@quarry/db';
import type { PageFetcher } from '../discovery/page-fetcher.js';
import { deriveFacets, type EntityFacts, type MembershipFacts } from './facets.js';
import { downloadFile, latestGoldenCopy, readGleifIndia, type GleifEntity, type GleifReadSummary } from './gleif.js';
import { brandCandidateKeys, groupDisplayName, groupKeyFor, tokenFrequencies } from './grouping.js';
import { BRAND_LISTS, type UniverseBrand } from './lists.js';
import { canonicalCity, cleanName, matchKey } from './names.js';

export interface UniverseDeps {
  db: DB;
  log: Logger;
  pages?: PageFetcher;
  llm?: LLMClient | undefined;
  fetch?: typeof fetch;
}

// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

export interface RegroupSummary {
  entities: number;
  groups: number;
  companiesCreated: number;
  entitiesLinked: number;
  companiesClaimed: number;
  emptyCompaniesDeleted: number;
}

/** Pick a name nobody else has (case-insensitive): base, base (State), base (CIN). */
function uniqueName(base: string, taken: Set<string>, hints: (string | null)[]): string {
  for (const cand of [base, ...hints.filter((h): h is string => !!h).map((h) => `${base} (${h})`)]) {
    if (!taken.has(cand.toLowerCase())) {
      taken.add(cand.toLowerCase());
      return cand;
    }
  }
  let i = 2;
  while (taken.has(`${base} ${i}`.toLowerCase())) i++;
  taken.add(`${base} ${i}`.toLowerCase());
  return `${base} ${i}`;
}

/** The group key a company (by its name) should own, given the entity groups that exist. */
function companyKeyFor(name: string, groups: Map<string, string[]>): string | null {
  const c = brandCandidateKeys(name);
  if (groups.has(c.exact)) return c.exact;
  if (c.token && groups.has(c.token)) {
    const brand = matchKey(name);
    if (!c.tokenNeedsEntityMatch || groups.get(c.token)!.some((n) => matchKey(n) === brand)) return c.token;
  }
  return null;
}

export async function regroupEntities(db: DB, log: Logger): Promise<RegroupSummary> {
  const ents = await listEntitiesForGrouping(db);
  const freq = tokenFrequencies(ents.map((e) => e.name));
  const keyOf = new Map<string, string>();
  const groups = new Map<string, string[]>();
  for (const e of ents) {
    const k = groupKeyFor({ name: e.name, parents: [{ name: e.parentName, country: e.parentCountry }, { name: e.ultimateParentName, country: e.ultimateParentCountry }] }, freq);
    keyOf.set(e.id, k);
    groups.set(k, [...(groups.get(k) ?? []), e.name]);
  }

  await unlockOrphanedNames(db);
  const companies = await listCompanyKeys(db);
  const byKey = new Map<string, CompanyKeyRow>();
  for (const c of companies) if (c.groupKey) byKey.set(c.groupKey, c);
  // Companies that don't own a group yet (user-added, list-added) claim the one their name points at.
  const claims: { id: string; groupKey: string }[] = [];
  for (const c of companies) {
    if (c.groupKey) continue;
    const k = companyKeyFor(c.name, groups);
    if (k && !byKey.has(k)) {
      byKey.set(k, { ...c, groupKey: k });
      claims.push({ id: c.id, groupKey: k });
    }
  }
  if (claims.length) await setCompanyGroupKeys(db, claims);

  const taken = new Set(companies.map((c) => c.name.toLowerCase()));
  // Registry-derived names follow the naming rule (lists and the user lock theirs).
  const renames: { id: string; name: string }[] = [];
  for (const [key, c] of byKey) {
    if (c.nameLocked || c.discoveredVia !== 'universe:gleif' || !groups.has(key)) continue;
    const want = groupDisplayName(key, groups.get(key)!);
    if (want === c.name || taken.has(want.toLowerCase())) continue;
    taken.delete(c.name.toLowerCase());
    taken.add(want.toLowerCase());
    renames.push({ id: c.id, name: want });
  }
  // Two steps so a swap of names never trips the unique index.
  if (renames.length) {
    await renameCompanies(db, renames.map((r) => ({ id: r.id, name: `${r.name} ~${r.id.slice(0, 8)}` })));
    await renameCompanies(db, renames);
  }
  const toCreate: { key: string; name: string }[] = [];
  const firstEntity = new Map<string, (typeof ents)[number]>();
  for (const e of ents) if (!firstEntity.has(keyOf.get(e.id)!)) firstEntity.set(keyOf.get(e.id)!, e);
  for (const [key, names] of groups) {
    if (byKey.has(key)) continue;
    const e = firstEntity.get(key)!;
    toCreate.push({ key, name: uniqueName(groupDisplayName(key, names), taken, [e.state, e.registrationId]) });
  }
  const ids = await insertUniverseCompanies(
    db,
    toCreate.map((t) => ({ name: t.name, groupKey: t.key, discoveredVia: 'universe:gleif', nameLocked: false })),
  );
  toCreate.forEach((t, i) => byKey.set(t.key, { id: ids[i]!, name: t.name, groupKey: t.key, domain: null, nameLocked: false, tracked: false, discoveredVia: 'universe:gleif' }));

  const links = ents.map((e) => {
    const key = keyOf.get(e.id)!;
    return { id: e.id, groupKey: key, companyId: e.linkedBy === 'user' ? e.companyId : (byKey.get(key)?.id ?? null) };
  });
  await setEntityLinks(db, links);
  const emptyCompaniesDeleted = await deleteEmptyUniverseCompanies(db);
  const s: RegroupSummary = {
    entities: ents.length,
    groups: groups.size,
    companiesCreated: toCreate.length,
    entitiesLinked: links.filter((l) => l.companyId).length,
    companiesClaimed: claims.length,
    emptyCompaniesDeleted,
  };
  log.info(s, 'universe regrouped');
  return s;
}

// ---------------------------------------------------------------------------
// Facets
// ---------------------------------------------------------------------------

/** A job location's Indian city ("Bengaluru, Karnataka, India" → Bengaluru); null for remote/country-only. */
export function jobCity(location: string): string | null {
  const first = location.split(/[,|/(]/)[0]!.trim();
  if (!first || /remote|anywhere|india|hybrid|multiple/i.test(first) || !isIndiaLocation(first)) return null;
  return canonicalCity(first);
}

export async function recomputeFacets(db: DB, opts: { ids?: string[] } = {}): Promise<number> {
  const write = async (page: Awaited<ReturnType<typeof companyFactsPage>>) => {
    await writeFacets(
      db,
      page.map((r) => ({
        id: r.id,
        ...deriveFacets({
          name: r.name,
          tags: r.tags,
          hasBoard: r.hasBoard,
          openJobs: r.openJobs,
          jobCities: (r.jobLocations ?? []).map(jobCity).filter((c): c is string => !!c),
          entities: (r.entities ?? []) as unknown as EntityFacts[],
          memberships: (r.memberships ?? []) as unknown as MembershipFacts[],
        }),
      })),
    );
    return page.length;
  };
  let n = 0;
  if (opts.ids) {
    const ids = [...new Set(opts.ids)];
    for (let i = 0; i < ids.length; i += 2000) n += await write(await companyFactsPage(db, { ids: ids.slice(i, i + 2000), limit: 2000 }));
    return n;
  }
  let after: string | null = null;
  for (;;) {
    const page = await companyFactsPage(db, { afterId: after, limit: 5000 });
    if (!page.length) return n;
    n += await write(page);
    after = page[page.length - 1]!.id;
  }
}

// ---------------------------------------------------------------------------
// GLEIF
// ---------------------------------------------------------------------------

export interface GleifImportOptions {
  /** Local golden-copy files (zip or csv). Without them the latest publish is downloaded to cacheDir. */
  lei2Path?: string;
  rrPath?: string;
  cacheDir?: string;
  dryRun?: boolean;
}

export interface GleifImportSummary extends GleifReadSummary {
  publishDate: string | null;
  inserted: number;
  updated: number;
  companies: number;
  llps: number;
  itCode: number;
  foreignSubsidiaries: number;
  regroup: RegroupSummary | null;
  facets: number;
  dryRun: boolean;
}

export function toEntityInput(e: GleifEntity): LegalEntityInput {
  return {
    source: 'gleif',
    lei: e.lei,
    registrationId: e.registrationId,
    kind: e.kind,
    name: e.name,
    otherNames: e.otherNames,
    cinClass: e.cinClass,
    listed: e.listed,
    nicCode: e.nicCode,
    industry: e.industry,
    itCode: e.itCode,
    techAdjacent: e.techAdjacent,
    incorporationYear: e.incorporationYear,
    state: e.state,
    cities: e.cities,
    postalCode: e.postalCode,
    address: e.address,
    parentLei: e.parent?.lei ?? null,
    parentName: e.parent?.name ?? null,
    parentCountry: e.parent?.country ?? null,
    ultimateParentLei: e.ultimateParent?.lei ?? null,
    ultimateParentName: e.ultimateParent?.name ?? null,
    ultimateParentCountry: e.ultimateParent?.country ?? null,
    sourceUpdatedAt: e.lastUpdate && !Number.isNaN(e.lastUpdate.getTime()) ? e.lastUpdate.toISOString() : null,
  };
}

export async function importGleif(deps: UniverseDeps, opts: GleifImportOptions): Promise<GleifImportSummary> {
  const { db, log } = deps;
  const runId = opts.dryRun ? null : await startPluginRun(db, { pluginId: 'universe:gleif', stage: 'universe', targetKey: 'gleif' });
  try {
    let lei2 = opts.lei2Path;
    let rr = opts.rrPath;
    let publishDate: string | null = null;
    if (!lei2 || !rr) {
      const gc = await latestGoldenCopy(deps.fetch);
      publishDate = gc.publishDate;
      const dir = opts.cacheDir ?? 'data/universe';
      const day = gc.publishDate.slice(0, 10).replace(/-/g, '');
      lei2 = join(dir, `gleif-${day}-lei2.csv.zip`);
      rr = join(dir, `gleif-${day}-rr.csv.zip`);
      log.info({ lei2, size: gc.lei2Size }, 'downloading GLEIF golden copy');
      await downloadFile(gc.lei2Url, lei2, gc.lei2Size, deps.fetch);
      await downloadFile(gc.rrUrl, rr, gc.rrSize, deps.fetch);
    }
    const { entities, summary } = await readGleifIndia(lei2, rr);
    const s: GleifImportSummary = {
      ...summary,
      publishDate,
      inserted: 0,
      updated: 0,
      companies: entities.filter((e) => e.kind === 'company').length,
      llps: entities.filter((e) => e.kind === 'llp').length,
      itCode: entities.filter((e) => e.itCode).length,
      foreignSubsidiaries: entities.filter((e) => e.cinClass === 'FTC' || e.cinClass === 'FLC').length,
      regroup: null,
      facets: 0,
      dryRun: !!opts.dryRun,
    };
    if (opts.dryRun) return s;
    const up = await upsertLegalEntities(db, entities.map(toEntityInput));
    s.inserted = up.inserted;
    s.updated = up.updated;
    s.regroup = await regroupEntities(db, log);
    s.facets = await recomputeFacets(db);
    await finishPluginRun(db, runId!, { status: 'succeeded', itemsIn: s.india, itemsOut: s.kept, meta: s });
    await appendEvent(db, { kind: 'universe.import', subjectType: 'list', subjectId: 'gleif', payload: { runId, ...s } });
    return s;
  } catch (err) {
    if (runId) await finishPluginRun(db, runId, { status: 'failed', itemsIn: 0, itemsOut: 0, error: (err as Error).message });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Brand lists
// ---------------------------------------------------------------------------

export interface BrandImportSummary {
  list: string;
  entries: number;
  matched: number;
  created: number;
  skippedNotIndia: number;
  memberships: number;
  dryRun: boolean;
  /** First few entries per outcome, for the CLI. */
  sample: { name: string; outcome: 'matched' | 'created' | 'not-india'; company: string | null }[];
}

export async function importBrands(deps: UniverseDeps, list: string, brands: UniverseBrand[], opts: { dryRun?: boolean } = {}): Promise<BrandImportSummary> {
  const { db } = deps;
  const unique = [...new Map(brands.map((b) => [b.externalId, b])).values()];
  const companies = await listCompanyKeys(db);
  const byDomain = new Map<string, CompanyKeyRow>();
  const byKey = new Map<string, CompanyKeyRow>();
  const byName = new Map<string, CompanyKeyRow>();
  const byMatchKey = new Map<string, CompanyKeyRow | null>();
  for (const c of companies) {
    if (c.domain) byDomain.set(c.domain.toLowerCase().replace(/^www\./, ''), c);
    if (c.groupKey) byKey.set(c.groupKey, c);
    byName.set(c.name.toLowerCase(), c);
    const mk = matchKey(c.name);
    byMatchKey.set(mk, byMatchKey.has(mk) ? null : c); // ambiguous → null
  }
  // A brand spelled like a registered legal name ("Tata Consultancy Services") joins that entity's company,
  // even when the company goes by another name (the user's "TCS").
  const byId = new Map(companies.map((c) => [c.id, c]));
  const byEntityName = new Map<string, CompanyKeyRow | null>();
  // CINs are compared without their industry digits: lists and the registry often disagree on the code
  // (Zoho: U72900TN2010PTC075961 on Wikidata, U40100… in GLEIF) while state/year/class/serial agree.
  const byRegistration = new Map<string, CompanyKeyRow>();
  for (const e of await listEntityNames(db)) {
    const k = cleanName(e.name);
    const c = byId.get(e.companyId) ?? null;
    byEntityName.set(k, byEntityName.has(k) && byEntityName.get(k)?.id !== c?.id ? null : c);
    if (c && e.registrationId) byRegistration.set(registrationKey(e.registrationId), c);
    if (c && e.lei) byRegistration.set(`lei:${e.lei}`, c);
  }
  const tokenKeys = [...new Set(unique.map((b) => brandCandidateKeys(b.name)).filter((c) => c.token).map((c) => c.token!))];
  const tokenGroups = await entityNamesByGroup(db, tokenKeys);

  const s: BrandImportSummary = { list, entries: unique.length, matched: 0, created: 0, skippedNotIndia: 0, memberships: 0, dryRun: !!opts.dryRun, sample: [] };
  const taken = new Set(companies.map((c) => c.name.toLowerCase()));
  const memberships: (Omit<MembershipInput, 'companyId'> & { company: CompanyKeyRow | null; brand: UniverseBrand })[] = [];
  const toCreate: { brand: UniverseBrand; name: string; groupKey: string | null; placeholder: CompanyKeyRow }[] = [];

  for (const b of unique) {
    const cand = brandCandidateKeys(b.name);
    const mk = matchKey(b.name);
    let company: CompanyKeyRow | null | undefined =
      (b.registrationId ? byRegistration.get(registrationKey(b.registrationId)) : undefined) ??
      (b.lei ? byRegistration.get(`lei:${b.lei}`) : undefined) ??
      (b.domain ? byDomain.get(b.domain) : undefined) ??
      byEntityName.get(cleanName(b.name)) ??
      byKey.get(cand.exact) ??
      // A brand joins a brand-word group only when one of its entities carries that brand ("Postman" ≠ POSTMAN LOGISTICS).
      (cand.token && byKey.has(cand.token) && (tokenGroups.get(cand.token) ?? []).some((n) => matchKey(n) === mk)
        ? byKey.get(cand.token)
        : undefined) ??
      byName.get(b.name.toLowerCase()) ??
      byMatchKey.get(mk) ??
      undefined;
    const outcome: BrandImportSummary['sample'][number]['outcome'] = company ? 'matched' : b.india === false ? 'not-india' : 'created';
    if (s.sample.filter((x) => x.outcome === outcome).length < 15) s.sample.push({ name: b.name, outcome, company: company?.name ?? null });
    if (outcome === 'not-india') {
      s.skippedNotIndia++;
      continue;
    }
    if (company) s.matched++;
    else {
      s.created++;
      const key = !cand.tokenNeedsEntityMatch && cand.token ? cand.token : cand.exact;
      const groupKey = byKey.has(key) ? null : key;
      const name = uniqueName(b.name, taken, [b.domain]);
      const placeholder: CompanyKeyRow = { id: '', name, groupKey, domain: b.domain, nameLocked: true, tracked: false, discoveredVia: `universe:${list}` };
      if (groupKey) byKey.set(groupKey, placeholder);
      byName.set(name.toLowerCase(), placeholder);
      byMatchKey.set(mk, placeholder);
      if (b.domain) byDomain.set(b.domain, placeholder);
      toCreate.push({ brand: b, name, groupKey, placeholder });
      company = placeholder;
    }
    memberships.push({ list, externalId: b.externalId, name: b.name, url: b.url, data: { ...b.data, india: b.india, domain: b.domain }, company, brand: b });
  }
  if (opts.dryRun) return s;

  const runId = await startPluginRun(db, { pluginId: `universe:${list}`, stage: 'universe', targetKey: list });
  const ids = await insertUniverseCompanies(
    db,
    toCreate.map((t) => ({ name: t.name, groupKey: t.groupKey, discoveredVia: `universe:${list}`, nameLocked: true, domain: t.brand.domain })),
  );
  toCreate.forEach((t, i) => (t.placeholder.id = ids[i]!));
  // One membership per company per list (two brand spellings can resolve to one company).
  const rows = memberships.filter((m) => m.company?.id);
  s.memberships = await upsertMemberships(
    db,
    rows.map((m) => ({ companyId: m.company!.id, list: m.list, externalId: m.externalId, name: m.name, url: m.url, data: m.data })),
  );
  const blanks = new Map<string, { id: string; domain: string | null; linkedinSlug: string | null; name: string | null }>();
  for (const m of rows) if (!blanks.has(m.company!.id)) blanks.set(m.company!.id, { id: m.company!.id, domain: m.brand.domain, linkedinSlug: m.brand.linkedinSlug ?? null, name: m.brand.name });
  await fillCompanyBlanks(db, [...blanks.values()]);
  await recomputeFacets(db, { ids: [...blanks.keys()] });
  await finishPluginRun(db, runId, { status: 'succeeded', itemsIn: s.entries, itemsOut: s.matched + s.created, meta: { ...s, sample: undefined } });
  await appendEvent(db, { kind: 'universe.import', subjectType: 'list', subjectId: list, payload: { runId, ...s, sample: undefined } });
  return s;
}

/** CIN without its NIC digits (U72900TN2010PTC075961 → UTN2010PTC075961); LLPIN as is. */
export function registrationKey(reg: string): string {
  const r = reg.trim().toUpperCase();
  return /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(r) ? `${r[0]}${r.slice(6)}` : r;
}

export async function importBrandList(
  deps: UniverseDeps,
  list: string,
  opts: { urls?: string[]; dryRun?: boolean } = {},
): Promise<BrandImportSummary> {
  const source = BRAND_LISTS[list];
  if (!source) throw new Error(`unknown list "${list}" (known: ${Object.keys(BRAND_LISTS).join(', ')})`);
  if (!deps.pages) throw new Error('importing a list needs a page fetcher');
  if (source.needsLlm && !deps.llm) throw new Error(`list ${list} needs an LLM client`);
  const brands = await source.collect({ pages: deps.pages, llm: deps.llm, log: deps.log, ...(deps.fetch ? { fetch: deps.fetch } : {}) }, opts.urls);
  return importBrands(deps, list, brands, opts);
}
