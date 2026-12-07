// Phase 26: a company's filterable metadata, derived from its legal entities, the lists that
// name it, and what Quarry already knows (boards, jobs, contacts). Recomputed after every import,
// so it is never edited by hand; the user's own fields are `priority` and `tags`.
//
// tech:
//   likely   — software/IT industry code, a tech list (YC, VC portfolio, GCC list, unicorns, …),
//              or Quarry already has its job board / open jobs
//   possible — foreign-owned, an R&D / electronics / telecom code, or a list that doesn't say
//   unknown  — nothing points either way (most of the registry)
// segments (any number):
//   mnc        Indian entity of a foreign company (foreign-subsidiary CIN class or foreign parent)
//   gcc        on a GCC list or tagged gcc, or a captive centre: an IT/R&D-coded entity carrying its foreign
//              parent's brand (MNC R&D labs and captive tech centres look the same in the registry)
//   big-tech   part of a global big-tech group (BIG_TECH below)
//   startup    on a startup list (YC, VC portfolio, unicorns), or Indian, unlisted, IT code,
//              incorporated in the last 10 years
//   funded     on a VC portfolio, YC, or the unicorn list
//   unicorn    on the unicorn list
//   listed     a listed company (CIN starts with L)

import { leadingToken } from './names.js';

export interface EntityFacts {
  kind: string;
  cinClass: string | null;
  listed: boolean;
  itCode: boolean;
  techAdjacent: string | null;
  incorporationYear: number | null;
  state: string | null;
  cities: string[];
  industry: string | null;
  parentName: string | null;
  parentCountry: string | null;
  ultimateParentName: string | null;
  ultimateParentCountry: string | null;
}

export interface MembershipFacts {
  list: string;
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
  };
}

export interface CompanyFacts {
  name: string;
  tags: string[];
  hasBoard: boolean;
  openJobs: number;
  jobCities: string[];
  entities: EntityFacts[];
  memberships: MembershipFacts[];
}

export interface DerivedFacets {
  tech: 'likely' | 'possible' | 'unknown';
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

/** Global big-tech groups (by the brand word their Indian entities and parents start with). */
export const BIG_TECH = [
  'google', 'alphabet', 'microsoft', 'amazon', 'meta', 'facebook', 'apple', 'netflix', 'adobe', 'salesforce', 'oracle',
  'sap', 'ibm', 'intel', 'nvidia', 'qualcomm', 'cisco', 'uber', 'linkedin', 'atlassian', 'servicenow', 'vmware',
  'broadcom', 'amd', 'intuit', 'paypal', 'walmart', 'samsung', 'dell', 'hp', 'hewlett', 'texas', 'micron', 'nutanix',
  'workday', 'snowflake', 'databricks', 'stripe', 'airbnb', 'expedia', 'twitter', 'spotify',
];

const BIG_TECH_RE = new RegExp(`^(the\\s+)?(${BIG_TECH.join('|')})\\b`, 'i');

/** Lists whose members build or run software (see docs/companies.md). */
const TECH_LISTS = /^(yc|vc:|wikipedia:unicorns|wikipedia:it|gcc-)/;

export function sizeBand(employees: number | null): string | null {
  if (employees == null || employees <= 0) return null;
  if (employees <= 50) return '1-50';
  if (employees <= 200) return '51-200';
  if (employees <= 1000) return '201-1000';
  if (employees <= 5000) return '1001-5000';
  return '5000+';
}

const mostCommon = (xs: (string | null | undefined)[]): string | null => {
  const n = new Map<string, number>();
  for (const x of xs) if (x) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

const isForeign = (c: string | null | undefined) => !!c && c !== 'IN';

export function deriveFacets(c: CompanyFacts, currentYear = new Date().getFullYear()): DerivedFacets {
  const ents = c.entities;
  const mems = c.memberships;
  const memSeg = new Set(mems.flatMap((m) => m.data.segments ?? []));
  const tags = new Set(c.tags.map((t) => t.toLowerCase()));

  const itCode = ents.some((e) => e.itCode);
  const adjacent = ents.find((e) => e.techAdjacent)?.techAdjacent ?? null;
  const foreignParent = ents.find((e) => isForeign(e.ultimateParentCountry) || isForeign(e.parentCountry));
  const foreignClass = ents.some((e) => e.cinClass === 'FTC' || e.cinClass === 'FLC');
  const hqFromList = mems.map((m) => m.data.hqCountry).find(Boolean) ?? null;
  const mnc = !!foreignParent || foreignClass || isForeign(hqFromList);
  const listed = ents.some((e) => e.listed);

  const reasons: string[] = [];
  if (itCode) reasons.push('it-industry-code');
  const techLists = mems.filter((m) => m.data.tech === true || (m.data.tech == null && TECH_LISTS.test(m.list))).map((m) => m.list);
  if (techLists.length) reasons.push(...techLists.map((l) => `list:${l}`));
  if (c.hasBoard) reasons.push('job-board');
  if (c.openJobs > 0) reasons.push('open-jobs');
  if (tags.has('gcc') || tags.has('startup')) reasons.push('tagged');
  const likely = reasons.length > 0;
  if (!likely) {
    if (mnc) reasons.push('foreign-owned');
    if (adjacent) reasons.push(`${adjacent}-industry-code`);
    // On a startup/company list but judged non-tech (a D2C brand, a pharma maker): such firms still hire some engineers.
    if (mems.some((m) => m.data.tech === false || (m.data.tech == null && !TECH_LISTS.test(m.list)))) reasons.push('on-a-list');
  }
  const tech: DerivedFacets['tech'] = likely ? 'likely' : reasons.length ? 'possible' : 'unknown';

  const years = [...ents.map((e) => e.incorporationYear), ...mems.map((m) => m.data.foundedYear)].filter((y): y is number => !!y && y > 1800);
  const foundedYear = years.length ? Math.min(...years) : null;

  const segments = new Set<string>();
  if (mnc) segments.add('mnc');
  const foreignParentNames = ents.flatMap((e) => [
    isForeign(e.parentCountry) ? e.parentName : null,
    isForeign(e.ultimateParentCountry) ? e.ultimateParentName : null,
  ]).filter((n): n is string => !!n);
  // A captive centre carries its foreign parent's brand (Google India ← Google International, Target India ←
  // Target Corporation). A foreign-owned company with its own brand (PhonePe ← Walmart) is not a GCC.
  const brand = leadingToken(c.name);
  const captive = !!brand && foreignParentNames.some((p) => leadingToken(p) === brand);
  if (memSeg.has('gcc') || tags.has('gcc') || (captive && (itCode || adjacent === 'rnd'))) segments.add('gcc');
  if ((mnc && BIG_TECH_RE.test(c.name)) || memSeg.has('big-tech') || (captive && foreignParentNames.some((p) => BIG_TECH_RE.test(p)))) segments.add('big-tech');
  const recentIndianIt = !mnc && !listed && itCode && foundedYear != null && foundedYear >= currentYear - 10;
  if (memSeg.has('startup') || memSeg.has('funded') || memSeg.has('unicorn') || tags.has('startup') || recentIndianIt) segments.add('startup');
  if (memSeg.has('funded') || memSeg.has('unicorn')) segments.add('funded');
  if (memSeg.has('unicorn')) segments.add('unicorn');
  if (listed) segments.add('listed');

  const employees = Math.max(0, ...mems.map((m) => m.data.employees ?? 0)) || null;
  const foreignParentName = foreignParent ? (isForeign(foreignParent.ultimateParentCountry) ? foreignParent.ultimateParentName : foreignParent.parentName) : null;
  const hqCountry = foreignParent
    ? (isForeign(foreignParent.ultimateParentCountry) ? foreignParent.ultimateParentCountry : foreignParent.parentCountry)
    : (hqFromList ?? (ents.length ? 'IN' : null));

  const industry =
    mems.map((m) => m.data.industry).find(Boolean) ??
    mostCommon(ents.filter((e) => e.itCode).map((e) => e.industry)) ??
    mostCommon(ents.map((e) => e.industry));

  const cities = new Set([...ents.flatMap((e) => e.cities), ...mems.flatMap((m) => m.data.cities ?? []), ...c.jobCities]);
  return {
    tech,
    techReasons: reasons,
    segments: [...segments].sort(),
    industry: industry ?? null,
    hqCountry,
    parentName: foreignParentName ?? null,
    foundedYear,
    employees,
    sizeBand: sizeBand(employees),
    fundingStage: mems.map((m) => m.data.fundingStage).find(Boolean) ?? null,
    investors: [...new Set(mems.map((m) => m.data.investor).filter((x): x is string => !!x))].sort(),
    listed,
    indiaCities: [...cities].filter(Boolean).sort(),
    indiaStates: [...new Set(ents.map((e) => e.state).filter((s): s is string => !!s))].sort(),
    lists: [...new Set([...(ents.length ? ['gleif'] : []), ...mems.map((m) => m.list)])].sort(),
    description: mems.map((m) => m.data.description).find(Boolean) ?? null,
  };
}
