// Phase 26: `quarry universe …` (build the company list) and `quarry companies find|show|priority|link`.
import { dirname, join } from 'node:path';
import type { AppConfig, Env, Logger } from '@quarry/shared';
import { findUp } from '@quarry/shared';
import {
  getCompanyDetail,
  linkEntity,
  queryCompanies,
  setCompanyPriority,
  sql,
  universeStats,
  type CompanyQuery,
  type DB,
} from '@quarry/db';
import {
  BRAND_LISTS,
  createPageFetcher,
  DomainRateLimiter,
  importBrandList,
  importGleif,
  recomputeFacets,
  regroupEntities,
  VC_LISTS,
  type BrandImportSummary,
} from '@quarry/core';
import { table } from './format.js';
import { createLLM } from './runtime.js';
import { CmdError } from './outreach-cmds.js';

export interface UniverseValues {
  q?: string | undefined;
  tech?: string | undefined;
  segment?: string | undefined;
  city?: string | undefined;
  state?: string | undefined;
  list?: string | undefined;
  investor?: string | undefined;
  industry?: string | undefined;
  hq?: string | undefined;
  priority?: string | undefined;
  'founded-from'?: string | undefined;
  'founded-to'?: string | undefined;
  'has-jobs'?: boolean | undefined;
  sort?: string | undefined;
  limit?: string | undefined;
  json?: boolean | undefined;
  lei2?: string | undefined;
  rr?: string | undefined;
  url?: string | undefined;
  'dry-run'?: boolean | undefined;
}

const split = (s: string | undefined) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined);

export const UNIVERSE_HELP = `
Company universe (Phase 26; see docs/companies.md):
  quarry universe import gleif [--lei2 <file> --rr <file>] [--dry-run]
      Indian companies + LLPs from the GLEIF register (downloads ~500 MB to data/universe once per publish).
  quarry universe import <yc|wikipedia:unicorns|wikipedia:it|gcc-journal|vc:<name>|vc|lists> [--url <page>] [--dry-run]
      Brand lists. vc = every VC portfolio; lists = everything except gleif. gcc-journal and vc:* are read by the LLM.
  quarry universe stats | facets | regroup
      facets: recompute every company's filters. regroup: re-apply entity grouping (after companies link).
  quarry companies find [--q <text>] [--tech likely,possible] [--segment gcc,mnc,big-tech,startup,funded,unicorn,listed,it-services]
      [--city Bengaluru] [--state Karnataka] [--list yc|vc:] [--investor "Peak XV"] [--industry …] [--hq IN|foreign|US]
      [--founded-from 2015] [--founded-to 2020] [--priority high,none] [--has-jobs] [--sort name|founded|jobs|recent]
      [--limit 50] [--json]
  quarry companies show <name|id>
  quarry companies priority <name|id> high|normal|low|none
  quarry companies link <CIN|LLPIN|LEI> <company name|id|none>
      Move a registered entity to another company (or out of any). Your links survive re-imports.
`;

function pageFetcher() {
  return createPageFetcher({ limiter: new DomainRateLimiter() });
}

async function resolveCompany(db: DB, ref: string): Promise<string> {
  const rows = await db.execute<{ id: string; name: string }>(
    /^[0-9a-f-]{8,36}$/i.test(ref)
      ? sql`select id, name from companies where id::text like ${`${ref.toLowerCase()}%`} limit 2`
      : sql`select id, name from companies where lower(name) = lower(${ref}) limit 2`,
  );
  if (!rows.length) throw new CmdError(`no company "${ref}" (try \`quarry companies find --q "${ref}"\`)`);
  if (rows.length > 1) throw new CmdError(`"${ref}" is ambiguous`);
  return rows[0]!.id;
}

function printBrandSummary(s: BrandImportSummary): void {
  console.log(
    `${s.dryRun ? '[dry run] ' : ''}${s.list}: ${s.entries} entries · ${s.matched} matched an existing company · ${s.created} new · ` +
      `${s.skippedNotIndia} not in India (skipped)`,
  );
  for (const x of s.sample.slice(0, 8)) console.log(`  ${x.outcome.padEnd(9)} ${x.name}${x.company && x.company !== x.name ? ` → ${x.company}` : ''}`);
}

export async function universeCommand(
  cmd: string,
  sub: string | undefined,
  args: string[],
  v: UniverseValues,
  ctx: { db: DB; env: Env; config: AppConfig; log: Logger },
): Promise<number> {
  const { db, log } = ctx;

  if (cmd === 'universe' && sub === 'import') {
    const what = args[0];
    if (!what) throw new CmdError(`missing source: gleif | ${Object.keys(BRAND_LISTS).join(' | ')} | vc | lists`);
    if (what === 'gleif') {
      const ws = findUp('pnpm-workspace.yaml');
      const s = await importGleif(
        { db, log },
        {
          ...(v.lei2 ? { lei2Path: v.lei2 } : {}),
          ...(v.rr ? { rrPath: v.rr } : {}),
          cacheDir: join(ws ? dirname(ws) : process.cwd(), 'data', 'universe'),
          dryRun: !!v['dry-run'],
        },
      );
      console.log(
        `${s.dryRun ? '[dry run] ' : ''}GLEIF${s.publishDate ? ` (${s.publishDate.slice(0, 10)})` : ''}: ${s.scanned} records scanned · ${s.india} Indian · ` +
          `${s.kept} kept (${s.companies} companies, ${s.llps} LLPs; ${s.itCode} with an IT industry code, ${s.foreignSubsidiaries} foreign subsidiaries) · ` +
          `skipped ${s.skippedInactive} inactive, ${s.skippedNoRegistration} without a CIN/LLPIN`,
      );
      if (s.regroup) {
        console.log(
          `entities: ${s.inserted} new, ${s.updated} refreshed · ${s.regroup.groups} groups · ${s.regroup.companiesCreated} companies created · ` +
            `${s.regroup.companiesClaimed} existing companies matched · ${s.regroup.emptyCompaniesDeleted} emptied companies removed · facets for ${s.facets}`,
        );
      }
      return 0;
    }
    const ids = what === 'vc' ? VC_LISTS.map((l) => l.id) : what === 'lists' ? Object.keys(BRAND_LISTS) : [what];
    for (const id of ids) if (!BRAND_LISTS[id]) throw new CmdError(`unknown list ${id} (known: ${Object.keys(BRAND_LISTS).join(', ')})`);
    const pages = pageFetcher();
    const llm = ids.some((id) => BRAND_LISTS[id]!.needsLlm) ? createLLM(ctx.env, ctx.config, db, log) : undefined;
    let failed = 0;
    for (const id of ids) {
      try {
        printBrandSummary(await importBrandList({ db, log, pages, llm }, id, { ...(v.url ? { urls: [v.url] } : {}), dryRun: !!v['dry-run'] }));
      } catch (err) {
        failed++;
        console.log(`${id}: failed: ${(err as Error).message}`);
      }
    }
    return failed === ids.length ? 1 : 0;
  }

  if (cmd === 'universe' && sub === 'stats') {
    const s = await universeStats(db);
    console.log(`${s.companies} companies (${s.tracked} tracked) · ${s.entities} registered entities (${s.linkedEntities} linked)`);
    const kv = (o: Record<string, number>) => Object.entries(o).map(([k, n]) => `${k} ${n}`).join(' · ');
    console.log(`tech: ${kv(s.byTech)}`);
    console.log(`segments: ${kv(s.bySegment)}`);
    console.log(`lists: ${kv(s.byList)}`);
    return 0;
  }

  if (cmd === 'universe' && sub === 'regroup') {
    const r = await regroupEntities(db, log);
    const n = await recomputeFacets(db);
    console.log(`${r.groups} groups · ${r.companiesCreated} companies created · ${r.emptyCompaniesDeleted} emptied companies removed · facets for ${n}`);
    return 0;
  }

  if (cmd === 'universe' && sub === 'facets') {
    const n = await recomputeFacets(db);
    console.log(`recomputed facets for ${n} companies`);
    return 0;
  }

  if (cmd === 'companies' && sub === 'find') {
    const f: CompanyQuery = {
      q: v.q,
      tech: split(v.tech) as CompanyQuery['tech'],
      segments: split(v.segment),
      cities: split(v.city),
      states: split(v.state),
      lists: split(v.list),
      investors: split(v.investor),
      industry: split(v.industry),
      hqCountry: v.hq,
      priority: split(v.priority),
      foundedFrom: v['founded-from'] ? Number(v['founded-from']) : undefined,
      foundedTo: v['founded-to'] ? Number(v['founded-to']) : undefined,
      hasJobs: v['has-jobs'] ? true : undefined,
      sort: (v.sort as CompanyQuery['sort']) ?? 'name',
      limit: v.limit ? Number(v.limit) : 50,
    };
    const r = await queryCompanies(db, f);
    if (v.json) {
      console.log(JSON.stringify(r, null, 2));
      return 0;
    }
    console.log(
      table(r.rows, [
        { header: 'ID', value: (c) => c.id.slice(0, 8) },
        { header: 'COMPANY', value: (c) => c.name, max: 32 },
        { header: 'TECH', value: (c) => c.tech },
        { header: 'SEGMENTS', value: (c) => c.segments.join(','), max: 30 },
        { header: 'CITIES', value: (c) => c.indiaCities.slice(0, 3).join(', '), max: 30 },
        { header: 'FOUNDED', value: (c) => String(c.foundedYear ?? '') },
        { header: 'JOBS', value: (c) => String(c.openJobs || '') },
        { header: 'LISTS', value: (c) => c.lists.filter((l) => l !== 'gleif').join(','), max: 30 },
      ]),
    );
    console.log(`\n${r.rows.length} of ${r.total}`);
    return 0;
  }

  if (cmd === 'companies' && sub === 'show') {
    if (!args[0]) throw new CmdError('missing <name|id>');
    const c = (await getCompanyDetail(db, await resolveCompany(db, args.join(' '))))!;
    console.log(`${c.name}${c.domain ? `  (${c.domain})` : ''}  [${c.id}]`);
    console.log(`tech ${c.tech} (${c.techReasons.join(', ') || 'no signal'}) · segments ${c.segments.join(', ') || '-'} · priority ${c.priority ?? '-'}${c.tracked ? ' · tracked' : ''}`);
    if (c.description) console.log(c.description);
    console.log(
      [
        c.industry && `industry ${c.industry}`,
        c.foundedYear && `founded ${c.foundedYear}`,
        c.hqCountry && `HQ ${c.hqCountry}`,
        c.parentName && `parent ${c.parentName}`,
        c.sizeBand && `size ${c.sizeBand}`,
        c.investors.length && `investors ${c.investors.join(', ')}`,
        c.indiaCities.length && `cities ${c.indiaCities.join(', ')}`,
      ]
        .filter(Boolean)
        .join(' · '),
    );
    console.log(`jobs ${c.openJobs} · contacts ${c.contacts} · boards ${c.sources.map((s) => `${s.atsType}:${s.boardToken}`).join(', ') || '-'}`);
    if (c.legalEntities.length) {
      console.log('\nRegistered entities:');
      for (const e of c.legalEntities) {
        console.log(`  ${e.registrationId ?? e.lei}  ${e.name}  ${[e.cinClass, e.industry, e.incorporationYear, e.state].filter(Boolean).join(' · ')}${e.linkedBy === 'user' ? '  (linked by you)' : ''}`);
      }
    }
    if (c.memberships.length) {
      console.log('\nOn lists:');
      for (const m of c.memberships) console.log(`  ${m.list}: ${m.name}${m.url ? `  ${m.url}` : ''}`);
    }
    return 0;
  }

  if (cmd === 'companies' && sub === 'priority') {
    const [ref, p] = [args.slice(0, -1).join(' '), args[args.length - 1]];
    if (!ref || !p || !['high', 'normal', 'low', 'none'].includes(p)) throw new CmdError('usage: quarry companies priority <name|id> high|normal|low|none');
    const id = await resolveCompany(db, ref);
    await setCompanyPriority(db, id, p === 'none' ? null : p);
    console.log(`priority ${p}`);
    return 0;
  }

  if (cmd === 'companies' && sub === 'link') {
    const [reg, ...rest] = args;
    const target = rest.join(' ');
    if (!reg || !target) throw new CmdError('usage: quarry companies link <CIN|LLPIN|LEI> <company name|id|none>');
    const [e] = await db.execute<{ id: string; companyId: string | null; name: string }>(
      sql`select id, company_id as "companyId", name from legal_entities where upper(registration_id) = upper(${reg}) or lei = upper(${reg}) limit 1`,
    );
    if (!e) throw new CmdError(`no registered entity ${reg}`);
    const to = target === 'none' ? null : await resolveCompany(db, target);
    await linkEntity(db, e.id, to);
    await recomputeFacets(db, { ids: [e.companyId, to].filter((x): x is string => !!x) });
    console.log(`${e.name} → ${to ? target : 'no company'}`);
    return 0;
  }

  throw new CmdError(`unknown command: ${cmd} ${sub ?? ''}`);
}
