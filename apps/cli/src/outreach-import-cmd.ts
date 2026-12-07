import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import {
  columnsOf,
  commitImportRows,
  countStatuses,
  groupByCompany,
  OutreachImportError,
  parseMapArg,
  parseSheet,
  readSheets,
  resolveRows,
  ROW_STATUSES,
  type OutreachImportRow,
} from '@quarry/core';
import { CmdError, type CmdCtx, type CmdValues } from './outreach-cmds.js';

const USAGE = 'usage: quarry outreach import <file.xlsx|file.csv> --map companyName=<col>,contactEmail=<col>[,contactName=<col>,role=<col>,website=<col>,notes=<col>+<col>] [--sheet <name>] [--dry-run]';

function printRows(rows: OutreachImportRow[], out: (s: string) => void): void {
  const counts = countStatuses(rows);
  out(`rows: ${rows.length} · ${ROW_STATUSES.map((s) => `${s} ${counts[s]}`).join(' · ')}`);
  for (const g of groupByCompany(rows)) {
    out(`${g.companyName || '(no company)'} (${g.rows.length})`);
    for (const r of g.rows) {
      const contacted = r.contacted ? ` — first mailed ${r.contacted.at.slice(0, 10)}${r.contacted.from ? ` from ${r.contacted.from}` : ''}` : '';
      out(`  row ${String(r.rowNo).padEnd(5)} ${r.status.padEnd(18)} ${r.contactEmail}${r.contactName ? ` (${r.contactName})` : ''}${contacted}`);
    }
  }
}

/** `quarry outreach import`: the API's mapping → rows → commit, for a file on disk (the file is not kept). */
export async function outreachImportCommand(file: string | undefined, v: CmdValues, c: CmdCtx): Promise<number> {
  if (!file) throw new CmdError(USAGE);
  try {
    const path = resolve(file);
    const sheets = await readSheets(readFileSync(path), basename(path));
    const sheet = v.sheet ? sheets.find((s) => s.name === v.sheet) : sheets.length === 1 ? sheets[0] : undefined;
    if (!sheet) throw new CmdError(`${v.sheet ? `no sheet "${v.sheet}"` : 'the file has several sheets: pick one with --sheet'} (${sheets.map((s) => s.name).join(', ')})`);
    const columns = columnsOf(parseSheet(sheet));
    if (!v.map) throw new CmdError(`${USAGE}\ncolumns of "${sheet.name}": ${columns.map((col) => col.header).join(', ')}`);

    const rows = await resolveRows(c.db, sheet, parseMapArg(v.map, columns), null);
    printRows(rows, c.out);
    if (v['dry-run']) {
      c.out('\nDry run: nothing written.');
      return 0;
    }
    const r = await commitImportRows(c.db, randomUUID(), rows);
    c.out(`\nimported: ${r.contactsCreated} new, ${r.contactsUpdated} updated contacts · ${r.companiesCreated} new, ${r.companiesMatched} existing companies · ${r.skipped.length} rows skipped (already-contacted rows are skipped)`);
    return 0;
  } catch (err) {
    throw err instanceof OutreachImportError ? new CmdError(err.message) : err;
  }
}
