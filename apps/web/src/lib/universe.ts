// Phase 26: filter state for the company universe ↔ /api/universe query string.

export interface UniverseFilter {
  q: string;
  tech: string[];
  segments: string[];
  cities: string[];
  states: string[];
  lists: string[];
  investors: string[];
  industry: string[];
  hqCountry: string;
  foundedFrom: string;
  foundedTo: string;
  priority: string[];
  hasJobs: boolean;
  hasContacts: boolean;
  sort: 'name' | 'founded' | 'jobs' | 'recent';
  offset: number;
}

export const PAGE_SIZE = 50;

export const DEFAULT_FILTER: UniverseFilter = {
  q: '',
  tech: ['likely', 'possible'],
  segments: [],
  cities: [],
  states: [],
  lists: [],
  investors: [],
  industry: [],
  hqCountry: '',
  foundedFrom: '',
  foundedTo: '',
  priority: [],
  hasJobs: false,
  hasContacts: false,
  sort: 'name',
  offset: 0,
};

export const SEGMENT_LABELS: Record<string, string> = {
  gcc: 'GCC',
  mnc: 'MNC',
  'big-tech': 'Big tech',
  startup: 'Startup',
  funded: 'Funded',
  unicorn: 'Unicorn',
  listed: 'Listed',
  'it-services': 'IT services',
};

/** Query string for /api/universe/companies (facets ignore paging and sort). */
export function universeParams(
  f: UniverseFilter,
  opts: { paging?: boolean } = { paging: true },
): string {
  const p = new URLSearchParams();
  const list = (k: string, v: string[]) => v.length && p.set(k, v.join(','));
  if (f.q.trim()) p.set('q', f.q.trim());
  list('tech', f.tech);
  list('segments', f.segments);
  list('cities', f.cities);
  list('states', f.states);
  list('lists', f.lists);
  list('investors', f.investors);
  list('industry', f.industry);
  list('priority', f.priority);
  if (f.hqCountry) p.set('hqCountry', f.hqCountry);
  if (/^\d{4}$/.test(f.foundedFrom)) p.set('foundedFrom', f.foundedFrom);
  if (/^\d{4}$/.test(f.foundedTo)) p.set('foundedTo', f.foundedTo);
  if (f.hasJobs) p.set('hasJobs', '1');
  if (f.hasContacts) p.set('hasContacts', '1');
  if (opts.paging) {
    p.set('sort', f.sort);
    p.set('limit', String(PAGE_SIZE));
    if (f.offset) p.set('offset', String(f.offset));
  }
  return p.toString();
}

export function toggle(xs: string[], x: string): string[] {
  return xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x];
}
