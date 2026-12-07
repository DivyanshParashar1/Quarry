import { describe, expect, it } from 'vitest';
import { readSpreadsheet } from '../contact-import/read.js';
import { describeSheet } from './sheet.js';
import { reorderedWorkbook, startupsSheet } from './test-sheets.js';

describe('describeSheet', () => {
  it('finds the header below title rows and keeps the file column order', async () => {
    const info = describeSheet((await startupsSheet()).grid);
    expect(info.headerRow).toBe(3);
    expect(info.columns.map((c) => [c.key, c.header])).toEqual([
      ['c0', 'Email'],
      ['c1', 'Website'],
      ['c2', 'Remarks'],
      ['c3', 'Company Name'],
      ['c4', 'Contact'],
      ['c5', 'Designation'],
    ]);
    expect(info.columns[3]!.sample).toEqual(['Acme', 'Globex', 'Initech']);
    expect(info.rowCount).toBe(7);
    expect(info.preview[0]).toEqual({ rowNo: 4, values: { c0: 'asha@acme.com', c1: 'https://www.acme.com', c2: 'Seed stage', c3: 'Acme', c4: 'Asha Rao', c5: 'CEO' } });
    expect(info.preview.map((r) => r.rowNo)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(info.suggestedMapping).toMatchObject({ companyName: 'c3', contactEmail: 'c0' });
  });

  it('reads an xlsx whose columns are in another order and caps the preview at 50 rows', async () => {
    const grids = await readSpreadsheet(await reorderedWorkbook(), 'targets.xlsx');
    const info = describeSheet(grids[0]!);
    expect(info.name).toBe('Targets');
    expect(info.headerRow).toBe(2);
    expect(info.columns.map((c) => c.header)).toEqual(['Role', 'E-mail', 'Organisation', 'Notes']);
    expect(info.suggestedMapping).toEqual({ companyName: 'c2', contactEmail: 'c1', role: 'c0', notes: ['c3'] });

    const big = { name: 's', merged: [], rows: [['Email', 'Company'], ...Array.from({ length: 80 }, (_, i) => [`p${i}@x.co`, `Co ${i}`])] };
    const bigInfo = describeSheet(big);
    expect(bigInfo.rowCount).toBe(80);
    expect(bigInfo.preview).toHaveLength(50);
  });

  it('drops empty padding columns', () => {
    const info = describeSheet({ name: 's', merged: [], rows: [['Email', 'Company', '', ''], ['a@b.co', 'Acme', '', '']] });
    expect(info.columns.map((c) => c.header)).toEqual(['Email', 'Company']);
  });
});
