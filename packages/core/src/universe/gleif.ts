// Phase 26: GLEIF golden copy → Indian legal entities.
//
// GLEIF publishes every Legal Entity Identifier record daily (CC0). The India slice is ~410k
// records; we keep active companies (CIN) and LLPs (LLPIN) — partnerships and proprietorships
// registered by GSTIN, trusts and funds are left out. Indian companies need an LEI once their
// bank borrowing passes ₹5 crore, so this is mostly established firms; new startups are often
// missing (lists fill those in). Parents come from the relationship-record file.

import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { z } from 'zod';
import { USER_AGENT } from '../http.js';
import { csvRecords } from './csv-stream.js';
import { LLPIN_RE, parseCin, STATE_CODES } from './cin.js';
import { canonicalCity } from './names.js';

export const GLEIF_LATEST_URL = 'https://goldencopy.gleif.org/api/v2/golden-copies/publishes/latest';

export interface GleifParent {
  lei: string;
  name: string | null;
  country: string | null;
}

export interface GleifEntity {
  lei: string;
  registrationId: string;
  kind: 'company' | 'llp';
  name: string;
  otherNames: string[];
  cinClass: string | null;
  listed: boolean;
  nicCode: string | null;
  industry: string | null;
  itCode: boolean;
  techAdjacent: 'rnd' | 'electronics' | 'telecom' | null;
  incorporationYear: number | null;
  state: string | null;
  cities: string[];
  postalCode: string | null;
  address: string | null;
  parent: GleifParent | null;
  ultimateParent: GleifParent | null;
  lastUpdate: Date | null;
}

const publishSchema = z.object({
  data: z.object({
    publish_date: z.string(),
    lei2: z.object({ full_file: z.object({ csv: z.object({ url: z.string().url(), size: z.number() }) }) }),
    rr: z.object({ full_file: z.object({ csv: z.object({ url: z.string().url(), size: z.number() }) }) }),
  }),
});

export interface GoldenCopy {
  publishDate: string;
  lei2Url: string;
  lei2Size: number;
  rrUrl: string;
  rrSize: number;
}

export async function latestGoldenCopy(fetchFn: typeof fetch = fetch): Promise<GoldenCopy> {
  const res = await fetchFn(GLEIF_LATEST_URL, { headers: { 'user-agent': USER_AGENT, accept: 'application/json' } });
  if (!res.ok) throw new Error(`GLEIF publishes: HTTP ${res.status}`);
  const d = publishSchema.parse(await res.json()).data;
  return { publishDate: d.publish_date, lei2Url: d.lei2.full_file.csv.url, lei2Size: d.lei2.full_file.csv.size, rrUrl: d.rr.full_file.csv.url, rrSize: d.rr.full_file.csv.size };
}

/** Download to `dest` (via a .part file); skipped when a file of the expected size is already there. */
export async function downloadFile(url: string, dest: string, expectedSize?: number, fetchFn: typeof fetch = fetch): Promise<'downloaded' | 'cached'> {
  if (expectedSize) {
    const s = await stat(dest).catch(() => null);
    if (s?.size === expectedSize) return 'cached';
  }
  await mkdir(dirname(dest), { recursive: true });
  const res = await fetchFn(url, { headers: { 'user-agent': USER_AGENT } });
  if (!res.ok || !res.body) throw new Error(`download ${url}: HTTP ${res.status}`);
  const part = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as WebReadableStream<Uint8Array>), createWriteStream(part));
  await rename(part, dest);
  return 'downloaded';
}

/** Text of the single CSV inside a zip (system `unzip -p`), or of a plain CSV file. */
export async function* readCsvFile(path: string): AsyncGenerator<string[]> {
  if (!path.endsWith('.zip')) {
    yield* csvRecords(createReadStream(path, { encoding: 'utf8' }));
    return;
  }
  const proc = spawn('unzip', ['-p', path], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
  const exited = new Promise<number>((resolve, reject) => {
    proc.on('error', reject);
    proc.on('close', (code) => resolve(code ?? 0));
  });
  proc.stdout.setEncoding('utf8');
  try {
    yield* csvRecords(proc.stdout);
  } finally {
    if (proc.exitCode === null) proc.kill();
  }
  const code = await exited;
  if (code !== 0 && code !== null && !proc.killed) throw new Error(`unzip ${path} failed (${code}): ${stderr.slice(0, 300)}`);
}

interface Rel {
  direct?: string;
  ultimate?: string;
}

/** child LEI → parent LEIs (active accounting-consolidation relationships). */
export async function readRelationships(rrPath: string): Promise<Map<string, Rel>> {
  const out = new Map<string, Rel>();
  let h: Record<string, number> | null = null;
  for await (const r of readCsvFile(rrPath)) {
    if (!h) {
      h = Object.fromEntries(r.map((c, i) => [c, i]));
      continue;
    }
    if (r[h['Relationship.RelationshipStatus']!] !== 'ACTIVE') continue;
    const type = r[h['Relationship.RelationshipType']!];
    const child = r[h['Relationship.StartNode.NodeID']!]!;
    const parent = r[h['Relationship.EndNode.NodeID']!]!;
    if (type === 'IS_DIRECTLY_CONSOLIDATED_BY') out.set(child, { ...out.get(child), direct: parent });
    else if (type === 'IS_ULTIMATELY_CONSOLIDATED_BY') out.set(child, { ...out.get(child), ultimate: parent });
  }
  return out;
}

const REGION_STATES: Record<string, string> = { ...STATE_CODES, DH: 'Dadra and Nagar Haveli and Daman and Diu' };

function regionState(region: string | undefined): string | null {
  const m = /^IN-([A-Z]{2})$/.exec((region ?? '').trim());
  return m ? (REGION_STATES[m[1]!] ?? null) : null;
}

export interface GleifReadSummary {
  scanned: number;
  india: number;
  kept: number;
  skippedInactive: number;
  skippedNoRegistration: number;
}

/**
 * One pass over the LEI file: Indian companies + LLPs, plus the name/country of every LEI that is
 * someone's parent (parents are often abroad, so they are not in the India slice).
 */
export async function readGleifIndia(lei2Path: string, rrPath: string): Promise<{ entities: GleifEntity[]; summary: GleifReadSummary }> {
  const rels = await readRelationships(rrPath);
  const parentLeis = new Set<string>();
  for (const r of rels.values()) {
    if (r.direct) parentLeis.add(r.direct);
    if (r.ultimate) parentLeis.add(r.ultimate);
  }
  const parents = new Map<string, GleifParent>();
  const entities: GleifEntity[] = [];
  const summary: GleifReadSummary = { scanned: 0, india: 0, kept: 0, skippedInactive: 0, skippedNoRegistration: 0 };
  let h: Record<string, number> | null = null;
  const col = (r: string[], name: string) => (r[h![name]!] ?? '').trim();

  for await (const r of readCsvFile(lei2Path)) {
    if (!h) {
      h = Object.fromEntries(r.map((c, i) => [c, i]));
      for (const need of ['LEI', 'Entity.LegalName', 'Entity.LegalAddress.Country', 'Entity.EntityStatus']) {
        if (!(need in h)) throw new Error(`GLEIF file has no ${need} column`);
      }
      continue;
    }
    summary.scanned++;
    const lei = col(r, 'LEI');
    const legalCountry = col(r, 'Entity.LegalAddress.Country');
    const hqCountry = col(r, 'Entity.HeadquartersAddress.Country');
    if (parentLeis.has(lei)) parents.set(lei, { lei, name: col(r, 'Entity.LegalName') || null, country: (hqCountry || legalCountry) || null });
    if (legalCountry !== 'IN' && hqCountry !== 'IN') continue;
    summary.india++;
    if (col(r, 'Entity.EntityStatus') !== 'ACTIVE') {
      summary.skippedInactive++;
      continue;
    }
    const reg = col(r, 'Entity.RegistrationAuthority.RegistrationAuthorityEntityID').toUpperCase();
    const cin = parseCin(reg);
    const llp = !cin && LLPIN_RE.test(reg);
    if (!cin && !llp) {
      summary.skippedNoRegistration++;
      continue;
    }
    const otherNames: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const n = col(r, `Entity.OtherEntityNames.OtherEntityName.${i}`);
      if (n) otherNames.push(n);
    }
    const cities = [...new Set([canonicalCity(col(r, 'Entity.HeadquartersAddress.City')), canonicalCity(col(r, 'Entity.LegalAddress.City'))].filter((c): c is string => !!c))];
    const created = col(r, 'Entity.EntityCreationDate');
    const rel = rels.get(lei);
    const address = [col(r, 'Entity.LegalAddress.FirstAddressLine'), col(r, 'Entity.LegalAddress.AdditionalAddressLine.1'), col(r, 'Entity.LegalAddress.City')]
      .filter(Boolean)
      .join(', ');
    entities.push({
      lei,
      registrationId: reg,
      kind: cin ? 'company' : 'llp',
      name: col(r, 'Entity.LegalName'),
      otherNames,
      cinClass: cin?.cinClass ?? null,
      listed: cin?.listed ?? false,
      nicCode: cin?.nicCode ?? null,
      industry: cin?.industry ?? null,
      itCode: cin?.itCode ?? false,
      techAdjacent: cin?.techAdjacent ?? null,
      incorporationYear: cin?.year ?? (created ? Number(created.slice(0, 4)) || null : null),
      state: cin?.state ?? regionState(col(r, 'Entity.LegalAddress.Region')) ?? regionState(col(r, 'Entity.HeadquartersAddress.Region')),
      cities,
      postalCode: col(r, 'Entity.LegalAddress.PostalCode') || null,
      address: address || null,
      parent: rel?.direct ? { lei: rel.direct, name: null, country: null } : null,
      ultimateParent: rel?.ultimate ? { lei: rel.ultimate, name: null, country: null } : null,
      lastUpdate: col(r, 'Registration.LastUpdateDate') ? new Date(col(r, 'Registration.LastUpdateDate')) : null,
    });
    summary.kept++;
  }
  for (const e of entities) {
    if (e.parent) e.parent = parents.get(e.parent.lei) ?? e.parent;
    if (e.ultimateParent) e.ultimateParent = parents.get(e.ultimateParent.lei) ?? e.ultimateParent;
  }
  return { entities, summary };
}
