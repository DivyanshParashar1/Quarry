import { Card, Checkbox, Pill, Segmented, type Tone } from '@/ui';
import {
  contactStatus,
  primary,
  type CompanyContacts,
  type ContactDrafts,
  type ContactStatus,
  type ReviewFilter,
} from '@/lib/outreachReview';
import { cn } from '@/lib/utils';

const FILTERS: ReadonlyArray<{ value: ReviewFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'needs', label: 'Needs review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'contacted', label: 'Already contacted' },
];

const STATUS: Record<ContactStatus, { label: string; tone: Tone }> = {
  ready: { label: 'Ready', tone: 'neutral' },
  approved: { label: 'Approved', tone: 'ok' },
  scheduled: { label: 'Scheduled', tone: 'ok' },
  rejected: { label: 'Rejected', tone: 'error' },
  failed: { label: 'Failed', tone: 'error' },
};

export const statusOf = (c: ContactDrafts): { label: string; tone: Tone } =>
  STATUS[contactStatus(primary(c)?.status ?? 'pending')];

interface ContactListProps {
  groups: CompanyContacts[];
  filter: ReviewFilter;
  onFilter: (f: ReviewFilter) => void;
  selected: string | null;
  onSelect: (key: string) => void;
  checked: ReadonlySet<string>;
  onCheck: (key: string) => void;
  onCheckAll: () => void;
  shownCount: number;
}

export function ContactList({
  groups,
  filter,
  onFilter,
  selected,
  onSelect,
  checked,
  onCheck,
  onCheckAll,
  shownCount,
}: ContactListProps) {
  const allChecked =
    shownCount > 0 && groups.every((g) => g.contacts.every((c) => checked.has(c.key)));
  return (
    <Card
      className="max-w-[360px] flex-[1_1_300px] overflow-hidden"
      role="region"
      aria-label="Contacts"
    >
      <div className="flex flex-col gap-3 p-4">
        <Segmented label="Filter" options={FILTERS} value={filter} onChange={onFilter} />
        <label className="flex items-center gap-3 text-[13px]">
          <Checkbox checked={allChecked} onChange={onCheckAll} />
          Select all shown{' '}
          <span className="ml-auto font-mono text-mute tabular-nums">{checked.size} selected</span>
        </label>
      </div>
      {groups.map((g) => (
        <div key={g.companyName}>
          <div className="flex justify-between px-4 pt-3 pb-1">
            <h3 className="m-0 text-xs font-medium tracking-[0.06em] text-mute uppercase">
              {g.companyName}
            </h3>
            <span className="font-mono text-xs text-mute">{g.contacts.length}</span>
          </div>
          {g.contacts.map((c) => {
            const status = statusOf(c);
            return (
              <div
                key={c.key}
                className={cn(
                  'flex min-h-[60px] items-center gap-3 border-t border-line px-4 py-1',
                  c.key === selected && 'bg-soft',
                )}
              >
                <Checkbox
                  checked={checked.has(c.key)}
                  onChange={() => onCheck(c.key)}
                  aria-label={`Select ${c.contactName}`}
                />
                <button
                  type="button"
                  aria-pressed={c.key === selected}
                  onClick={() => onSelect(c.key)}
                  className="flex min-h-[52px] min-w-0 flex-1 cursor-pointer flex-col justify-center gap-0.5 border-0 bg-transparent p-0 text-left text-ink"
                >
                  <b className="truncate font-medium">{c.contactName}</b>
                  <span className="truncate text-xs text-mute">{c.contactEmail}</span>
                </button>
                <Pill tone={status.tone}>{status.label}</Pill>
              </div>
            );
          })}
        </div>
      ))}
      {shownCount === 0 && (
        <div className="px-4 py-8 text-center text-mute">No drafts match this filter.</div>
      )}
    </Card>
  );
}
