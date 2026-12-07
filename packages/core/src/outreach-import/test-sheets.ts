import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { readSpreadsheet, type SheetGrid } from '../contact-import/read.js';

// Shared by the outreach-import tests (not exported from the package).

const FIX = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'outreach');

/** The startups.csv fixture: a title row, a blank row, the header on row 3, data on rows 4-10. */
export async function startupsSheet(): Promise<{ data: Buffer; grid: SheetGrid }> {
  const data = await readFile(join(FIX, 'startups.csv'));
  return { data, grid: (await readSpreadsheet(data, 'startups.csv'))[0]! };
}

/** An xlsx with reversed column order and the header on row 2. */
export async function reorderedWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Targets');
  ws.addRow(['Outreach targets 2026']);
  ws.addRow(['Role', 'E-mail', 'Organisation', 'Notes']);
  ws.addRow(['CEO', 'a@zed.com', 'Zed', 'friend of a friend']);
  ws.addRow(['CTO', 'b@zed.com', 'Zed', '']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
