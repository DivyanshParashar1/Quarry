import type { SheetColumn, SingleField } from '@/api/importer';
import { assignField, FIELDS, toggleNote, type MappingState } from '@/lib/importMapping';
import { Card, Eyebrow, Select } from '@/ui';
import { cn } from '@/lib/utils';

interface MappingFormProps {
  columns: SheetColumn[];
  mapping: MappingState;
  /** The field a click on a column header assigns to. */
  active: SingleField;
  onActive: (field: SingleField) => void;
  onChange: (next: MappingState) => void;
}

export function MappingForm({ columns, mapping, active, onActive, onChange }: MappingFormProps) {
  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Eyebrow>Map columns</Eyebrow>
        <span className="text-xs text-mute">
          Select a field, then click a column header in the preview to assign it.
        </span>
      </div>
      <div className="mt-3">
        {FIELDS.map((f) => {
          const isActive = f.key === active;
          return (
            <div
              key={f.key}
              className={cn(
                'grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-center gap-3 border-t border-line py-2.5',
                isActive && 'mx-[-12px] rounded-xl border-t-transparent bg-brand-soft px-3',
              )}
            >
              <button
                type="button"
                aria-pressed={isActive}
                onClick={() => onActive(f.key)}
                className="min-h-11 cursor-pointer border-0 bg-transparent p-0 text-left text-sm font-medium text-ink"
              >
                {f.label}{' '}
                <span className="font-normal text-mute">
                  {f.required ? 'Required' : 'Optional'}
                </span>
              </button>
              <Select
                aria-label={`Column for ${f.label}`}
                value={mapping.fields[f.key] ?? ''}
                onChange={(e) => onChange(assignField(mapping, f.key, e.target.value || null))}
              >
                <option value="">Not mapped</option>
                {columns.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.header || `Column ${c.key.slice(1)}`}
                  </option>
                ))}
              </Select>
            </div>
          );
        })}
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-start gap-3 border-t border-line py-2.5">
          <div className="flex min-h-11 items-center">
            Notes&nbsp;<span className="text-mute">(several columns)</span>
          </div>
          <div role="group" aria-label="Notes columns" className="flex flex-wrap gap-2">
            {columns.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={mapping.notes.includes(c.key)}
                onClick={() => onChange(toggleNote(mapping, c.key))}
                className={cn(
                  'min-h-9 cursor-pointer rounded-full border px-3 text-[13px]',
                  mapping.notes.includes(c.key)
                    ? 'border-brand bg-brand-soft text-ink'
                    : 'border-line bg-panel text-mute',
                )}
              >
                {c.header || `Column ${c.key.slice(1)}`}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}
