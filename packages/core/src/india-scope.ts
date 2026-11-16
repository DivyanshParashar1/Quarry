import { classifyLocationScope, isIndiaLocation, type LocationScope } from '@quarry/shared';
import { parseCsv } from './csv.js';
import { applyJobScopes, companiesForScope, deleteCompanies, listJobsForScope, type CompanyScopeRow, type DB } from '@quarry/db';

// Phase 25: the one-time cleanup. Every stored job is classified; jobs outside India are deleted, remote-only ones
// go to the unclear bucket, and companies whose jobs were all outside India are deleted (user decision 2026-11-16:
// automatic, once). Jobs added by hand are always kept. Companies from an India list or tagged India/GCC are never
// deleted, only their jobs abroad (user decision 2026-11-16: e.g. TCS, whose Greenhouse board is TCS UK).

/** Company lists that only hold companies in India. */
export const INDIA_COMPANY_LISTS = ['list:gcc-journal', 'list:internshala', 'list:hirect'];

/** A company known to be in India: from an India list, tagged india/gcc, or located in India. */
export function isIndiaCompany(c: Pick<CompanyScopeRow, 'tags' | 'location' | 'discoveredVia'>): boolean {
  if (c.discoveredVia && INDIA_COMPANY_LISTS.includes(c.discoveredVia)) return true;
  if (c.tags.some((t) => /^(india|gcc)$/i.test(t.trim()))) return true;
  return !!c.location && isIndiaLocation(c.location);
}

export interface PurgeResult {
  jobs: { india: number; unclear: number; outside: number; manual: number; userDecided: number };
  /** Companies deleted (or that would be, on a dry run). */
  companies: { id: string; name: string }[];
  /** Companies whose jobs were all abroad but which are kept as India companies (jobs deleted only). */
  keptIndiaCompanies: { id: string; name: string }[];
  applied: boolean;
}

export async function purgeNonIndia(db: DB, opts: { apply: boolean }): Promise<PurgeResult> {
  const rows = await listJobsForScope(db);
  const ids: Record<LocationScope, string[]> = { india: [], unclear: [], outside: [] };
  const manual: string[] = [];
  let userDecided = 0;
  const byCompany = new Map<string, { outside: number; total: number }>();
  for (const r of rows) {
    let scope: LocationScope;
    if (r.scopeDecidedBy === 'user') {
      // The user kept it from the unclear bucket: leave it alone, and it keeps its company.
      userDecided++;
      scope = 'india';
    } else if (r.manual || r.scopeDecidedBy === 'manual') {
      manual.push(r.id);
      scope = 'india';
    } else {
      scope = classifyLocationScope(r.locations, r.remotePolicy);
      ids[scope].push(r.id);
    }
    const c = byCompany.get(r.companyId) ?? { outside: 0, total: 0 };
    c.total++;
    if (scope === 'outside') c.outside++;
    byCompany.set(r.companyId, c);
  }
  const allAbroad = await companiesForScope(db, [...byCompany].filter(([, c]) => c.total > 0 && c.outside === c.total).map(([id]) => id));
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const pick = ({ id, name }: CompanyScopeRow) => ({ id, name });
  const companies = allAbroad.filter((c) => !isIndiaCompany(c)).map(pick).sort(byName);
  const keptIndiaCompanies = allAbroad.filter(isIndiaCompany).map(pick).sort(byName);
  if (opts.apply) {
    await applyJobScopes(db, { ...ids, manual });
    await deleteCompanies(db, companies.map((c) => c.id));
  }
  return {
    jobs: { india: ids.india.length, unclear: ids.unclear.length, outside: ids.outside.length, manual: manual.length, userDecided },
    companies,
    keptIndiaCompanies,
    applied: opts.apply,
  };
}

/**
 * Drop the rows naming these companies (first column, case-insensitive) from a companies CSV, keeping every other
 * line byte for byte. The seed file has one record per line, so a line-level filter is enough.
 */
export function removeCompaniesFromCsv(text: string, names: readonly string[]): { text: string; removed: number } {
  const drop = new Set(names.map((n) => n.trim().toLowerCase()));
  const lines = text.split('\n');
  const kept = lines.filter((line, i) => {
    if (i === 0 || !line.trim()) return true;
    const first = parseCsv(line)[0]?.[0]?.trim().toLowerCase();
    return !(first && drop.has(first));
  });
  return { text: kept.join('\n'), removed: lines.length - kept.length };
}
