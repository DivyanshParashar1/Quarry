import type { RowStatus } from '@/api/importer';
import { readyCount } from '@/lib/importMapping';
import { Button, Card, Eyebrow, Switch } from '@/ui';

interface FoundCardProps {
  rowCount: number;
  counts: Record<RowStatus, number> | null;
  includeContacted: boolean;
  onIncludeContacted: (on: boolean) => void;
  canContinue: boolean;
  onContinue: () => void;
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div>
      <div className="font-mono text-[40px] leading-none font-medium tracking-[-0.03em] tabular-nums">
        {value}
      </div>
      <div className="mt-1.5 text-mute">{label}</div>
    </div>
  );
}

export function FoundCard({
  rowCount,
  counts,
  includeContacted,
  onIncludeContacted,
  canContinue,
  onContinue,
}: FoundCardProps) {
  const dash = '-';
  return (
    <Card className="flex flex-col gap-4 p-6">
      <Eyebrow>What we found</Eyebrow>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(130px,100%),1fr))] gap-4">
        <Stat value={rowCount} label="rows found" />
        <Stat
          value={counts ? counts.missing_email + counts.invalid_email : dash}
          label="missing an email"
        />
        <Stat value={counts ? counts.already_contacted : dash} label="already contacted" />
        <Stat value={counts ? readyCount(counts, includeContacted) : dash} label="ready to draft" />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
        <div>
          Include already-contacted companies
          <div className="text-xs text-mute">
            Skipped by default. Anyone you chose here is still emailed from the account that first
            contacted them.
          </div>
        </div>
        <Switch
          label="Include already contacted"
          checked={includeContacted}
          onChange={onIncludeContacted}
        />
      </div>
      <div>
        <Button variant="primary" disabled={!canContinue} onClick={onContinue}>
          Select companies
        </Button>
        {!canContinue && (
          <span className="ml-3 text-xs text-mute">Map Company name and Contact email first.</span>
        )}
      </div>
    </Card>
  );
}
