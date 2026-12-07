import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList } from 'lucide-react';
import {
  advanceJob,
  expireJob,
  getTimeline,
  listApplications,
  PIPELINE_STATES,
  type ApplicationRow,
  type PipelineState,
} from '@/api/applications';
import { stateNote, stateTone, STATE_LABELS } from '@/lib/applications';
import { relativeDate } from '@/lib/format';
import { buildHash, navigate } from '@/lib/route';
import { useDebounced } from '@/lib/useDebounced';
import {
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  LinkButton,
  PageHeader,
  Pill,
  SidePanel,
  SkeletonRows,
  Table,
  Td,
  Th,
} from '@/ui';
import { cn } from '@/lib/utils';

function Timeline({ jobId }: { jobId: string }) {
  const timeline = useQuery({ queryKey: ['timeline', jobId], queryFn: () => getTimeline(jobId) });
  if (timeline.isPending) return <SkeletonRows rows={3} />;
  return (
    <>
      <ErrorNote error={timeline.error} />
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {timeline.data?.map((t) => (
          <li key={`${t.at}-${t.kind}`} className="border-l-2 border-line pl-3">
            <div className="text-[13px]">{t.summary}</div>
            <div className="font-mono text-xs text-mute">{new Date(t.at).toLocaleString()}</div>
          </li>
        ))}
        {timeline.data?.length === 0 && <li className="text-[13px] text-mute">No events yet.</li>}
      </ol>
    </>
  );
}

function DetailPanel({ row, onClose }: { row: ApplicationRow; onClose: () => void }) {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['applications'] });
  const advance = useMutation({ mutationFn: () => advanceJob(row.jobId), onSuccess: done });
  const expire = useMutation({
    mutationFn: () => expireJob(row.jobId, 'dropped by user'),
    onSuccess: done,
  });
  return (
    <SidePanel
      title="Timeline"
      onClose={onClose}
      className="sticky top-4 max-w-[420px] flex-[1_1_340px]"
    >
      <div>
        <b className="font-medium">{row.title}</b>
        <div className="text-[13px] text-mute">{row.company}</div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => navigate('/jobs', { id: row.jobId })}>
          Open job
        </Button>
        <Button size="sm" disabled={advance.isPending} onClick={() => advance.mutate()}>
          Move forward
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={expire.isPending}
          onClick={() => expire.mutate()}
        >
          Expire
        </Button>
      </div>
      <ErrorNote error={advance.error ?? expire.error} />
      <Timeline jobId={row.jobId} />
    </SidePanel>
  );
}

export function ApplicationsPage() {
  const [states, setStates] = useState<PipelineState[]>([]);
  const [company, setCompany] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const search = useDebounced(company, 250);
  const apps = useQuery({
    queryKey: ['applications', states, search],
    queryFn: () => listApplications(states, search),
  });
  const rows = apps.data?.rows ?? [];
  const open = rows.find((r) => r.jobId === openId);
  const toggle = (s: PipelineState) =>
    setStates((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  return (
    <div className="flex flex-wrap items-start gap-6 px-8 pt-7 pb-10">
      <div className="flex min-w-0 flex-[1_1_560px] flex-col gap-5">
        <PageHeader
          title="Applications"
          subtitle="Where each job is in the pipeline."
          actions={<LinkButton href={buildHash('/auto-apply')}>Auto-apply</LinkButton>}
        />
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="Pipeline state" className="flex flex-wrap gap-2">
            {PIPELINE_STATES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={states.includes(s)}
                onClick={() => toggle(s)}
                className={cn(
                  'min-h-9 cursor-pointer rounded-full border px-3 text-[13px]',
                  states.includes(s)
                    ? 'border-brand bg-brand-soft text-ink'
                    : 'border-line bg-panel text-mute',
                )}
              >
                {STATE_LABELS[s]}{' '}
                <span className="font-mono tabular-nums">{apps.data?.counts[s] ?? 0}</span>
              </button>
            ))}
          </div>
          <label className="flex-[0_1_240px]">
            <span className="sr-only">Filter by company</span>
            <Input
              placeholder="Filter by company"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
            />
          </label>
        </div>
        <ErrorNote error={apps.error} />
        <Card className="overflow-hidden">
          {apps.isPending ? (
            <SkeletonRows />
          ) : rows.length === 0 ? (
            <EmptyState icon={ClipboardList} title="No applications">
              Jobs move into the pipeline as matches are found and drafted.
            </EmptyState>
          ) : (
            <Table className="min-w-[640px]">
              <thead>
                <tr>
                  <Th>Job</Th>
                  <Th>State</Th>
                  <Th>Since</Th>
                  <Th>Note</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.jobId} className={cn(r.jobId === openId && 'bg-soft')}>
                    <Td>
                      <button
                        type="button"
                        aria-pressed={r.jobId === openId}
                        onClick={() => setOpenId(r.jobId)}
                        className="min-h-11 cursor-pointer border-0 bg-transparent p-0 text-left text-ink"
                      >
                        <span className="block font-medium">{r.title}</span>
                        <span className="block text-xs text-mute">{r.company}</span>
                      </button>
                    </Td>
                    <Td>
                      <Pill tone={stateTone(r.state)}>{STATE_LABELS[r.state]}</Pill>
                    </Td>
                    <Td className="text-xs text-mute">{relativeDate(r.enteredStateAt)}</Td>
                    <Td className="text-[13px] text-mute">{stateNote(r)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
      {open && <DetailPanel key={open.jobId} row={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}
