// Phase 26: brand-level company lists (YC, Wikipedia tables, VC portfolios, GCC directories).
// Each yields `UniverseBrand`s; import.ts attaches them to legal entities / companies and keeps
// the entry as a membership row (provenance). Every page goes through the robots-respecting
// PageFetcher, except Wikidata's query API (user decision 2026-11-16: use it although its
// robots.txt disallows /sparql for crawlers).

import { z } from 'zod';
import type { LLMClient, Logger } from '@quarry/shared';
import { normalizeDomain } from '../discovery/detect.js';
import { chunkText, htmlToText } from '../discovery/lists.js';
import type { PageFetcher } from '../discovery/page-fetcher.js';
import { USER_AGENT } from '../http.js';
import { canonicalCity, matchKey } from './names.js';

export interface UniverseBrand {
  list: string;
  /** Stable within the list (slug, or the brand key). */
  externalId: string;
  name: string;
  domain: string | null;
  url: string | null;
  /** CIN / LLPIN or LEI when the list knows it (Wikidata): matched to registered entities first. */
  registrationId?: string | null;
  lei?: string | null;
  linkedinSlug?: string | null;
  /** Does the list place it in India? null = the list doesn't say. */
  india: boolean | null;
  data: {
    tech?: boolean | null;
    segments?: string[];
    investor?: string | null;
    industry?: string | null;
    employees?: number | null;
    foundedYear?: number | null;
    fundingStage?: string | null;
    hqCountry?: string | null;
    cities?: string[];
    description?: string | null;
    [k: string]: unknown;
  };
}

export interface BrandListDeps {
  pages: PageFetcher;
  llm?: LLMClient | undefined;
  log: Logger;
  /** Plain fetch for official APIs (Wikidata). */
  fetch?: typeof fetch;
}

export interface BrandList {
  id: string;
  description: string;
  needsLlm: boolean;
  urls: string[];
  collect(deps: BrandListDeps, urls?: string[]): Promise<UniverseBrand[]>;
}

// ---------------------------------------------------------------------------
// YC (yc-oss static JSON)
// ---------------------------------------------------------------------------

const ycCompany = z
  .object({
    id: z.number().optional(),
    name: z.string(),
    slug: z.string().optional(),
    website: z.string().nullable().optional(),
    all_locations: z.string().nullable().optional(),
    regions: z.array(z.string()).nullable().optional(),
    one_liner: z.string().nullable().optional(),
    team_size: z.number().nullable().optional(),
    industry: z.string().nullable().optional(),
    batch: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    stage: z.string().nullable().optional(),
    launched_at: z.number().nullable().optional(),
    isHiring: z.boolean().nullable().optional(),
    url: z.string().nullable().optional(),
  })
  .passthrough();

export function parseYc(json: unknown): UniverseBrand[] {
  const out: UniverseBrand[] = [];
  for (const raw of z.array(z.unknown()).parse(json)) {
    const c = ycCompany.safeParse(raw);
    if (!c.success) continue;
    const d = c.data;
    const where = [...(d.regions ?? []), d.all_locations ?? ''].join('; ');
    if (!/\bindia\b/i.test(where)) continue;
    if (d.status && /^inactive$/i.test(d.status.trim())) continue;
    const cities = (d.all_locations ?? '')
      .split(';')
      .map((p) => p.trim())
      .filter((p) => /india/i.test(p))
      .map((p) => canonicalCity(p.split(',')[0]))
      .filter((x): x is string => !!x);
    out.push({
      list: 'yc',
      externalId: d.slug ?? String(d.id ?? matchKey(d.name)),
      name: d.name.trim(),
      domain: d.website ? normalizeDomain(d.website) : null,
      url: d.url ?? null,
      india: true,
      data: {
        tech: true,
        segments: ['startup', 'funded'],
        investor: 'Y Combinator',
        industry: d.industry ?? null,
        employees: d.team_size ?? null,
        foundedYear: d.launched_at ? new Date(d.launched_at * 1000).getUTCFullYear() : null,
        fundingStage: d.stage ?? null,
        cities,
        description: d.one_liner ?? null,
        batch: d.batch ?? null,
        status: d.status ?? null,
        hiring: d.isHiring ?? null,
      },
    });
  }
  return out;
}

export const ycBrandList: BrandList = {
  id: 'yc',
  description: 'Y Combinator companies located in India (yc-oss static API), any status except inactive.',
  needsLlm: false,
  urls: ['https://yc-oss.github.io/api/companies/all.json'],
  async collect(deps, urls) {
    const out: UniverseBrand[] = [];
    for (const url of urls ?? this.urls) {
      const page = await deps.pages.get(url, { accept: 'application/json', maxBytes: 64_000_000 });
      if (page.status !== 200) throw new Error(`${url} -> ${page.status}`);
      out.push(...parseYc(JSON.parse(page.body)));
    }
    return out;
  },
};

// ---------------------------------------------------------------------------
// Wikipedia tables (/wiki/ pages; robots.txt allows them)
// ---------------------------------------------------------------------------

const decode = (s: string) =>
  s
    .replace(/<sup[\s\S]*?<\/sup>/gi, '')
    .replace(/<br\s*\/?>/gi, '; ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\[\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Rows of every `wikitable` on a page, as {header: cell} objects; rowspan cells are repeated down. */
export function wikiTables(html: string): Array<Array<Record<string, string>>> {
  const tables = html.match(/<table class="[^"]*wikitable[^"]*"[\s\S]*?<\/table>/g) ?? [];
  return tables.map((t) => {
    const rows = t.match(/<tr[\s\S]*?<\/tr>/g) ?? [];
    let header: string[] = [];
    const out: Array<Record<string, string>> = [];
    let pending = new Map<number, { text: string; left: number }>();
    for (const r of rows) {
      const raw = [...r.matchAll(/<(td|th)([^>]*)>([\s\S]*?)<\/\1>/g)].map((m) => ({
        th: m[1] === 'th',
        span: Number(/rowspan="?(\d+)/.exec(m[2]!)?.[1] ?? 1),
        text: decode(m[3]!),
      }));
      if (raw.length && raw.every((c) => c.th) && !pending.size) {
        header = raw.map((c) => c.text);
        continue;
      }
      const cells: string[] = [];
      const next = new Map<number, { text: string; left: number }>();
      let k = 0;
      for (let col = 0; col < Math.max(header.length, raw.length + pending.size); col++) {
        const p = pending.get(col);
        if (p) {
          cells.push(p.text);
          if (p.left > 1) next.set(col, { text: p.text, left: p.left - 1 });
          continue;
        }
        const c = raw[k++];
        if (!c) break;
        cells.push(c.text);
        if (c.span > 1) next.set(col, { text: c.text, left: c.span - 1 });
      }
      pending = next;
      out.push(Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])));
    }
    return out;
  });
}

const pick = (row: Record<string, string>, re: RegExp) => Object.entries(row).find(([k]) => re.test(k))?.[1] ?? '';

export function parseWikiUnicorns(html: string): UniverseBrand[] {
  const out: UniverseBrand[] = [];
  for (const table of wikiTables(html)) {
    for (const row of table) {
      const name = pick(row, /^company$/i);
      const country = pick(row, /^country/i);
      if (!name || !/\bindia\b/i.test(country)) continue;
      const exit = pick(row, /^exit reason/i);
      out.push({
        list: 'wikipedia:unicorns',
        externalId: matchKey(name),
        name,
        domain: null,
        url: 'https://en.wikipedia.org/wiki/List_of_unicorn_startup_companies',
        india: true,
        data: {
          tech: null,
          segments: exit ? ['funded'] : ['startup', 'funded', 'unicorn'],
          industry: pick(row, /^industry/i) || null,
          valuationUsdBn: Number(pick(row, /valuation\(/i).replace(/[^0-9.]/g, '')) || null,
          exit: exit || null,
        },
      });
    }
  }
  return out;
}

export function parseWikiIndianIt(html: string): UniverseBrand[] {
  const out: UniverseBrand[] = [];
  for (const table of wikiTables(html)) {
    for (const row of table) {
      const name = pick(row, /^(name|it services company)$/i);
      if (!name) continue;
      const head = Number((/[\d,]+/.exec(pick(row, /^headcount/i).replace(/\(.*?\)/g, ''))?.[0] ?? '').replace(/,/g, '')) || null;
      const city = canonicalCity(pick(row, /^city$/i).split(/[,;]/)[0]);
      const hq = pick(row, /^headquarters$/i);
      out.push({
        list: 'wikipedia:it',
        externalId: matchKey(name),
        name,
        domain: null,
        url: 'https://en.wikipedia.org/wiki/List_of_Indian_IT_companies',
        india: true,
        data: {
          tech: true,
          segments: ['it-services'],
          industry: 'Software & IT services',
          employees: head,
          cities: city ? [city] : [],
          headquarters: hq || null,
        },
      });
    }
  }
  // The same company appears in several tables (by income, by market cap, …).
  const seen = new Map<string, UniverseBrand>();
  for (const b of out) {
    const prev = seen.get(b.externalId);
    if (!prev) seen.set(b.externalId, b);
    else {
      prev.data.employees ??= b.data.employees ?? null;
      prev.data.cities = [...new Set([...(prev.data.cities ?? []), ...(b.data.cities ?? [])])];
    }
  }
  return [...seen.values()];
}

function wikiList(id: string, title: string, description: string, parse: (html: string) => UniverseBrand[]): BrandList {
  return {
    id,
    description,
    needsLlm: false,
    urls: [`https://en.wikipedia.org/wiki/${title}`],
    async collect(deps, urls) {
      const out: UniverseBrand[] = [];
      for (const url of urls ?? this.urls) {
        const page = await deps.pages.get(url, { maxBytes: 8_000_000 });
        if (page.status !== 200) throw new Error(`${url} -> ${page.status}`);
        out.push(...parse(page.body));
      }
      return out;
    },
  };
}

export const wikiUnicornList = wikiList(
  'wikipedia:unicorns',
  'List_of_unicorn_startup_companies',
  'Indian rows of Wikipedia\'s unicorn list (current and exited).',
  parseWikiUnicorns,
);
export const wikiItList = wikiList(
  'wikipedia:it',
  'List_of_Indian_IT_companies',
  'Wikipedia\'s list of Indian IT companies (headcount, city).',
  parseWikiIndianIt,
);

// ---------------------------------------------------------------------------
// Wikidata (official SPARQL API; ~1.4k Indian items with a LinkedIn page or a CIN)
// ---------------------------------------------------------------------------

export const WIKIDATA_QUERY = `SELECT ?c ?cLabel ?web ?li ?inception ?emp ?cin ?lei (GROUP_CONCAT(DISTINCT ?typeLabel; separator="|") AS ?types) (GROUP_CONCAT(DISTINCT ?indLabel; separator="|") AS ?industries) WHERE {
  { ?c wdt:P17 wd:Q668 ; wdt:P4264 ?li . } UNION { ?c wdt:P10183 ?cin0 . }
  OPTIONAL { ?c wdt:P4264 ?li } OPTIONAL { ?c wdt:P856 ?web } OPTIONAL { ?c wdt:P571 ?inception } OPTIONAL { ?c wdt:P1128 ?emp }
  OPTIONAL { ?c wdt:P10183 ?cin } OPTIONAL { ?c wdt:P1278 ?lei }
  OPTIONAL { ?c wdt:P31 ?type . ?type rdfs:label ?typeLabel FILTER(lang(?typeLabel)="en") }
  OPTIONAL { ?c wdt:P452 ?ind . ?ind rdfs:label ?indLabel FILTER(lang(?indLabel)="en") }
  ?c rdfs:label ?cLabel FILTER(lang(?cLabel)="en")
} GROUP BY ?c ?cLabel ?web ?li ?inception ?emp ?cin ?lei`;

const COMPANY_TYPE = /business|compan|enterprise|corporation|startup|subsidiar|conglomerate|bank|website|software|internet|online|platform|marketplace|brand|financial|technology|service/i;
const NOT_COMPANY = /nonprofit|non-governmental|universit|college|school|educational|institute|government|ministry|agency|political|club|hospital|museum|charit|foundation|trust/i;
const TECH_WORDS = /software|internet|information technology|computer|e-?commerce|fintech|financial technology|technology|telecom|semiconductor|video game|artificial intelligence|cloud|saas|software as a service|online|website|platform|app\b|data/i;

const v = (b: Record<string, { value: string } | undefined>, k: string) => b[k]?.value ?? null;

export function parseWikidata(json: unknown): UniverseBrand[] {
  const rows = z.object({ results: z.object({ bindings: z.array(z.record(z.object({ value: z.string() }).passthrough())) }) }).parse(json).results.bindings;
  const byId = new Map<string, UniverseBrand>();
  for (const b of rows) {
    const qid = (v(b, 'c') ?? '').replace(/^.*\//, '');
    const name = v(b, 'cLabel');
    if (!qid || !name || /^Q\d+$/.test(name)) continue;
    const types = v(b, 'types') ?? '';
    const industries = v(b, 'industries') ?? '';
    if (!COMPANY_TYPE.test(types) || (NOT_COMPANY.test(types) && !/compan|business|enterprise/i.test(types.replace(/nonprofit organization/g, '')))) continue;
    if (/nonprofit|non-governmental|universit|college/i.test(types)) continue;
    const prev = byId.get(qid);
    const emp = Number(v(b, 'emp')) || null;
    const year = v(b, 'inception') ? Number(v(b, 'inception')!.slice(0, 4)) || null : null;
    const web = v(b, 'web');
    if (prev) {
      prev.domain ??= web ? normalizeDomain(web) : null;
      prev.data.employees = Math.max(prev.data.employees ?? 0, emp ?? 0) || null;
      continue;
    }
    byId.set(qid, {
      list: 'wikidata',
      externalId: qid,
      name,
      domain: web ? normalizeDomain(web) : null,
      url: `https://www.wikidata.org/wiki/${qid}`,
      registrationId: v(b, 'cin'),
      lei: v(b, 'lei'),
      linkedinSlug: v(b, 'li'),
      india: true,
      data: {
        tech: TECH_WORDS.test(`${types} ${industries}`) ? true : null,
        industry: industries.split('|')[0] || null,
        employees: emp,
        foundedYear: year,
        types: types || null,
      },
    });
  }
  return [...byId.values()];
}

export const wikidataList: BrandList = {
  id: 'wikidata',
  description: 'Indian companies on Wikidata with a LinkedIn page or a CIN (official SPARQL API).',
  needsLlm: false,
  urls: ['https://query.wikidata.org/sparql'],
  async collect(deps, urls) {
    const f = deps.fetch ?? fetch;
    const url = `${(urls ?? this.urls)[0]}?query=${encodeURIComponent(WIKIDATA_QUERY)}`;
    const res = await f(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`wikidata -> ${res.status}`);
    return parseWikidata(await res.json());
  },
};

// ---------------------------------------------------------------------------
// LLM-read pages (VC portfolios, GCC directories). User decision 2026-11-16: use the
// configured provider (Claude Code) for these.
// ---------------------------------------------------------------------------

const extractedBrands = z.object({
  companies: z
    .array(
      z.object({
        name: z.string().min(1),
        domain: z.string().nullable(),
        india: z.boolean().nullable(),
        tech: z.boolean().nullable(),
        sector: z.string().nullable(),
        description: z.string().nullable(),
        city: z.string().nullable(),
      }),
    )
    .max(500),
});

const BRAND_SYSTEM = `You read the text of a web page that lists companies (a venture-capital portfolio, or a directory of companies) and return every company the page lists.
Rules:
- Only companies the page presents as listed entries (portfolio companies, directory entries). Not the publisher, investors, partners, people, ads, or navigation.
- name: the company's name as the page writes it.
- domain: only when the page text shows the company's website; otherwise null.
- india: true when the page says the company is based in or operates in India; false when it says it is elsewhere (e.g. "Indonesian", "US-based") and does not mention India; null when the page doesn't say.
- tech: true when the description shows it builds software, internet, data or deep-tech products (it employs software engineers); false when it is clearly a non-tech business (a consumer brand, a pharma maker, a restaurant chain); null when unclear.
- sector, description, city: from the page text only, else null. description at most 20 words.
Never invent companies or facts.`;

export interface LlmPageListSpec {
  id: string;
  description: string;
  urls: string[];
  segments: string[];
  investor?: string;
  /** Every entry is in India (an India-only directory). */
  indiaOnly?: boolean;
}

export function llmPageList(spec: LlmPageListSpec): BrandList {
  return {
    id: spec.id,
    description: spec.description,
    needsLlm: true,
    urls: spec.urls,
    async collect(deps, urls) {
      if (!deps.llm) throw new Error(`list ${spec.id} needs an LLM client`);
      const out: UniverseBrand[] = [];
      for (const url of urls ?? spec.urls) {
        const page = await deps.pages.get(url, { maxBytes: 6_000_000 });
        if (page.status !== 200) {
          deps.log.warn({ url, status: page.status }, 'universe list page not available');
          continue;
        }
        // Portfolio pages repeat each blurb (card + modal); drop repeated lines before chunking.
        const text = [...new Set(htmlToText(page.body).split('\n').map((l) => l.trim()).filter(Boolean))].join('\n');
        for (const chunk of chunkText(text, 6_000)) {
          const r = await deps.llm.generate({
            task: 'extract',
            system: BRAND_SYSTEM,
            prompt: `Page: ${page.url}\n\n${chunk}`,
            schema: extractedBrands,
            maxTokens: 8000,
          });
          for (const c of r.data.companies) {
            const city = c.city ? canonicalCity(c.city) : null;
            out.push({
              list: spec.id,
              externalId: matchKey(c.name),
              name: c.name.trim(),
              domain: c.domain ? normalizeDomain(c.domain) : null,
              url: page.url,
              india: spec.indiaOnly ? true : c.india,
              data: {
                tech: c.tech,
                segments: spec.segments,
                investor: spec.investor ?? null,
                industry: c.sector,
                description: c.description,
                cities: city ? [city] : [],
              },
            });
          }
        }
      }
      const seen = new Map<string, UniverseBrand>();
      for (const b of out) if (!seen.has(b.externalId)) seen.set(b.externalId, b);
      return [...seen.values()];
    },
  };
}

const vc = (key: string, investor: string, url: string): BrandList =>
  llmPageList({ id: `vc:${key}`, description: `${investor} portfolio (LLM-read).`, urls: [url], segments: ['startup', 'funded'], investor });

/** Server-rendered portfolio pages that were reachable on 2026-11-16 (Accel, Blume, Bessemer and Chiratae render in the browser only). */
export const VC_LISTS: BrandList[] = [
  vc('peakxv', 'Peak XV', 'https://www.peakxv.com/our-companies'),
  vc('elevation', 'Elevation Capital', 'https://elevationcapital.com/portfolio'),
  vc('lightspeed', 'Lightspeed', 'https://lsvp.com/portfolio/'),
  vc('z47', 'Z47', 'https://www.z47.com/portfolio'),
  vc('kalaari', 'Kalaari Capital', 'https://www.kalaari.com/portfolio/'),
  vc('stellaris', 'Stellaris Venture Partners', 'https://stellarisvp.com/portfolio/'),
  vc('3one4', '3one4 Capital', 'https://3one4capital.com/portfolio'),
  vc('prime', 'Prime Venture Partners', 'https://www.primevp.in/portfolio'),
  vc('inflexor', 'Inflexor Ventures', 'https://www.inflexor.vc/portfolio'),
  vc('nexus', 'Nexus Venture Partners', 'https://nexusvp.com/portfolio/'),
];

export const gccJournalBrandList = llmPageList({
  id: 'gcc-journal',
  description: 'Global Capability Centres in India (gccjournal.in directory), LLM-read.',
  urls: ['https://gccjournal.in/insights/list-of-global-capability-centers-gcc-in-india/'],
  segments: ['gcc'],
  indiaOnly: true,
});

export const BRAND_LISTS: Record<string, BrandList> = Object.fromEntries(
  [ycBrandList, wikiUnicornList, wikiItList, wikidataList, gccJournalBrandList, ...VC_LISTS].map((l) => [l.id, l]),
);
