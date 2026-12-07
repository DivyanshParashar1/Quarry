import {
  appendEvent,
  contactHistoryByEmail,
  importContact,
  listCompaniesForMatching,
  touchImportedCompany,
  upsertCompany,
  type DB,
} from '@quarry/db';
import type { SheetGrid } from '../contact-import/read.js';
import { normalizeCompanyName } from '../normalize.js';
import type { ColumnMapping } from './mapping.js';
import { applyHistory, countStatuses, groupByCompany, nameFromEmail, normalizeRows, websiteDomain, type CompanyGroup, type OutreachImportRow, type StatusCounts } from './rows.js';
import { columnsOf, parseSheet } from './sheet.js';
import { loadMapped } from './store.js';

// Mapping → rows → database. Used by the API (a stored upload) and the CLI (a file).

export const IMPORT_TAG_PREFIX = 'import:';

/** The sheet's rows under a mapping, with `already_contacted` marked from the sent-mail log and outreach threads. */
export async function resolveRows(db: DB, sheet: SheetGrid, mapping: ColumnMapping, defaultFrom: string | null): Promise<OutreachImportRow[]> {
  const parsed = parseSheet(sheet);
  const rows = normalizeRows(parsed.rows, columnsOf(parsed), mapping);
  const history = await contactHistoryByEmail(db, rows.filter((r) => r.status === 'ok').map((r) => r.contactEmail));
  return applyHistory(rows, history, defaultFrom);
}

export interface RowsPreview {
  sheet: string;
  mapping: ColumnMapping;
  counts: StatusCounts;
  companies: CompanyGroup[];
}

export async function previewImportRows(db: DB, importsDir: string, id: string, defaultFrom: string | null): Promise<RowsPreview> {
  const { sheet, mapping, sheetName } = await loadMapped(importsDir, id);
  const rows = await resolveRows(db, sheet, mapping, defaultFrom);
  return { sheet: sheetName, mapping, counts: countStatuses(rows), companies: groupByCompany(rows) };
}

export interface CommitOptions {
  /** Only these rows (by `rowNo`); default every row. */
  rowNos?: number[] | undefined;
  /** Also import rows whose address was emailed before; default skipped. */
  includeAlreadyContacted?: boolean | undefined;
}

export interface CommitResult {
  companiesCreated: number;
  companiesMatched: number;
  contactsCreated: number;
  contactsUpdated: number;
  skipped: Array<{ rowNo: number; reason: string }>;
  /** Every company the import created or matched, by the name the sheet gives it. */
  companies: Array<{ name: string; id: string }>;
}

const SKIP_REASON: Record<OutreachImportRow['status'], string | null> = {
  ok: null,
  already_contacted: null,
  missing_company: 'no company name',
  missing_email: 'no email address',
  invalid_email: 'invalid email address',
  duplicate_in_file: 'same address as an earlier row',
};

/** Why a selected row is not imported, or null when it is. */
function skipReason(r: OutreachImportRow, includeAlreadyContacted: boolean): string | null {
  if (r.status === 'already_contacted') return includeAlreadyContacted ? null : 'already contacted';
  return SKIP_REASON[r.status];
}

/** Existing companies by normalised name and by website domain. */
async function companyIndex(db: DB) {
  const all = await listCompaniesForMatching(db);
  const byName = new Map(all.map((c) => [normalizeCompanyName(c.name), c.id]));
  const byDomain = new Map(all.flatMap((c) => (c.domain ? [[c.domain.toLowerCase().replace(/^www\./, ''), c.id] as const] : [])));
  return { byName, byDomain };
}

/**
 * Write the selected rows: companies (matched by name, then website domain, else created) and
 * contacts (matched by email). Existing data is only ever completed, never blanked or replaced.
 * Everything touched is tagged with the import (`contacts.import_id`, company tag `import:<id>`).
 */
export async function commitImportRows(db: DB, importId: string, rows: OutreachImportRow[], opts: CommitOptions = {}): Promise<CommitResult> {
  const selected = opts.rowNos ? new Set(opts.rowNos) : null;
  const res: CommitResult = { companiesCreated: 0, companiesMatched: 0, contactsCreated: 0, contactsUpdated: 0, skipped: [], companies: [] };
  const importable: OutreachImportRow[] = [];
  for (const r of rows.filter((x) => !selected || selected.has(x.rowNo))) {
    const reason = skipReason(r, !!opts.includeAlreadyContacted);
    if (reason) res.skipped.push({ rowNo: r.rowNo, reason });
    else importable.push(r);
  }
  for (const n of selected ?? []) if (!rows.some((r) => r.rowNo === n)) res.skipped.push({ rowNo: n, reason: 'no such row' });

  const index = await companyIndex(db);
  const companyIds = new Map<string, string>();
  for (const group of groupByCompany(importable)) {
    const nameKey = normalizeCompanyName(group.companyName);
    const domain = group.rows.map((r) => websiteDomain(r.website)).find((d) => d !== null) ?? null;
    let id = index.byName.get(nameKey) ?? (domain ? index.byDomain.get(domain) : undefined);
    if (id) res.companiesMatched++;
    else {
      id = (await upsertCompany(db, { name: group.companyName, domain, notes: 'added by outreach import', discoveredVia: 'outreach_import' })).id;
      res.companiesCreated++;
    }
    await touchImportedCompany(db, id, { domain, tag: `${IMPORT_TAG_PREFIX}${importId}` });
    res.companies.push({ name: group.companyName, id });
    for (const r of group.rows) companyIds.set(r.contactEmail, id);
  }

  for (const r of importable) {
    const result = await importContact(db, {
      companyId: companyIds.get(r.contactEmail)!,
      name: r.contactName ?? nameFromEmail(r.contactEmail),
      email: r.contactEmail,
      role: r.role,
      notes: r.notes,
      importId,
    });
    if (result.outcome === 'conflict') res.skipped.push({ rowNo: r.rowNo, reason: `another contact named "${result.existing.name}" with a different address is already at ${r.companyName}` });
    else if (result.outcome === 'created') res.contactsCreated++;
    else res.contactsUpdated++;
  }
  await appendEvent(db, { kind: 'outreach.imported', subjectType: 'outreach_import', subjectId: importId, payload: { ...res, skipped: res.skipped.length } });
  return res;
}

export async function commitStoredImport(db: DB, importsDir: string, id: string, defaultFrom: string | null, opts: CommitOptions): Promise<CommitResult> {
  const { sheet, mapping } = await loadMapped(importsDir, id);
  return commitImportRows(db, id, await resolveRows(db, sheet, mapping, defaultFrom), opts);
}
