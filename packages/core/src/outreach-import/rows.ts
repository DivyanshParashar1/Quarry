import type { ContactHistory } from '@quarry/db';
import { parseEmailCell } from '../contact-import/analyze.js';
import { normalizeCompanyName } from '../normalize.js';
import { SINGLE_FIELDS, type ColumnMapping } from './mapping.js';
import type { PreviewRow, SheetColumn } from './sheet.js';

// Mapped sheet rows → normalised import rows with a status. Pure: the "already
// contacted" lookup is passed in (`applyHistory`).

export const ROW_STATUSES = ['ok', 'missing_company', 'missing_email', 'invalid_email', 'duplicate_in_file', 'already_contacted'] as const;
export type RowStatus = (typeof ROW_STATUSES)[number];

export interface ContactedInfo {
  /** When the first mail to this address went out (ISO). */
  at: string;
  /** Sending address of that mail; null when unknown (older log rows). */
  from: string | null;
}

export interface OutreachImportRow {
  rowNo: number;
  companyName: string;
  /** Lower-cased when valid; the raw cell text (possibly empty) otherwise. */
  contactEmail: string;
  contactName: string | null;
  role: string | null;
  website: string | null;
  /** "Header: value" lines, one per filled notes column. */
  notes: string | null;
  status: RowStatus;
  contacted: ContactedInfo | null;
}

export type StatusCounts = Record<RowStatus, number>;

const cell = (r: PreviewRow, key: string | undefined): string => (key ? (r.values[key] ?? '').trim() : '');

function notesOf(r: PreviewRow, mapping: ColumnMapping, headers: Map<string, string>): string | null {
  const lines = (mapping.notes ?? []).flatMap((k) => (cell(r, k) ? [`${headers.get(k) ?? k}: ${cell(r, k)}`] : []));
  return lines.length ? lines.join('\n') : null;
}

/**
 * Normalise every row that has something in a mapped column. Status precedence:
 * missing company, missing email, invalid email, an address already used by an
 * earlier row (`duplicate_in_file`), else `ok`.
 */
export function normalizeRows(rows: PreviewRow[], columns: SheetColumn[], mapping: ColumnMapping): OutreachImportRow[] {
  const headers = new Map(columns.map((c) => [c.key, c.header]));
  const keys = [...SINGLE_FIELDS.flatMap((f) => mapping[f] ?? []), ...(mapping.notes ?? [])];
  const seen = new Set<string>();
  return rows
    .filter((r) => keys.some((k) => cell(r, k)))
    .map((r): OutreachImportRow => {
      const rawEmail = cell(r, mapping.contactEmail);
      const email = parseEmailCell(rawEmail)?.toLowerCase() ?? null;
      const companyName = cell(r, mapping.companyName);
      const status: RowStatus = !companyName ? 'missing_company' : !rawEmail ? 'missing_email' : !email ? 'invalid_email' : seen.has(email) ? 'duplicate_in_file' : 'ok';
      if (email) seen.add(email);
      return {
        rowNo: r.rowNo,
        companyName,
        contactEmail: email ?? rawEmail,
        contactName: cell(r, mapping.contactName) || null,
        role: cell(r, mapping.role) || null,
        website: cell(r, mapping.website) || null,
        notes: notesOf(r, mapping, headers),
        status,
        contacted: null,
      };
    });
}

/** Mark `ok` rows whose address was emailed before; they are skipped on commit unless asked for. */
export function applyHistory(rows: OutreachImportRow[], history: Map<string, ContactHistory>, defaultFrom: string | null): OutreachImportRow[] {
  return rows.map((r) => {
    const h = r.status === 'ok' ? history.get(r.contactEmail) : undefined;
    return h ? { ...r, status: 'already_contacted', contacted: { at: h.at.toISOString(), from: h.fromAddress ?? defaultFrom } } : r;
  });
}

export function countStatuses(rows: OutreachImportRow[]): StatusCounts {
  const counts = Object.fromEntries(ROW_STATUSES.map((s) => [s, 0])) as StatusCounts;
  for (const r of rows) counts[r.status]++;
  return counts;
}

export interface CompanyGroup {
  companyName: string;
  rows: OutreachImportRow[];
}

/** Rows grouped by company (names that normalise alike are one company), groups in name order. */
export function groupByCompany(rows: OutreachImportRow[]): CompanyGroup[] {
  const groups = new Map<string, CompanyGroup>();
  for (const r of rows) {
    const key = normalizeCompanyName(r.companyName) || r.companyName.toLowerCase();
    const g = groups.get(key) ?? { companyName: r.companyName, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.companyName.localeCompare(b.companyName));
}

/** "https://www.Acme.com/careers" / "acme.com" → "acme.com"; null when it isn't a host. */
export function websiteDomain(website: string | null): string | null {
  if (!website) return null;
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(website) ? website : `https://${website}`).hostname.toLowerCase().replace(/^www\./, '');
    return host.includes('.') ? host : null;
  } catch {
    return null;
  }
}

/** A contact name when the sheet has none: the address's local part ("asha.rao@x.co" → "Asha Rao"). */
export function nameFromEmail(email: string): string {
  const words = email.split('@')[0]!.split(/[^a-z0-9]+/i).filter(Boolean);
  return words.map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase()).join(' ') || email;
}
