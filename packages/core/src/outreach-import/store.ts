import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { readSpreadsheet, UnsupportedFileError, type SheetGrid } from '../contact-import/read.js';
import { OutreachImportError } from './errors.js';
import { assertMappingFits, mappingSchema, type ColumnMapping } from './mapping.js';
import { columnsOf, describeSheet, parseSheet, type SheetInfo } from './sheet.js';

// An uploaded list lives in `<importsDir>/<id>/`: the file as uploaded
// (`original.<ext>`), `meta.json` and, once the user mapped columns, `mapping.json`.

const EXTENSIONS = ['.xlsx', '.xlsm', '.xls', '.csv', '.tsv', '.txt'];
const META = 'meta.json';
const MAPPING = 'mapping.json';

export interface ImportMeta {
  id: string;
  filename: string;
  uploadedAt: string;
}

export interface SavedMapping {
  sheet: string;
  mapping: ColumnMapping;
}

export interface UploadResult {
  importId: string;
  sheets: SheetInfo[];
}

const folder = (importsDir: string, id: string) => join(importsDir, id);

/** `original` plus the upload's own extension (which decides how it is read), if it is a known one. */
function storedName(filename: string): string {
  const ext = extname(filename).toLowerCase();
  return `original${EXTENSIONS.includes(ext) ? ext : ''}`;
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** Read a spreadsheet for this feature: unreadable or unsupported files are 4xx errors, not crashes. */
export async function readSheets(data: Uint8Array | Buffer, filename: string): Promise<SheetGrid[]> {
  try {
    const sheets = await readSpreadsheet(data, filename);
    if (!sheets.length) throw new OutreachImportError('the file has no sheets', 422);
    return sheets;
  } catch (err) {
    if (err instanceof OutreachImportError) throw err;
    if (err instanceof UnsupportedFileError) throw new OutreachImportError(err.message, 415);
    throw new OutreachImportError(`could not read the file: ${(err as Error).message}`, 422);
  }
}

export async function saveUpload(importsDir: string, file: { data: Buffer; filename: string }): Promise<UploadResult> {
  const sheets = await readSheets(file.data, file.filename);
  const id = randomUUID();
  await mkdir(folder(importsDir, id), { recursive: true });
  const meta: ImportMeta = { id, filename: file.filename, uploadedAt: new Date().toISOString() };
  await writeFile(join(folder(importsDir, id), storedName(file.filename)), file.data);
  await writeFile(join(folder(importsDir, id), META), JSON.stringify(meta, null, 2));
  return { importId: id, sheets: sheets.map(describeSheet) };
}

export async function loadImport(importsDir: string, id: string): Promise<{ meta: ImportMeta; sheets: SheetGrid[] }> {
  const meta = await readJson<ImportMeta>(join(folder(importsDir, id), META));
  if (!meta) throw new OutreachImportError(`no import ${id}`, 404);
  const data = await readFile(join(folder(importsDir, id), storedName(meta.filename)));
  // Read under the uploaded name: a CSV's sheet is named after its file, and must keep that name.
  return { meta, sheets: await readSheets(data, meta.filename) };
}

function sheetNamed(sheets: SheetGrid[], name: string): SheetGrid {
  const sheet = sheets.find((s) => s.name === name);
  if (!sheet) throw new OutreachImportError(`no sheet "${name}"; sheets: ${sheets.map((s) => s.name).join(', ')}`);
  return sheet;
}

export async function saveMapping(importsDir: string, id: string, body: { sheet: string; mapping: ColumnMapping }): Promise<SavedMapping> {
  const { sheets } = await loadImport(importsDir, id);
  assertMappingFits(body.mapping, columnsOf(parseSheet(sheetNamed(sheets, body.sheet))));
  await writeFile(join(folder(importsDir, id), MAPPING), JSON.stringify(body, null, 2));
  return body;
}

/** The sheet and mapping to import: the saved ones, with the sheet's grid. */
export async function loadMapped(importsDir: string, id: string): Promise<{ sheet: SheetGrid; mapping: ColumnMapping; sheetName: string }> {
  const { sheets } = await loadImport(importsDir, id);
  const saved = await readJson<SavedMapping>(join(folder(importsDir, id), MAPPING));
  if (!saved) throw new OutreachImportError('no column mapping yet: PUT /api/outreach-import/:id/mapping first', 409);
  const parsed = mappingSchema.parse(saved.mapping);
  return { sheet: sheetNamed(sheets, saved.sheet), mapping: parsed, sheetName: saved.sheet };
}
