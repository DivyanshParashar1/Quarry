import { detectHeader } from '../contact-import/analyze.js';
import type { SheetGrid } from '../contact-import/read.js';
import { suggestMapping, type ColumnMapping } from './mapping.js';

// One sheet as the mapping screen needs it: columns (stable keys, header text,
// sample values), a preview, and a data-row accessor. Header detection is the
// contact import's (`detectHeader`); the column order is whatever the file has.

export interface SheetColumn {
  /** `c<index>`: stable for the file, what a mapping refers to. */
  key: string;
  header: string;
  /** Up to 3 distinct non-empty values. */
  sample: string[];
}

export interface PreviewRow {
  /** The row's number in the file (1-based), blank rows included. */
  rowNo: number;
  values: Record<string, string>;
}

export interface SheetInfo {
  name: string;
  /** 1-based row in the file the header was found on. */
  headerRow: number;
  columns: SheetColumn[];
  /** Data rows (rows with something in them, below the header). */
  rowCount: number;
  /** The first rows, as `PREVIEW_ROWS`. */
  preview: PreviewRow[];
  suggestedMapping: ColumnMapping | null;
}

export const PREVIEW_ROWS = 50;
const SAMPLE_VALUES = 3;

export const columnKey = (index: number): string => `c${index}`;

export interface ParsedSheet {
  name: string;
  /** 0-based index of the header row in the grid. */
  headerIdx: number;
  /** One per column, `''` where the header cell is empty. */
  headers: string[];
  /** Data rows: everything with a value below the header. */
  rows: PreviewRow[];
}

export function parseSheet(sheet: SheetGrid): ParsedSheet {
  const headerIdx = detectHeader(sheet.rows).row;
  const body = sheet.rows.slice(headerIdx + 1);
  const header = sheet.rows[headerIdx] ?? [];
  const width = Math.max(header.length, ...body.map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => header[i] ?? '');
  const rows = body.flatMap((cells, i): PreviewRow[] =>
    cells.some(Boolean) ? [{ rowNo: headerIdx + 2 + i, values: Object.fromEntries(headers.map((_, c) => [columnKey(c), cells[c] ?? ''])) }] : [],
  );
  return { name: sheet.name, headerIdx, headers, rows };
}

/** The columns worth mapping: headers with their samples, minus empty padding columns. */
export function columnsOf(parsed: ParsedSheet): SheetColumn[] {
  return parsed.headers
    .map((header, i): SheetColumn => {
      const key = columnKey(i);
      const sample = [...new Set(parsed.rows.map((r) => r.values[key]!).filter(Boolean))].slice(0, SAMPLE_VALUES);
      return { key, header: header || `Column ${i + 1}`, sample };
    })
    // A column with no header text and no values is padding, not data.
    .filter((c, i) => parsed.headers[i] || c.sample.length);
}

export function describeSheet(sheet: SheetGrid): SheetInfo {
  const parsed = parseSheet(sheet);
  const columns = columnsOf(parsed);
  return {
    name: sheet.name,
    headerRow: parsed.headerIdx + 1,
    columns,
    rowCount: parsed.rows.length,
    preview: parsed.rows.slice(0, PREVIEW_ROWS),
    suggestedMapping: suggestMapping(columns),
  };
}
