import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadMapped, saveMapping, saveUpload } from './store.js';
import { reorderedWorkbook, startupsSheet } from './test-sheets.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'outreach-import-'));
});

const rejects = (p: Promise<unknown>, status: number, message: RegExp) =>
  expect(p).rejects.toMatchObject({ name: 'OutreachImportError', statusCode: status, message: expect.stringMatching(message) });

describe('upload store', () => {
  it('keeps the file under <dir>/<id>/ and describes every sheet', async () => {
    const up = await saveUpload(dir, { data: await reorderedWorkbook(), filename: 'My Targets.XLSX' });
    expect(up.sheets.map((s) => s.name)).toEqual(['Targets']);
    expect((await readdir(join(dir, up.importId))).sort()).toEqual(['meta.json', 'original.xlsx']);
    expect(JSON.parse(await readFile(join(dir, up.importId, 'meta.json'), 'utf8'))).toMatchObject({ id: up.importId, filename: 'My Targets.XLSX' });
  });

  it('refuses files it cannot read, storing nothing', async () => {
    await rejects(saveUpload(dir, { data: Buffer.from('x'), filename: 'old.xls' }), 415, /Save As \.xlsx/);
    await rejects(saveUpload(dir, { data: Buffer.from('x'), filename: 'x.pdf' }), 415, /unsupported/);
    await rejects(saveUpload(dir, { data: Buffer.from('not a zip'), filename: 'broken.xlsx' }), 422, /could not read/);
    expect(await readdir(dir)).toEqual([]);
  });

  it('saves a mapping that fits the sheet and loads it back with the grid', async () => {
    const { data } = await startupsSheet();
    const { importId } = await saveUpload(dir, { data, filename: 'startups.csv' });
    const mapping = { companyName: 'c3', contactEmail: 'c0', notes: ['c2'] };
    await saveMapping(dir, importId, { sheet: 'startups.csv', mapping });
    const loaded = await loadMapped(dir, importId);
    expect(loaded.mapping).toEqual(mapping);
    expect(loaded.sheet.rows).toHaveLength(10);
  });

  it('rejects an unknown import, sheet or column, and a missing mapping', async () => {
    const { data } = await startupsSheet();
    const { importId } = await saveUpload(dir, { data, filename: 'startups.csv' });
    await rejects(loadMapped(dir, '00000000-0000-4000-8000-000000000000'), 404, /no import/);
    await rejects(saveMapping(dir, importId, { sheet: 'Nope', mapping: { companyName: 'c3', contactEmail: 'c0' } }), 400, /no sheet "Nope"/);
    await rejects(saveMapping(dir, importId, { sheet: 'startups.csv', mapping: { companyName: 'c3', contactEmail: 'c99' } }), 400, /unknown column.*c99/);
    await rejects(loadMapped(dir, importId), 409, /no column mapping/);
  });
});
