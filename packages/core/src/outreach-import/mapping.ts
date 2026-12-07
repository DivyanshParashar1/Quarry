import { z } from 'zod';
import { OutreachImportError } from './errors.js';

// The user's column mapping: Quarry field → column key. Required: companyName +
// contactEmail. `notes` takes several columns. Plus deterministic header synonyms
// to prefill it (no LLM).

export const SINGLE_FIELDS = ['companyName', 'contactEmail', 'contactName', 'role', 'website'] as const;
export type SingleField = (typeof SINGLE_FIELDS)[number];

const colKey = z.string().trim().min(1).max(40);

export const mappingSchema = z
  .object({
    companyName: colKey,
    contactEmail: colKey,
    contactName: colKey.optional(),
    role: colKey.optional(),
    website: colKey.optional(),
    notes: z.array(colKey).max(20).optional(),
  })
  .strict();
export type ColumnMapping = z.infer<typeof mappingSchema>;

export interface MappableColumn {
  key: string;
  header: string;
}

/** Every column key the mapping uses, in field order. */
export function mappedKeys(m: ColumnMapping): string[] {
  return [...SINGLE_FIELDS.flatMap((f) => m[f] ?? []), ...(m.notes ?? [])];
}

/** Throws when the mapping names a column the sheet doesn't have or uses one column for two single fields. */
export function assertMappingFits(m: ColumnMapping, columns: MappableColumn[]): void {
  const known = new Set(columns.map((c) => c.key));
  const unknown = mappedKeys(m).filter((k) => !known.has(k));
  if (unknown.length) throw new OutreachImportError(`unknown column(s): ${[...new Set(unknown)].join(', ')}`);
  const singles = SINGLE_FIELDS.flatMap((f) => m[f] ?? []);
  if (new Set(singles).size !== singles.length) throw new OutreachImportError('one column cannot be mapped to two fields');
}

const SYNONYMS: Record<SingleField, RegExp> = {
  contactEmail: /^(contact |work |business |official )?(e-?mail|mail)( id| address| ?id)?$|^email\b|e-?mail address|mail id/i,
  companyName: /^(company|organi[sz]ation|employer|firm|startup|org|account)( name)?$|^company\b/i,
  contactName: /^((contact|person|founder|recipient|hr|poc|full)[ _-]?)?name$|^(contact|person|founder|recipient|poc)$|^contact name/i,
  role: /^(job |current )?(title|role|position|designation)$|^(contact )?(title|role|designation)\b/i,
  website: /^(web ?site|url|domain|site|web|homepage|company (url|site|website|domain))$|^website\b/i,
};

const NOTE_HEADER = /^(notes?|remarks?|comments?|description|about|context)$/i;

/**
 * A suggested mapping from header names alone: for each field the first column whose header
 * matches (a column is used once). Null when company or email can't be placed.
 */
export function suggestMapping(columns: MappableColumn[]): ColumnMapping | null {
  const free = [...columns];
  const take = (re: RegExp): string | undefined => {
    const i = free.findIndex((c) => re.test(c.header.trim()));
    return i < 0 ? undefined : free.splice(i, 1)[0]!.key;
  };
  const picks = {
    contactEmail: take(SYNONYMS.contactEmail),
    companyName: take(SYNONYMS.companyName),
    contactName: take(SYNONYMS.contactName),
    role: take(SYNONYMS.role),
    website: take(SYNONYMS.website),
  };
  const { companyName, contactEmail } = picks;
  if (!companyName || !contactEmail) return null;
  const notes = free.filter((c) => NOTE_HEADER.test(c.header.trim())).map((c) => c.key);
  return {
    companyName,
    contactEmail,
    ...(picks.contactName ? { contactName: picks.contactName } : {}),
    ...(picks.role ? { role: picks.role } : {}),
    ...(picks.website ? { website: picks.website } : {}),
    ...(notes.length ? { notes } : {}),
  };
}

/**
 * CLI `--map companyName=Company,contactEmail=Email,notes=Bio+Source`: a column is named by
 * its key (`c3`) or header (case-insensitive); several notes columns are joined with `+`.
 */
export function parseMapArg(arg: string, columns: MappableColumn[]): ColumnMapping {
  const find = (name: string): string => {
    const n = name.trim().toLowerCase();
    const hit = columns.find((c) => c.key.toLowerCase() === n) ?? columns.find((c) => c.header.trim().toLowerCase() === n);
    if (!hit) throw new OutreachImportError(`no column "${name}"; columns: ${columns.map((c) => c.header).join(', ')}`);
    return hit.key;
  };
  const raw: Record<string, unknown> = {};
  for (const pair of arg.split(',').filter((p) => p.trim())) {
    const eq = pair.indexOf('=');
    if (eq < 1) throw new OutreachImportError(`bad --map entry "${pair}" (use field=column)`);
    const field = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1);
    raw[field] = field === 'notes' ? value.split('+').map(find) : find(value);
  }
  const parsed = mappingSchema.safeParse(raw);
  if (!parsed.success) throw new OutreachImportError(parsed.error.issues.map((i) => `${i.path.join('.') || 'map'}: ${i.message}`).join('; '));
  return parsed.data;
}
