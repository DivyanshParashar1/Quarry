import type { GmailAccount } from '@/api/accounts';
import type { SelectableCompany } from '@/lib/importMapping';
import type { SessionConflict } from '@/api/importer';
import { Button, Card, Checkbox, ErrorNote, Eyebrow, Glass, LinkButton, Pill } from '@/ui';
import { buildHash } from '@/lib/route';
import { cn } from '@/lib/utils';

interface CompanyPickerProps {
  companies: SelectableCompany[];
  unchecked: ReadonlySet<string>;
  onToggle: (name: string) => void;
  onToggleAll: () => void;
}

export function CompanyPicker({ companies, unchecked, onToggle, onToggleAll }: CompanyPickerProps) {
  const chosen = companies.filter((c) => !unchecked.has(c.name)).length;
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between gap-3">
        <Eyebrow>Companies</Eyebrow>
        <label className="flex items-center gap-3 text-[13px]">
          <Checkbox checked={chosen === companies.length} onChange={onToggleAll} />
          Select all <span className="font-mono text-mute tabular-nums">{chosen} selected</span>
        </label>
      </div>
      <ul className="m-0 mt-2 max-h-80 list-none overflow-y-auto p-0">
        {companies.map((c) => (
          <li key={c.name} className="border-t border-line">
            <label className="flex min-h-12 cursor-pointer items-center gap-3 px-1">
              <Checkbox checked={!unchecked.has(c.name)} onChange={() => onToggle(c.name)} />
              <span className="flex-1">{c.name}</span>
              <span className="font-mono text-xs text-mute tabular-nums">
                {c.contacts} {c.contacts === 1 ? 'contact' : 'contacts'}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface AccountOptionProps {
  account: GmailAccount;
  dailyLimit: number | null;
  selected: boolean;
  onPick: () => void;
}

function AccountOption({ account, dailyLimit, selected, onPick }: AccountOptionProps) {
  const left =
    dailyLimit === null
      ? null
      : Math.max(0, dailyLimit - account.sentToday - account.scheduledToday);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onPick}
      className={cn(
        'flex w-full cursor-pointer items-start gap-3 rounded-[14px] border p-3.5 text-left text-ink',
        selected ? 'border-brand bg-brand-soft' : 'border-line bg-panel',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px]',
          selected ? 'border-brand' : 'border-mute',
        )}
      >
        {selected && <span className="size-2 rounded-full bg-brand" />}
      </span>
      <span>
        <b className="font-medium">{account.isDefault ? 'Primary' : account.alias}</b>{' '}
        <span className="font-mono text-[13px]">{account.address}</span>
        {left !== null && <span className="block text-xs text-mute">{left} sends left today</span>}
      </span>
    </button>
  );
}

interface SessionStartProps {
  companyCount: number;
  accounts: GmailAccount[];
  dailyLimit: number | null;
  account: string | null;
  onAccount: (address: string) => void;
  onBack: () => void;
  onStart: () => void;
  starting: boolean;
  started: boolean;
  error: unknown;
  conflicts: SessionConflict[];
}

/** One sending account per session; then drafting runs in the background. */
export function SessionStart({
  companyCount,
  accounts,
  dailyLimit,
  account,
  onAccount,
  onBack,
  onStart,
  starting,
  started,
  error,
  conflicts,
}: SessionStartProps) {
  return (
    <Glass className="flex flex-col gap-4 p-6">
      <div>
        <Eyebrow>Sending account for this session</Eyebrow>
        <p className="mt-1 mb-0 text-[13px] text-mute">
          <span className="font-mono">{companyCount}</span> companies selected. One account per
          session.
        </p>
      </div>
      <div role="radiogroup" aria-label="Sending account" className="flex flex-col gap-4">
        {accounts.map((a) => (
          <AccountOption
            key={a.alias}
            account={a}
            dailyLimit={dailyLimit}
            selected={account === a.address}
            onPick={() => a.address && onAccount(a.address)}
          />
        ))}
        {accounts.length === 0 && (
          <p className="m-0 text-[13px] text-mute">
            No Gmail account is connected. Run <code className="font-mono">quarry gmail auth</code>{' '}
            first.
          </p>
        )}
      </div>
      <ErrorNote error={error} />
      {conflicts.length > 0 && (
        <div role="alert" className="rounded-xl border border-line bg-soft p-3 text-[13px]">
          <b className="font-medium text-danger">
            Some contacts were first emailed from another account.
          </b>
          <ul className="m-0 mt-1 pl-5">
            {conflicts.map((c) => (
              <li key={c.email}>
                {c.contactName} at {c.companyName}: use{' '}
                <span className="font-mono">{c.firstEmailedFrom}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2.5">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button
          variant="primary"
          disabled={!account || companyCount === 0 || starting || started}
          onClick={onStart}
        >
          {started
            ? 'Drafting in background'
            : starting
              ? 'Starting...'
              : 'Draft all in background'}
        </Button>
      </div>
      {started && (
        <div className="flex flex-wrap items-center gap-3">
          <Pill tone="ok">Drafting started. You will see drafts as they finish.</Pill>
          <LinkButton size="sm" href={buildHash('/outreach')}>
            Review drafts
          </LinkButton>
        </div>
      )}
    </Glass>
  );
}
