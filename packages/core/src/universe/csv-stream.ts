/**
 * RFC 4180 records from a stream of text chunks, one record at a time (the GLEIF golden copy
 * is ~3.5M rows; parseCsv would hold it all in memory). Quoted fields may contain commas,
 * newlines and doubled quotes.
 */
export async function* csvRecords(chunks: AsyncIterable<string | Buffer>): AsyncGenerator<string[]> {
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let pendingQuote = false; // saw a quote inside a quoted field; next char decides
  let first = true;
  for await (const chunk of chunks) {
    let s = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (first) {
      s = s.replace(/^\uFEFF/, '');
      first = false;
    }
    for (let i = 0; i < s.length; i++) {
      const ch = s[i]!;
      if (pendingQuote) {
        pendingQuote = false;
        if (ch === '"') {
          field += '"';
          continue;
        }
        quoted = false; // closing quote; fall through to handle ch unquoted
      }
      if (quoted) {
        if (ch === '"') pendingQuote = true;
        else field += ch;
        continue;
      }
      if (ch === '"' && field === '') quoted = true;
      else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        field = '';
        if (row.length > 1 || row[0] !== '') yield row;
        row = [];
      } else if (ch !== '\r') field += ch;
    }
  }
  if (pendingQuote) quoted = false;
  if (quoted) throw new Error('unterminated quoted field');
  if (field !== '' || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') yield row;
  }
}

/** Records as objects keyed by the header row. */
export async function* csvObjects(chunks: AsyncIterable<string | Buffer>): AsyncGenerator<Record<string, string>> {
  let header: string[] | null = null;
  for await (const r of csvRecords(chunks)) {
    if (!header) {
      header = r;
      continue;
    }
    const o: Record<string, string> = {};
    for (let i = 0; i < header.length; i++) o[header[i]!] = r[i] ?? '';
    yield o;
  }
}
