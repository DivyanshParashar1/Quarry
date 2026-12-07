import { useQuery } from '@tanstack/react-query';
import { accountsOf, getSendingContext, type Pacing } from '@/api/accounts';
import { getOnboardingStatus } from '@/api/onboarding';
import { listOutreachDrafts, type ReviewItem } from '@/api/review';
import { listSent, type SentEmail } from '@/api/sent';
import {
  clockTime,
  emailTime,
  hasReplied,
  isSameDay,
  kindLabel,
  kindOf,
  kindTone,
  zoneLabel,
} from '@/lib/sent';
import { buildHash } from '@/lib/route';
import { BigNumber, Card, Eyebrow, LinkButton, Meter, Pill, SkeletonRows } from '@/ui';

const DEFAULT_ZONE = 'Asia/Kolkata';

/** One line that sends a new user to onboarding while their resume/ is not set up. */
function SetupBanner() {
  const status = useQuery({
    queryKey: ['onboarding-status'],
    queryFn: getOnboardingStatus,
    retry: false,
  });
  if (status.data?.resumeReady !== false) return null;
  return (
    <Card className="flex items-center gap-3 px-5 py-3">
      <span className="flex-1 text-[13px]">Set up your resume to start</span>
      <LinkButton size="sm" variant="primary" href={buildHash('/onboarding')}>
        Set up
      </LinkButton>
    </Card>
  );
}

function StatCard({ label, value, note }: { label: string; value: number | string; note: string }) {
  return (
    <Card className="flex flex-col gap-3 p-6">
      <span className="text-[13px] text-mute">{label}</span>
      <BigNumber>{value}</BigNumber>
      <span className="text-xs text-mute">{note}</span>
    </Card>
  );
}

interface BatchProgress {
  batchId: string;
  decided: number;
  total: number;
}

/** Outreach drafts grouped by the session (batch) that produced them. */
function batches(items: ReviewItem[]): BatchProgress[] {
  const byBatch = new Map<string, BatchProgress>();
  for (const item of items) {
    const id = item.batchId ?? 'unbatched';
    const entry = byBatch.get(id) ?? { batchId: id, decided: 0, total: 0 };
    entry.total += 1;
    if (item.status !== 'pending') entry.decided += 1;
    byBatch.set(id, entry);
  }
  return [...byBatch.values()].filter((b) => b.decided < b.total);
}

function TodaysSends({
  sends,
  zone,
  pacing,
}: {
  sends: SentEmail[];
  zone: string;
  pacing: Pacing | undefined;
}) {
  return (
    <Card className="min-w-0 flex-[2_1_520px] p-6">
      <div className="mb-3 flex items-center justify-between">
        <Eyebrow>Today&apos;s sends</Eyebrow>
        <LinkButton size="sm" href={buildHash('/sent')}>
          Open Sent
        </LinkButton>
      </div>
      {sends.length === 0 && (
        <p className="m-0 border-t border-line pt-4 text-[13px] text-mute">
          Nothing sent or scheduled for today.
        </p>
      )}
      {sends.map((e) => (
        <div key={e.id} className="flex min-h-14 items-center gap-4 border-t border-line px-1">
          <span className="w-14 font-mono text-[13px] tabular-nums">
            {clockTime(emailTime(e), zone)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{e.companyName ?? e.toAddress}</div>
            <div className="truncate text-xs text-mute">
              {e.contactName ?? e.toName ?? e.toAddress}
            </div>
          </div>
          <Pill tone={kindTone(kindOf(e))}>{kindLabel(kindOf(e))}</Pill>
        </div>
      ))}
      {pacing?.enabled && (
        <p className="mt-3 mb-0 text-xs text-mute">
          Paced at most {pacing.maxPerHour} an hour, {pacing.maxPerDay} a day.
        </p>
      )}
    </Card>
  );
}

function Replies({ replies, zone }: { replies: SentEmail[]; zone: string }) {
  return (
    <Card className="p-6">
      <Eyebrow>Replies</Eyebrow>
      <div className="mt-2">
        {replies.length === 0 && (
          <p className="m-0 border-t border-line pt-4 text-[13px] text-mute">No replies yet.</p>
        )}
        {replies.slice(0, 5).map((e) => (
          <div key={e.id} className="flex flex-col gap-1 border-t border-line py-3.5">
            <div className="flex justify-between gap-2">
              <b className="font-medium">
                {e.companyName ?? e.toAddress}{' '}
                <span className="font-normal text-mute">{e.contactName}</span>
              </b>
              <span className="font-mono text-xs text-mute">
                {e.repliedAt ? clockTime(e.repliedAt, zone) : ''}
              </span>
            </div>
            <div className="truncate text-[13px] text-mute">{e.subject}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function HomePage() {
  const context = useQuery({
    queryKey: ['sending-context'],
    queryFn: getSendingContext,
    retry: false,
  });
  const sent = useQuery({ queryKey: ['sent', ''], queryFn: () => listSent(''), retry: false });
  const drafts = useQuery({
    queryKey: ['outreach-drafts'],
    queryFn: () => listOutreachDrafts(),
    retry: false,
  });

  const pacing = context.data?.pacing;
  const zone = pacing?.timezone ?? DEFAULT_ZONE;
  const now = new Date();
  const accounts = accountsOf(context.data?.gmail).filter((a) => a.connected);
  const items = sent.data?.items ?? [];
  const today = items
    .filter((e) => isSameDay(emailTime(e), now, zone) && ['sent', 'scheduled'].includes(e.status))
    .sort((a, b) => emailTime(a).localeCompare(emailTime(b)));
  const replies = items.filter(hasReplied);
  const pending = (drafts.data ?? []).filter((i) => i.status === 'pending');
  const open = batches(drafts.data ?? []);
  const scheduledToday = accounts.reduce((n, a) => n + a.sentToday + a.scheduledToday, 0);
  const dailyLimit = pacing ? pacing.maxPerDay * Math.max(1, accounts.length) : null;

  return (
    <div className="flex w-full max-w-[1280px] flex-col gap-6 px-8 pt-8 pb-12">
      <div>
        <h2 className="m-0 text-4xl font-semibold tracking-[-0.03em]">Today</h2>
        <p className="mt-1 mb-0 font-mono text-mute">
          {new Intl.DateTimeFormat('en-GB', {
            timeZone: zone,
            weekday: 'short',
            day: 'numeric',
            month: 'short',
          }).format(now)}
          {pacing &&
            ` · window ${pacing.windowLocal[0]}-${pacing.windowLocal[1]} ${zoneLabel(zone, now)}`}
        </p>
      </div>

      <SetupBanner />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-4">
        <StatCard
          label="Scheduled today"
          value={scheduledToday}
          note={dailyLimit ? `of ${dailyLimit} daily limit` : 'sent or queued today'}
        />
        <StatCard
          label="Replies"
          value={replies.length}
          note={replies.length ? 'across your sent mail' : 'none yet'}
        />
        <StatCard
          label="Bounces"
          value={sent.data?.counts.bounced ?? 0}
          note={(sent.data?.counts.bounced ?? 0) > 0 ? 'Needs a new address' : 'none'}
        />
        <StatCard
          label="Drafts to review"
          value={pending.length}
          note={`Across ${open.length} ${open.length === 1 ? 'session' : 'sessions'}`}
        />
      </div>

      {sent.isPending ? (
        <SkeletonRows />
      ) : (
        <div className="flex flex-wrap items-start gap-6">
          <TodaysSends sends={today} zone={zone} pacing={pacing} />
          <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-6">
            <Replies replies={replies} zone={zone} />
            <Card className="p-6">
              <div className="flex items-center justify-between">
                <Eyebrow>Sessions in progress</Eyebrow>
                <LinkButton size="sm" href={buildHash('/outreach')}>
                  Review
                </LinkButton>
              </div>
              <div className="mt-2">
                {open.length === 0 && (
                  <p className="m-0 border-t border-line pt-4 text-[13px] text-mute">
                    No drafts waiting.
                  </p>
                )}
                {open.map((b) => (
                  <div key={b.batchId} className="flex flex-col gap-2 border-t border-line py-3.5">
                    <div className="flex justify-between">
                      <span>
                        {b.batchId === 'unbatched' ? 'Drafts' : `Session ${b.batchId.slice(0, 8)}`}
                      </span>
                      <span className="font-mono text-[13px] tabular-nums">
                        {b.decided} / {b.total}
                      </span>
                    </div>
                    <Meter value={b.decided} max={b.total} label="Reviewed" />
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
