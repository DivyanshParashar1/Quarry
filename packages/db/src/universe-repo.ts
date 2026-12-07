// Phase 26: the company universe — legal entities, list memberships, filterable companies.
// Bulk writes go through one jsonb parameter (jsonb_to_recordset) so a 2,000-row batch is a
// single statement with a single bind value.

import { sql, type SQL } from 'drizzle-orm';
import type { DB } from './client.js';

export interface LegalEntityInput {
  source: string;
  lei: string;
  registrationId: string | null;
  kind: string;
  name: string;
  otherNames: string[];
  cinClass: string | null;
  listed: boolean;
  nicCode: string | null;
  industry: string | null;
  itCode: boolean;
  techAdjacent: string | null;
  incorporationYear: number | null;
  state: string | null;
  cities: string[];
  postalCode: string | null;
  address: string | null;
  parentLei: string | null;
  parentName: string | null;
  parentCountry: string | null;
  ultimateParentLei: string | null;
  ultimateParentName: string | null;
  ultimateParentCountry: string | null;
  sourceUpdatedAt: string | null;
}

const json = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`;

/** Insert or refresh entities by LEI. Never touches company links. Returns how many were new. */
export async function upsertLegalEntities(db: DB, rows: LegalEntityInput[], batch = 2000): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  for (let i = 0; i < rows.length; i += batch) {
    const chunk = rows.slice(i, i + batch);
    const res = await db.execute<{ inserted: boolean }>(sql`
      insert into legal_entities (source, lei, registration_id, kind, name, other_names, cin_class, listed, nic_code, industry,
        it_code, tech_adjacent, incorporation_year, state, cities, postal_code, address, parent_lei, parent_name, parent_country,
        ultimate_parent_lei, ultimate_parent_name, ultimate_parent_country, source_updated_at)
      select r.source, r.lei, r."registrationId", r.kind, r.name, coalesce(array(select jsonb_array_elements_text(r."otherNames")), '{}'),
        r."cinClass", r.listed, r."nicCode", r.industry, r."itCode", r."techAdjacent", r."incorporationYear", r.state,
        coalesce(array(select jsonb_array_elements_text(r.cities)), '{}'), r."postalCode", r.address, r."parentLei", r."parentName",
        r."parentCountry", r."ultimateParentLei", r."ultimateParentName", r."ultimateParentCountry", r."sourceUpdatedAt"::timestamptz
      from jsonb_to_recordset(${json(chunk)}) as r(source text, lei text, "registrationId" text, kind text, name text, "otherNames" jsonb,
        "cinClass" text, listed boolean, "nicCode" text, industry text, "itCode" boolean, "techAdjacent" text, "incorporationYear" int,
        state text, cities jsonb, "postalCode" text, address text, "parentLei" text, "parentName" text, "parentCountry" text,
        "ultimateParentLei" text, "ultimateParentName" text, "ultimateParentCountry" text, "sourceUpdatedAt" text)
      on conflict (lei) do update set registration_id = excluded.registration_id, kind = excluded.kind, name = excluded.name,
        other_names = excluded.other_names, cin_class = excluded.cin_class, listed = excluded.listed, nic_code = excluded.nic_code,
        industry = excluded.industry, it_code = excluded.it_code, tech_adjacent = excluded.tech_adjacent,
        incorporation_year = excluded.incorporation_year, state = excluded.state, cities = excluded.cities,
        postal_code = excluded.postal_code, address = excluded.address, parent_lei = excluded.parent_lei,
        parent_name = excluded.parent_name, parent_country = excluded.parent_country,
        ultimate_parent_lei = excluded.ultimate_parent_lei, ultimate_parent_name = excluded.ultimate_parent_name,
        ultimate_parent_country = excluded.ultimate_parent_country, source_updated_at = excluded.source_updated_at, updated_at = now()
      returning (xmax = 0) as inserted`);
    for (const r of res) if (r.inserted) inserted++;
    else updated++;
  }
  return { inserted, updated };
}

export type EntityForGrouping = {
  id: string;
  name: string;
  parentName: string | null;
  parentCountry: string | null;
  ultimateParentName: string | null;
  ultimateParentCountry: string | null;
  groupKey: string | null;
  companyId: string | null;
  linkedBy: string;
  state: string | null;
  registrationId: string | null;
};

export async function listEntitiesForGrouping(db: DB): Promise<EntityForGrouping[]> {
  return db.execute<EntityForGrouping>(sql`
    select id, name, parent_name as "parentName", parent_country as "parentCountry", ultimate_parent_name as "ultimateParentName",
      ultimate_parent_country as "ultimateParentCountry", group_key as "groupKey",
      company_id as "companyId", linked_by as "linkedBy", state, registration_id as "registrationId"
    from legal_entities`) as unknown as Promise<EntityForGrouping[]>;
}

/** Set group_key / company_id for many entities. */
export async function setEntityLinks(db: DB, rows: { id: string; groupKey: string; companyId: string | null }[], batch = 5000): Promise<void> {
  for (let i = 0; i < rows.length; i += batch) {
    await db.execute(sql`
      update legal_entities e set group_key = r."groupKey", company_id = r."companyId"::uuid, updated_at = now()
      from jsonb_to_recordset(${json(rows.slice(i, i + batch))}) as r(id uuid, "groupKey" text, "companyId" text)
      where e.id = r.id and (e.group_key is distinct from r."groupKey" or e.company_id is distinct from r."companyId"::uuid)`);
  }
}

export type CompanyKeyRow = {
  id: string;
  name: string;
  groupKey: string | null;
  domain: string | null;
  nameLocked: boolean;
  tracked: boolean;
  discoveredVia: string | null;
};

export async function listCompanyKeys(db: DB): Promise<CompanyKeyRow[]> {
  return db.execute<CompanyKeyRow>(sql`
    select id, name, group_key as "groupKey", domain, name_locked as "nameLocked", tracked, discovered_via as "discoveredVia"
    from companies`) as unknown as Promise<CompanyKeyRow[]>;
}

export async function setCompanyGroupKeys(db: DB, rows: { id: string; groupKey: string }[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 5000) {
    await db.execute(sql`
      update companies c set group_key = r."groupKey", updated_at = now()
      from jsonb_to_recordset(${json(rows.slice(i, i + 5000))}) as r(id uuid, "groupKey" text)
      where c.id = r.id`);
  }
}

/** A registry company renamed by a list that no longer names it gets its registry name back on the next regroup. */
export async function unlockOrphanedNames(db: DB): Promise<number> {
  const r = await db.execute(sql`
    update companies c set name_locked = false
    where c.name_locked and c.discovered_via = 'universe:gleif'
      and not exists (select 1 from company_memberships m where m.company_id = c.id)
    returning c.id`);
  return r.length;
}

/** Rename registry-derived companies (never locked names); callers pass names unique case-insensitively. */
export async function renameCompanies(db: DB, rows: { id: string; name: string }[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 2000) {
    await db.execute(sql`
      update companies c set name = r.name, updated_at = now()
      from jsonb_to_recordset(${json(rows.slice(i, i + 2000))}) as r(id uuid, name text)
      where c.id = r.id and not c.name_locked`);
  }
}

export interface NewUniverseCompany {
  name: string;
  groupKey: string | null;
  discoveredVia: string;
  nameLocked: boolean;
  domain?: string | null;
}

/** Create untracked companies; names must already be unique (case-insensitively). Returns ids in input order. */
export async function insertUniverseCompanies(db: DB, rows: NewUniverseCompany[], batch = 2000): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < rows.length; i += batch) {
    const chunk = rows.slice(i, i + batch).map((r, j) => ({ ...r, ord: j }));
    const res = await db.execute<{ id: string; ord: number }>(sql`
      with input as (
        select * from jsonb_to_recordset(${json(chunk)}) as r(name text, "groupKey" text, "discoveredVia" text, "nameLocked" boolean, domain text, ord int)
      ), ins as (
        insert into companies (name, group_key, discovered_via, discovered_at, name_locked, domain, tracked)
        select name, "groupKey", "discoveredVia", now(), "nameLocked", domain, false from input order by ord
        returning id, name
      )
      select ins.id, input.ord from ins join input on input.name = ins.name order by input.ord`);
    ids.push(...res.map((r) => r.id));
  }
  return ids;
}

export interface MembershipInput {
  companyId: string;
  list: string;
  externalId: string;
  name: string;
  url: string | null;
  data: Record<string, unknown>;
}

export async function upsertMemberships(db: DB, rows: MembershipInput[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += 2000) {
    const res = await db.execute<{ inserted: boolean }>(sql`
      insert into company_memberships (company_id, list, external_id, name, url, data)
      select r."companyId", r.list, r."externalId", r.name, r.url, coalesce(r.data, '{}'::jsonb)
      from jsonb_to_recordset(${json(rows.slice(i, i + 2000))}) as r("companyId" uuid, list text, "externalId" text, name text, url text, data jsonb)
      on conflict (list, external_id) do update set company_id = excluded.company_id, name = excluded.name, url = excluded.url,
        data = excluded.data, last_seen_at = now()
      returning (xmax = 0) as inserted`);
    n += res.filter((r) => r.inserted).length;
  }
  return n;
}

/** Fill blanks only (domain, LinkedIn slug, description); a list never overwrites what is there. */
export async function fillCompanyBlanks(
  db: DB,
  rows: { id: string; domain: string | null; linkedinSlug: string | null; name: string | null }[],
): Promise<void> {
  for (let i = 0; i < rows.length; i += 2000) {
    await db.execute(sql`
      update companies c set
        domain = coalesce(c.domain, r.domain),
        linkedin_slug = coalesce(c.linkedin_slug, r."linkedinSlug"),
        name = case when r.name is not null and not c.name_locked and c.discovered_via = 'universe:gleif'
                    and not exists (select 1 from companies o where lower(o.name) = lower(r.name) and o.id <> c.id)
               then r.name else c.name end,
        name_locked = c.name_locked or coalesce(r.name is not null and c.discovered_via = 'universe:gleif'
                    and not exists (select 1 from companies o where lower(o.name) = lower(r.name) and o.id <> c.id), false),
        updated_at = now()
      from jsonb_to_recordset(${json(rows.slice(i, i + 2000))}) as r(id uuid, domain text, "linkedinSlug" text, name text)
      where c.id = r.id`);
  }
}

export type CompanyFactsRow = {
  id: string;
  name: string;
  tags: string[];
  hasBoard: boolean;
  openJobs: number;
  jobLocations: string[] | null;
  entities: Array<Record<string, unknown>> | null;
  memberships: Array<{ list: string; data: Record<string, unknown> }> | null;
};

/** Everything facet derivation needs, for a page of companies (ordered by id; pass the last id to continue). */
export async function companyFactsPage(db: DB, opts: { afterId?: string | null; ids?: string[] | null; limit?: number }): Promise<CompanyFactsRow[]> {
  const where: SQL[] = [];
  if (opts.afterId) where.push(sql`c.id > ${opts.afterId}::uuid`);
  if (opts.ids) where.push(sql`c.id = any(${`{${opts.ids.join(',')}}`}::uuid[])`);
  const cond = where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``;
  return db.execute<CompanyFactsRow>(sql`
    select c.id, c.name, c.tags,
      exists (select 1 from company_sources s where s.company_id = c.id and s.status <> 'paused') as "hasBoard",
      (select count(*)::int from jobs j where j.company_id = c.id and j.closed_at is null and j.location_scope = 'india') as "openJobs",
      (select array_agg(distinct l) from jobs j, unnest(j.locations) l where j.company_id = c.id and j.location_scope = 'india') as "jobLocations",
      (select json_agg(json_build_object('kind', e.kind, 'cinClass', e.cin_class, 'listed', e.listed, 'itCode', e.it_code,
          'techAdjacent', e.tech_adjacent, 'incorporationYear', e.incorporation_year, 'state', e.state, 'cities', e.cities,
          'industry', e.industry, 'parentName', e.parent_name, 'parentCountry', e.parent_country,
          'ultimateParentName', e.ultimate_parent_name, 'ultimateParentCountry', e.ultimate_parent_country))
        from legal_entities e where e.company_id = c.id) as entities,
      (select json_agg(json_build_object('list', m.list, 'data', m.data)) from company_memberships m where m.company_id = c.id) as memberships
    from companies c ${cond}
    order by c.id
    limit ${opts.limit ?? 5000}`) as unknown as Promise<CompanyFactsRow[]>;
}

export interface FacetsWrite {
  id: string;
  tech: string;
  techReasons: string[];
  segments: string[];
  industry: string | null;
  hqCountry: string | null;
  parentName: string | null;
  foundedYear: number | null;
  employees: number | null;
  sizeBand: string | null;
  fundingStage: string | null;
  investors: string[];
  listed: boolean;
  indiaCities: string[];
  indiaStates: string[];
  lists: string[];
  description: string | null;
}

export async function writeFacets(db: DB, rows: FacetsWrite[]): Promise<void> {
  const arr = (col: string) => sql.raw(`coalesce(array(select jsonb_array_elements_text(r."${col}")), '{}')`);
  for (let i = 0; i < rows.length; i += 2000) {
    await db.execute(sql`
      update companies c set tech = r.tech, tech_reasons = ${arr('techReasons')}, segments = ${arr('segments')},
        industry = r.industry, hq_country = r."hqCountry", parent_name = r."parentName", founded_year = r."foundedYear",
        employees = r.employees, size_band = r."sizeBand", funding_stage = r."fundingStage", investors = ${arr('investors')},
        listed = r.listed, india_cities = ${arr('indiaCities')}, india_states = ${arr('indiaStates')}, lists = ${arr('lists')},
        description = coalesce(c.description, r.description), facets_updated_at = now()
      from jsonb_to_recordset(${json(rows.slice(i, i + 2000))}) as r(id uuid, tech text, "techReasons" jsonb, segments jsonb,
        industry text, "hqCountry" text, "parentName" text, "foundedYear" int, employees int, "sizeBand" text, "fundingStage" text,
        investors jsonb, listed boolean, "indiaCities" jsonb, "indiaStates" jsonb, lists jsonb, description text)
      where c.id = r.id`);
  }
}

/** Entities matching a registration id / LEI, with their company. */
export async function findEntitiesByIds(db: DB, ids: { lei?: string[]; registrationIds?: string[] }): Promise<{ lei: string | null; registrationId: string | null; companyId: string | null }[]> {
  const leis = ids.lei ?? [];
  const regs = ids.registrationIds ?? [];
  if (!leis.length && !regs.length) return [];
  return db.execute(sql`
    select lei, registration_id as "registrationId", company_id as "companyId" from legal_entities
    where lei = any(${`{${leis.join(',')}}`}::text[]) or registration_id = any(${`{${regs.join(',')}}`}::text[])`) as unknown as Promise<
    { lei: string | null; registrationId: string | null; companyId: string | null }[]
  >;
}

/** Every linked entity's legal name and company (for matching list brands to registered names). */
export async function listEntityNames(db: DB): Promise<{ name: string; companyId: string; registrationId: string | null; lei: string | null }[]> {
  return db.execute(
    sql`select name, company_id as "companyId", registration_id as "registrationId", lei from legal_entities where company_id is not null`,
  ) as unknown as Promise<{ name: string; companyId: string; registrationId: string | null; lei: string | null }[]>;
}

/** Legal names in a group (to check whether a multi-word brand belongs to a tok: group). */
export async function entityNamesByGroup(db: DB, groupKeys: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!groupKeys.length) return out;
  const rows = await db.execute<{ groupKey: string; name: string }>(sql`
    select group_key as "groupKey", name from legal_entities where group_key = any(${`{${groupKeys.map((k) => `"${k.replace(/"/g, '\\"')}"`).join(',')}}`}::text[])`);
  for (const r of rows) out.set(r.groupKey, [...(out.get(r.groupKey) ?? []), r.name]);
  return out;
}

// ---------------------------------------------------------------------------
// Querying
// ---------------------------------------------------------------------------

export interface CompanyQuery {
  q?: string | undefined;
  tech?: ('likely' | 'possible' | 'unknown')[] | undefined;
  segments?: string[] | undefined;
  /** Every one of these segments (default: any of `segments`). */
  segmentsAll?: boolean | undefined;
  cities?: string[] | undefined;
  states?: string[] | undefined;
  lists?: string[] | undefined;
  investors?: string[] | undefined;
  industry?: string[] | undefined;
  hqCountry?: string | undefined; // 'IN' | 'foreign' | ISO-2
  listed?: boolean | undefined;
  foundedFrom?: number | undefined;
  foundedTo?: number | undefined;
  sizeBands?: string[] | undefined;
  priority?: string[] | undefined;
  hasJobs?: boolean | undefined;
  hasBoard?: boolean | undefined;
  hasContacts?: boolean | undefined;
  tracked?: boolean | undefined;
  sort?: 'name' | 'founded' | 'jobs' | 'recent' | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export type CompanyListRow = {
  id: string;
  name: string;
  domain: string | null;
  tech: string;
  segments: string[];
  industry: string | null;
  hqCountry: string | null;
  parentName: string | null;
  foundedYear: number | null;
  sizeBand: string | null;
  investors: string[];
  listed: boolean;
  indiaCities: string[];
  indiaStates: string[];
  lists: string[];
  priority: string | null;
  tags: string[];
  tracked: boolean;
  openJobs: number;
  contacts: number;
  boards: number;
  entities: number;
};

const textArr = (xs: string[]) => sql`${`{${xs.map((x) => `"${x.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`}::text[]`;

function companyWhere(f: CompanyQuery): SQL {
  const w: SQL[] = [];
  if (f.q?.trim()) {
    const like = `%${f.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    w.push(sql`(c.name ilike ${like} or c.domain ilike ${like} or exists (select 1 from legal_entities e where e.company_id = c.id and e.name ilike ${like}))`);
  }
  if (f.tech?.length) w.push(sql`c.tech = any(${textArr(f.tech)})`);
  if (f.segments?.length) w.push(f.segmentsAll ? sql`c.segments @> ${textArr(f.segments)}` : sql`c.segments && ${textArr(f.segments)}`);
  if (f.cities?.length) w.push(sql`lower(c.india_cities::text)::text[] && ${textArr(f.cities.map((x) => x.toLowerCase()))}`);
  if (f.states?.length) w.push(sql`lower(c.india_states::text)::text[] && ${textArr(f.states.map((x) => x.toLowerCase()))}`);
  if (f.lists?.length) w.push(sql`(c.lists && ${textArr(f.lists)} or exists (select 1 from unnest(c.lists) l where l like any(${textArr(f.lists.filter((x) => x.endsWith(':')).map((x) => `${x}%`))})))`);
  if (f.investors?.length) w.push(sql`lower(c.investors::text)::text[] && ${textArr(f.investors.map((x) => x.toLowerCase()))}`);
  if (f.industry?.length) w.push(sql`c.industry = any(${textArr(f.industry)})`);
  if (f.hqCountry === 'foreign') w.push(sql`c.hq_country is not null and c.hq_country <> 'IN'`);
  else if (f.hqCountry) w.push(sql`c.hq_country = ${f.hqCountry.toUpperCase()}`);
  if (f.listed !== undefined) w.push(sql`c.listed = ${f.listed}`);
  if (f.foundedFrom) w.push(sql`c.founded_year >= ${f.foundedFrom}`);
  if (f.foundedTo) w.push(sql`c.founded_year <= ${f.foundedTo}`);
  if (f.sizeBands?.length) w.push(sql`c.size_band = any(${textArr(f.sizeBands)})`);
  if (f.priority?.length) {
    const none = f.priority.includes('none');
    const vals = f.priority.filter((p) => p !== 'none');
    w.push(none ? sql`(c.priority is null or c.priority = any(${textArr(vals)}))` : sql`c.priority = any(${textArr(vals)})`);
  }
  const jobs = sql`exists (select 1 from jobs j where j.company_id = c.id and j.closed_at is null and j.location_scope = 'india')`;
  if (f.hasJobs !== undefined) w.push(f.hasJobs ? jobs : sql`not ${jobs}`);
  const boards = sql`exists (select 1 from company_sources s where s.company_id = c.id and s.status <> 'paused')`;
  if (f.hasBoard !== undefined) w.push(f.hasBoard ? boards : sql`not ${boards}`);
  const contacts = sql`exists (select 1 from contacts ct where ct.company_id = c.id)`;
  if (f.hasContacts !== undefined) w.push(f.hasContacts ? contacts : sql`not ${contacts}`);
  if (f.tracked !== undefined) w.push(sql`c.tracked = ${f.tracked}`);
  return w.length ? sql`where ${sql.join(w, sql` and `)}` : sql``;
}

export async function queryCompanies(db: DB, f: CompanyQuery): Promise<{ total: number; rows: CompanyListRow[] }> {
  const where = companyWhere(f);
  const order = {
    name: sql`c.name asc`,
    founded: sql`c.founded_year desc nulls last, c.name asc`,
    jobs: sql`"openJobs" desc, c.name asc`,
    recent: sql`c.created_at desc, c.name asc`,
  }[f.sort ?? 'name'];
  const [count] = await db.execute<{ n: number }>(sql`select count(*)::int as n from companies c ${where}`);
  const rows = await db.execute<CompanyListRow>(sql`
    select c.id, c.name, c.domain, c.tech, c.segments, c.industry, c.hq_country as "hqCountry", c.parent_name as "parentName",
      c.founded_year as "foundedYear", c.size_band as "sizeBand", c.investors, c.listed, c.india_cities as "indiaCities",
      c.india_states as "indiaStates", c.lists, c.priority, c.tags, c.tracked,
      (select count(*)::int from jobs j where j.company_id = c.id and j.closed_at is null and j.location_scope = 'india') as "openJobs",
      (select count(*)::int from contacts ct where ct.company_id = c.id) as contacts,
      (select count(*)::int from company_sources s where s.company_id = c.id and s.status <> 'paused') as boards,
      (select count(*)::int from legal_entities e where e.company_id = c.id) as entities
    from companies c ${where}
    order by ${order}
    limit ${Math.min(f.limit ?? 50, 500)} offset ${f.offset ?? 0}`);
  return { total: count?.n ?? 0, rows: rows as unknown as CompanyListRow[] };
}

export type CompanyDetailRow = CompanyListRow & {
  techReasons: string[];
  employees: number | null;
  fundingStage: string | null;
  description: string | null;
  notes: string | null;
  linkedinSlug: string | null;
  discoveredVia: string | null;
  legalEntities: Array<{
    id: string;
    name: string;
    registrationId: string | null;
    lei: string | null;
    kind: string;
    cinClass: string | null;
    industry: string | null;
    incorporationYear: number | null;
    state: string | null;
    cities: string[];
    parentName: string | null;
    parentCountry: string | null;
    ultimateParentName: string | null;
    ultimateParentCountry: string | null;
    linkedBy: string;
  }>;
  memberships: Array<{ list: string; name: string; url: string | null; data: Record<string, unknown>; firstSeenAt: string }>;
  sources: Array<{ atsType: string; boardToken: string | null; status: string }>;
};

export async function getCompanyDetail(db: DB, id: string): Promise<CompanyDetailRow | null> {
  const [c] = await db.execute<CompanyDetailRow>(sql`
    select c.id, c.name, c.domain, c.tech, c.tech_reasons as "techReasons", c.segments, c.industry, c.hq_country as "hqCountry",
      c.parent_name as "parentName", c.founded_year as "foundedYear", c.employees, c.size_band as "sizeBand",
      c.funding_stage as "fundingStage", c.investors, c.listed, c.india_cities as "indiaCities", c.india_states as "indiaStates",
      c.lists, c.priority, c.tags, c.tracked, c.description, c.notes, c.linkedin_slug as "linkedinSlug",
      c.discovered_via as "discoveredVia",
      (select count(*)::int from jobs j where j.company_id = c.id and j.closed_at is null and j.location_scope = 'india') as "openJobs",
      (select count(*)::int from contacts ct where ct.company_id = c.id) as contacts,
      (select count(*)::int from company_sources s where s.company_id = c.id and s.status <> 'paused') as boards,
      (select count(*)::int from legal_entities e where e.company_id = c.id) as entities,
      coalesce((select json_agg(json_build_object('id', e.id, 'name', e.name, 'registrationId', e.registration_id, 'lei', e.lei,
          'kind', e.kind, 'cinClass', e.cin_class, 'industry', e.industry, 'incorporationYear', e.incorporation_year,
          'state', e.state, 'cities', e.cities, 'parentName', e.parent_name, 'parentCountry', e.parent_country,
          'ultimateParentName', e.ultimate_parent_name, 'ultimateParentCountry', e.ultimate_parent_country, 'linkedBy', e.linked_by)
          order by e.incorporation_year nulls last) from legal_entities e where e.company_id = c.id), '[]') as "legalEntities",
      coalesce((select json_agg(json_build_object('list', m.list, 'name', m.name, 'url', m.url, 'data', m.data, 'firstSeenAt', m.first_seen_at)
          order by m.list) from company_memberships m where m.company_id = c.id), '[]') as memberships,
      coalesce((select json_agg(json_build_object('atsType', s.ats_type, 'boardToken', s.board_token, 'status', s.status))
          from company_sources s where s.company_id = c.id), '[]') as sources
    from companies c where c.id = ${id}::uuid`);
  return c ?? null;
}

/** Facet counts for the filter UI (over the companies matching `f`, ignoring pagination). */
export async function companyFacetCounts(db: DB, f: CompanyQuery): Promise<{
  total: number;
  tech: Record<string, number>;
  segments: Record<string, number>;
  lists: Record<string, number>;
  states: Record<string, number>;
  cities: Record<string, number>;
  industries: Record<string, number>;
  investors: Record<string, number>;
}> {
  const where = companyWhere(f);
  const pairs = async (expr: SQL, limit = 60) => {
    const rows = await db.execute<{ k: string; n: number }>(sql`
      select k, count(*)::int as n from (select ${expr} as k from companies c ${where}) x where k is not null
      group by k order by n desc limit ${limit}`);
    return Object.fromEntries(rows.map((r) => [r.k, r.n]));
  };
  const [total] = await db.execute<{ n: number }>(sql`select count(*)::int as n from companies c ${where}`);
  return {
    total: total?.n ?? 0,
    tech: await pairs(sql`c.tech`),
    segments: await pairs(sql`unnest(c.segments)`),
    lists: await pairs(sql`unnest(c.lists)`),
    states: await pairs(sql`unnest(c.india_states)`, 40),
    cities: await pairs(sql`unnest(c.india_cities)`, 60),
    industries: await pairs(sql`c.industry`, 60),
    investors: await pairs(sql`unnest(c.investors)`, 60),
  };
}

export async function setCompanyPriority(db: DB, id: string, priority: string | null): Promise<boolean> {
  const r = await db.execute(sql`update companies set priority = ${priority}, updated_at = now() where id = ${id}::uuid returning id`);
  return r.length > 0;
}

/** Move a legal entity to another company (or out of any company); the link becomes the user's. */
export async function linkEntity(db: DB, entityId: string, companyId: string | null): Promise<boolean> {
  const r = await db.execute(sql`
    update legal_entities set company_id = ${companyId}::uuid, linked_by = 'user', updated_at = now()
    where id = ${entityId}::uuid returning id`);
  return r.length > 0;
}

/** Companies left with no entity, membership, board, job, contact or user data (after relinking). */
export async function deleteEmptyUniverseCompanies(db: DB): Promise<number> {
  const r = await db.execute(sql`
    delete from companies c where c.tracked = false and c.discovered_via like 'universe:%' and c.priority is null
      and not exists (select 1 from legal_entities e where e.company_id = c.id)
      and not exists (select 1 from company_memberships m where m.company_id = c.id)
      and not exists (select 1 from company_sources s where s.company_id = c.id)
      and not exists (select 1 from jobs j where j.company_id = c.id)
      and not exists (select 1 from contacts ct where ct.company_id = c.id)
    returning c.id`);
  return r.length;
}

export async function universeStats(db: DB): Promise<{
  companies: number;
  tracked: number;
  entities: number;
  linkedEntities: number;
  byTech: Record<string, number>;
  bySegment: Record<string, number>;
  byList: Record<string, number>;
}> {
  const [a] = await db.execute<{ companies: number; tracked: number; entities: number; linked: number }>(sql`
    select (select count(*)::int from companies) as companies, (select count(*)::int from companies where tracked) as tracked,
      (select count(*)::int from legal_entities) as entities,
      (select count(*)::int from legal_entities where company_id is not null) as linked`);
  const kv = async (q: SQL) => Object.fromEntries((await db.execute<{ k: string; n: number }>(q)).map((r) => [r.k, r.n]));
  return {
    companies: a!.companies,
    tracked: a!.tracked,
    entities: a!.entities,
    linkedEntities: a!.linked,
    byTech: await kv(sql`select tech as k, count(*)::int as n from companies group by 1 order by 2 desc`),
    bySegment: await kv(sql`select unnest(segments) as k, count(*)::int as n from companies group by 1 order by 2 desc`),
    byList: await kv(sql`select unnest(lists) as k, count(*)::int as n from companies group by 1 order by 2 desc`),
  };
}
