import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive } from 'lucide-react';
import { getSendingContext } from '@/api/accounts';
import { attachmentUrl, cancelScheduled, isPdf, listSent, type SentEmail } from '@/api/sent';
import { useDebounced } from '@/lib/useDebounced';
import {
  dayAndTime,
  emailTime,
  kindLabel,
  kindOf,
  kindTone,
  matchesSentFilter,
  nextStep,
  SENT_FILTERS,
  type SentFilter,
} from '@/lib/sent';
import { buildHash } from '@/lib/route';
import {
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  LinkButton,
  PageHeader,
  PdfView,
  Pill,
  Segmented,
  SidePanel,
  SkeletonRows,
  Table,
  Td,
  Th,
} from '@/ui';
import { cn } from '@/lib/utils';

const DEFAULT_ZONE = 'Asia/Kolkata';

function resumeIndex(e: SentEmail): number {
  return e.attachments.findIndex(isPdf);
}

function Row({
  email,
  zone,
  selected,
  onOpen,
}: {
  email: SentEmail;
  zone: string;
  selected: boolean;
  onOpen: () => void;
}) {
  const kind = kindOf(email);
  const at = email.status === 'scheduled' || email.sentAt ? dayAndTime(emailTime(email), zone) : '';
  const n = resumeIndex(email);
  return (
    <tr className={cn(selected && 'bg-soft')}>
      <Td>
        <div className="font-medium">{email.contactName ?? email.toName ?? email.toAddress}</div>
        <div className="font-mono text-xs text-mute">{email.toAddress}</div>
      </Td>
      <Td>{email.companyName ?? ''}</Td>
      <Td className="font-mono text-xs">{email.fromAddress ?? 'default account'}</Td>
      <Td>
        {n >= 0 ? (
          <button
            type="button"
            onClick={onOpen}
            aria-pressed={selected}
            className="min-h-11 cursor-pointer border-0 bg-transparent p-0 text-left font-mono text-[13px] text-brand underline underline-offset-[3px]"
          >
            {email.attachments[n]?.filename}
          </button>
        ) : (
          <span className="text-mute">none</span>
        )}
      </Td>
      <Td>
        <Pill tone={kindTone(kind)}>{kindLabel(kind)}</Pill>
        {at && <div className="mt-1 font-mono text-xs text-mute">{at}</div>}
      </Td>
      <Td className="text-[13px] text-mute">{nextStep(email)}</Td>
    </tr>
  );
}

export function SentPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<SentFilter>('all');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const search = useDebounced(q.trim(), 250);

  const context = useQuery({
    queryKey: ['sending-context'],
    queryFn: getSendingContext,
    retry: false,
  });
  const sent = useQuery({ queryKey: ['sent', search], queryFn: () => listSent(search) });
  const cancel = useMutation({
    mutationFn: cancelScheduled,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sent'] }),
  });

  const zone = context.data?.pacing.timezone ?? DEFAULT_ZONE;
  const rows = useMemo(
    () => (sent.data?.items ?? []).filter((e) => matchesSentFilter(e, filter)),
    [sent.data, filter],
  );
  const open = rows.find((e) => e.id === openId) ?? null;
  const openIndex = open ? resumeIndex(open) : -1;

  return (
    <div className="flex flex-1 flex-wrap items-start">
      <div className="flex min-w-0 flex-[1_1_640px] flex-col gap-5 px-8 pt-7 pb-10">
        <PageHeader
          title="Sent and tracking"
          subtitle="A contact is always emailed from the account that first contacted them."
        />
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Status filter"
            options={SENT_FILTERS}
            value={filter}
            onChange={setFilter}
          />
          <label className="flex-[0_1_240px]">
            <span className="sr-only">Filter by company or contact</span>
            <Input
              placeholder="Filter by company or contact"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
        </div>
        <ErrorNote error={sent.error ?? cancel.error} />
        <Card className="overflow-hidden">
          {sent.isPending ? (
            <SkeletonRows />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={Archive}
              title={filter === 'all' && !search ? 'Nothing sent yet' : 'Nothing matches'}
              action={
                filter === 'all' && !search ? (
                  <LinkButton variant="primary" href={buildHash('/outreach/import')}>
                    Import a list
                  </LinkButton>
                ) : undefined
              }
            >
              {filter === 'all' && !search
                ? 'Approved drafts appear here once the scheduler sends them.'
                : 'Clear the filter to see everything.'}
            </EmptyState>
          ) : (
            <Table className="min-w-[860px]">
              <thead>
                <tr>
                  <Th>Contact</Th>
                  <Th>Company</Th>
                  <Th>Account</Th>
                  <Th>Resume</Th>
                  <Th>Status</Th>
                  <Th>Next</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <Row
                    key={e.id}
                    email={e}
                    zone={zone}
                    selected={e.id === openId}
                    onOpen={() => setOpenId(e.id)}
                  />
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
      {open && (
        <SidePanel
          title="Resume sent"
          onClose={() => setOpenId(null)}
          className="m-8 mt-7 ml-0 max-w-full flex-[0_0_400px]"
        >
          <PdfView
            source={openIndex >= 0 ? { url: attachmentUrl(open.id, openIndex) } : null}
            title={`Resume sent to ${open.companyName ?? open.toAddress}`}
          />
          <div className="font-mono text-xs">{open.attachments[openIndex]?.filename}</div>
          <p className="m-0 text-xs text-mute">Shown inline. Nothing is downloaded or linked.</p>
          {open.status === 'scheduled' && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => cancel.mutate(open.id)}
              disabled={cancel.isPending}
            >
              Cancel this scheduled mail
            </Button>
          )}
        </SidePanel>
      )}
    </div>
  );
}
