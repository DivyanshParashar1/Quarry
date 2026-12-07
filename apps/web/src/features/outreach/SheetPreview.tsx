import type { RowStatus, SheetInfo, SingleField } from '@/api/importer';
import { FIELDS, labelsFor, type MappingState } from '@/lib/importMapping';
import { Glass } from '@/ui';
import { cn } from '@/lib/utils';

interface SheetPreviewProps {
  filename: string;
  sheet: SheetInfo;
  mapping: MappingState;
  active: SingleField;
  /** Status of each previewed row once the mapping is complete. */
  statuses: ReadonlyMap<number, RowStatus>;
  onAssign: (column: string) => void;
}

const activeLabel = (active: SingleField): string =>
  FIELDS.find((f) => f.key === active)?.label ?? '';

/** The uploaded sheet as a grid. Click a column header to assign it to the selected field. */
export function SheetPreview({
  filename,
  sheet,
  mapping,
  active,
  statuses,
  onAssign,
}: SheetPreviewProps) {
  const emailKey = mapping.fields.contactEmail;
  const contactedRows = sheet.preview
    .map((r) => r.rowNo)
    .filter((n) => statuses.get(n) === 'already_contacted');
  const mapped = new Set([...Object.values(mapping.fields), ...mapping.notes]);
  return (
    <Glass
      aria-label="Spreadsheet preview"
      className="flex max-w-[760px] min-w-0 flex-[1_1_560px] flex-col overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <div className="font-medium">{filename}</div>
          <div className="font-mono text-xs text-mute">
            {sheet.name} · {sheet.rowCount} rows · {sheet.columns.length} columns
          </div>
        </div>
        <span className="inline-flex h-6 items-center rounded-full border border-line bg-panel px-2.5 text-xs font-medium text-mute">
          Assigning: {activeLabel(active)}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-[13px]">
          <thead>
            <tr>
              <th scope="col" className="min-w-12 border-r border-line p-0">
                <div className="flex min-h-11 items-center bg-soft px-3 text-xs font-medium">#</div>
              </th>
              {sheet.columns.map((c) => (
                <th key={c.key} scope="col" className="min-w-[130px] border-r border-line p-0">
                  <button
                    type="button"
                    onClick={() => onAssign(c.key)}
                    className="flex min-h-11 w-full cursor-pointer flex-col gap-0.5 border-0 border-b border-line bg-soft px-3 py-1.5 text-left text-xs font-medium whitespace-nowrap text-ink hover:bg-brand-soft"
                  >
                    {c.header || `Column ${c.key.slice(1)}`}
                    <small className="min-h-3 text-[10px] font-medium text-brand">
                      {labelsFor(mapping, c.key).join(', ')}
                    </small>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.preview.map((row) => {
              const status = statuses.get(row.rowNo);
              return (
                <tr key={row.rowNo}>
                  <td className="border-b border-line px-3 py-2.5 font-mono text-mute tabular-nums">
                    {row.rowNo}
                  </td>
                  {sheet.columns.map((c, i) => {
                    const value = row.values[c.key] ?? '';
                    const missing =
                      c.key === emailKey &&
                      (status === 'missing_email' || status === 'invalid_email');
                    return (
                      <td
                        key={c.key}
                        className={cn(
                          'border-b border-l border-line px-3 py-2.5 whitespace-nowrap',
                          mapped.has(c.key) && 'bg-brand-soft',
                          missing && 'text-danger',
                          i === 0 && 'border-l-0',
                        )}
                      >
                        {missing && !value ? 'missing' : value}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-4 border-t border-line px-5 py-3 text-xs text-mute">
        <span>
          <span className="font-mono">1-{sheet.preview.length}</span> of{' '}
          <span className="font-mono">{sheet.rowCount}</span> shown
        </span>
        <span className="text-danger">Missing email</span>
        {contactedRows.length > 0 && (
          <span>
            Already contacted: row <span className="font-mono">{contactedRows.join(', ')}</span>
          </span>
        )}
      </div>
    </Glass>
  );
}
