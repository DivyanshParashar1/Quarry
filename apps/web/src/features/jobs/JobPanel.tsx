import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import Markdown from 'react-markdown';
import { decideScope, draftApplication, getJob, type JobDetail, type Rubric } from '@/api/jobs';
import { cap, relativeDate } from '@/lib/format';
import { buildHash } from '@/lib/route';
import {
  Button,
  ErrorNote,
  Eyebrow,
  LinkButton,
  Meter,
  Pill,
  SidePanel,
  SkeletonRows,
  useToast,
} from '@/ui';

const RUBRIC: Array<[keyof Rubric, string]> = [
  ['stack_fit', 'Stack'],
  ['seniority_fit', 'Seniority'],
  ['location_fit', 'Location'],
  ['eligibility', 'Eligibility'],
];

function WhyThisScore({ match }: { match: NonNullable<JobDetail['match']> }) {
  const concerns = match.rubric.concerns ?? [];
  return (
    <section className="flex flex-col gap-3">
      <Eyebrow>Why this score</Eyebrow>
      <p className="m-0 text-[13px]">{match.reasons}</p>
      {match.method === 'llm' && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-3">
          {RUBRIC.map(([key, label]) => {
            const value = match.rubric[key];
            const n = typeof value === 'number' ? value : 0;
            return (
              <div key={key}>
                <div className="mb-1 flex justify-between text-xs text-mute">
                  <span>{label}</span>
                  <span className="font-mono tabular-nums">
                    {typeof value === 'number' ? value : '-'}/10
                  </span>
                </div>
                <Meter value={n} max={10} label={label} />
              </div>
            );
          })}
        </div>
      )}
      {concerns.length > 0 && (
        <div>
          <span className="text-xs font-medium text-mute">Concerns</span>
          <ul className="mt-1 mb-0 list-disc pl-5 text-[13px]">
            {concerns.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ScopeChoice({ job, onDropped }: { job: JobDetail; onDropped: () => void }) {
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: (decision: 'india' | 'drop') => decideScope(job.id, decision),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      if (r.result === 'dropped') onDropped();
      else void qc.invalidateQueries({ queryKey: ['job', job.id] });
    },
  });
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-line bg-soft p-3.5">
      <b className="font-medium">Location unclear</b>
      <p className="m-0 text-[13px] text-mute">
        This posting says remote but names no country. Quarry is India only: keep it if it can be
        done from India. Until you decide it is not matched.
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={decide.isPending}
          onClick={() => decide.mutate('india')}
        >
          India OK
        </Button>
        <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate('drop')}>
          Drop
        </Button>
      </div>
      <ErrorNote error={decide.error} />
    </section>
  );
}

interface JobPanelProps {
  id: string;
  onClose: () => void;
}

export function JobPanel({ id, onClose }: JobPanelProps) {
  const toast = useToast();
  const job = useQuery({ queryKey: ['job', id], queryFn: () => getJob(id) });
  const apply = useMutation({
    mutationFn: () => draftApplication(id),
    onSuccess: (item) => {
      const missing = item.draft.missingRequired?.length ?? 0;
      toast({
        message: missing
          ? `Drafted. ${missing} required question(s) need your answer.`
          : 'Drafted. Review the filled form in Auto-apply.',
      });
    },
  });

  return (
    <SidePanel
      title="Job"
      onClose={onClose}
      className="sticky top-4 max-h-[calc(100vh-32px)] max-w-[560px] flex-[1_1_420px] overflow-y-auto"
    >
      {job.isPending && <SkeletonRows rows={5} />}
      <ErrorNote error={job.error} />
      {job.data && (
        <article className="flex flex-col gap-5">
          <header>
            <h3 className="m-0 text-xl leading-tight font-semibold">{job.data.title}</h3>
            <p className="mt-1 mb-0 text-[13px] text-mute">
              <span className="font-medium text-ink">{job.data.company.name}</span>
              {job.data.locations.length > 0 && ` · ${job.data.locations.join(' · ')}`}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {job.data.match && <Pill tone="ok">Score {job.data.match.score}</Pill>}
              {job.data.remotePolicy && <Pill>{cap(job.data.remotePolicy)}</Pill>}
              {job.data.seniority && <Pill>{cap(job.data.seniority)}</Pill>}
              {job.data.postedAt && <Pill>Posted {relativeDate(job.data.postedAt)}</Pill>}
              {job.data.closedAt && (
                <Pill tone="error">Closed {relativeDate(job.data.closedAt)}</Pill>
              )}
            </div>
          </header>

          <div className="flex flex-wrap gap-2">
            {job.data.applyUrl && (
              <LinkButton
                size="sm"
                variant="primary"
                href={job.data.applyUrl}
                target="_blank"
                rel="noreferrer noopener"
              >
                Open posting <ExternalLink aria-hidden className="size-3.5" />
              </LinkButton>
            )}
            <Button size="sm" disabled={apply.isPending} onClick={() => apply.mutate()}>
              {apply.isPending ? 'Filling the form...' : 'Draft application'}
            </Button>
            <LinkButton size="sm" variant="ghost" href={buildHash('/auto-apply')}>
              Auto-apply
            </LinkButton>
          </div>
          <ErrorNote error={apply.error} />

          {job.data.locationScope === 'unclear' && (
            <ScopeChoice job={job.data} onDropped={onClose} />
          )}
          {job.data.match ? (
            <WhyThisScore match={job.data.match} />
          ) : (
            <p className="m-0 text-[13px] text-mute">
              Not scored against the current profile yet. Run{' '}
              <code className="font-mono">quarry match</code>.
            </p>
          )}
          {job.data.deadline?.date && (
            <section>
              <Eyebrow>Deadline</Eyebrow>
              <p className="mt-1 mb-0 text-[13px]">
                <span className="font-mono">{job.data.deadline.date.slice(0, 10)}</span>
                {job.data.deadline.rationale && (
                  <span className="text-mute"> · {job.data.deadline.rationale}</span>
                )}
              </p>
            </section>
          )}
          <section>
            <Eyebrow>Description</Eyebrow>
            {job.data.descriptionMd ? (
              <div className="prose-job mt-1 text-[13px] leading-relaxed">
                <Markdown>{job.data.descriptionMd}</Markdown>
              </div>
            ) : (
              <p className="mt-1 mb-0 text-[13px] text-mute">No description.</p>
            )}
          </section>
          <footer className="border-t border-line pt-3 text-xs text-mute">
            Seen on {job.data.sources.map((s) => s.sourcePlugin).join(', ') || 'no source'} · first
            seen {relativeDate(job.data.firstSeenAt)} · last seen{' '}
            {relativeDate(job.data.lastSeenAt)}
          </footer>
        </article>
      )}
    </SidePanel>
  );
}
