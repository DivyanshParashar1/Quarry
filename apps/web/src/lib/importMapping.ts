import type { ColumnMapping, CompanyGroup, RowStatus, SingleField } from '@/api/importer';

// Pure logic of the import screen: which column feeds which field, and which rows a selection commits.

export interface FieldDef {
  key: SingleField;
  label: string;
  required: boolean;
}

export const FIELDS: readonly FieldDef[] = [
  { key: 'companyName', label: 'Company name', required: true },
  { key: 'contactEmail', label: 'Contact email', required: true },
  { key: 'contactName', label: 'Contact name', required: false },
  { key: 'role', label: 'Role', required: false },
  { key: 'website', label: 'Website', required: false },
];

export interface MappingState {
  fields: Partial<Record<SingleField, string>>;
  notes: string[];
}

export const EMPTY_MAPPING: MappingState = { fields: {}, notes: [] };

export function fromSuggestion(m: ColumnMapping | null): MappingState {
  if (!m) return EMPTY_MAPPING;
  const { notes = [], ...fields } = m;
  return { fields, notes };
}

/** Take `column` away from every field and from notes (a column feeds one field). */
function release(state: MappingState, column: string): MappingState {
  const fields = Object.fromEntries(
    Object.entries(state.fields).filter(([, c]) => c !== column),
  ) as MappingState['fields'];
  return { fields, notes: state.notes.filter((c) => c !== column) };
}

/** Point `field` at `column` (or clear it with null). The column leaves whatever it fed before. */
export function assignField(
  state: MappingState,
  field: SingleField,
  column: string | null,
): MappingState {
  const cleared = column ? release(state, column) : state;
  const fields = { ...cleared.fields };
  if (column) fields[field] = column;
  else delete fields[field];
  return { fields, notes: cleared.notes };
}

/** Add the column to Notes, or remove it when it is already there. */
export function toggleNote(state: MappingState, column: string): MappingState {
  if (state.notes.includes(column))
    return { ...state, notes: state.notes.filter((c) => c !== column) };
  const cleared = release(state, column);
  return { fields: cleared.fields, notes: [...cleared.notes, column] };
}

export function isComplete(state: MappingState): boolean {
  return FIELDS.filter((f) => f.required).every((f) => !!state.fields[f.key]);
}

/** The body the server takes; null until company and email are both mapped. */
export function toRequest(state: MappingState): ColumnMapping | null {
  if (!isComplete(state)) return null;
  return { ...state.fields, ...(state.notes.length ? { notes: state.notes } : {}) };
}

export function labelsFor(state: MappingState, column: string): string[] {
  const labels = FIELDS.filter((f) => state.fields[f.key] === column).map((f) => f.label);
  return state.notes.includes(column) ? [...labels, 'Notes'] : labels;
}

type Counts = Record<RowStatus, number>;

/** Rows that can be drafted: fine rows, plus already-contacted ones when the user opted in. */
export function readyCount(counts: Counts, includeContacted: boolean): number {
  return counts.ok + (includeContacted ? counts.already_contacted : 0);
}

export const isDraftable = (status: RowStatus, includeContacted: boolean): boolean =>
  status === 'ok' || (includeContacted && status === 'already_contacted');

export interface SelectableCompany {
  name: string;
  contacts: number;
}

/** Companies with at least one draftable row. */
export function selectableCompanies(
  groups: CompanyGroup[],
  includeContacted: boolean,
): SelectableCompany[] {
  return groups
    .map((g) => ({
      name: g.companyName,
      contacts: g.rows.filter((r) => isDraftable(r.status, includeContacted)).length,
    }))
    .filter((c) => c.contacts > 0);
}

/** Row numbers to commit for the chosen companies. */
export function rowNosFor(
  groups: CompanyGroup[],
  chosen: ReadonlySet<string>,
  includeContacted: boolean,
): number[] {
  return groups
    .filter((g) => chosen.has(g.companyName))
    .flatMap((g) =>
      g.rows.filter((r) => isDraftable(r.status, includeContacted)).map((r) => r.rowNo),
    );
}
