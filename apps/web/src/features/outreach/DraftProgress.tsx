import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { draftSession, getSession, type CompanyProgress } from '@/api/importer';
import { pollInterval, reasonOf, STATUS_LABEL, statusTone, summarize } from '@/lib/draftProgress';
import { buildHash } from '@/lib/route';
import { Button, ErrorNote, Eyebrow, LinkButton, Meter, PdfView, Pill } from '@/ui';

const POLL_MS = 3000;

function CompanyRow({ company }: { company: CompanyProgress }) {
  // PDFs open inline under the row, never in a new tab or as a download.
  const [showResume, setShowResume] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line py-2.5">
      <span className="min-w-40 flex-1">{company.name}</span>
      <Pill tone={statusTone(company.status)}>{STATUS_LABEL[company.status]}</Pill>
      <span className="text-xs text-mute">Research {company.researched ? 'done' : 'pending'}</span>
      {company.resumeVariantId ? (
        <Button size="sm" aria-expanded={showResume} onClick={() => setShowResume((v) => !v)}>
          {showResume ? 'Hide resume' : 'Resume'}
        </Button>
      ) : (
        <span className="text-xs text-mute">No resume yet</span>
      )}
      <span className="w-20 text-right font-mono text-xs tabular-nums text-mute">
        {company.drafts} {company.drafts === 1 ? 'draft' : 'drafts'}
      </span>
      {company.error && (
        <span role="alert" className="basis-full text-xs text-danger">
          {reasonOf(company.error)}
        </span>
      )}
      {showResume && company.resumeVariantId && (
        <div className="basis-full">
          <PdfView
            source={{ url: `/api/resume-variants/${company.resumeVariantId}/pdf` }}
            title={`One-page resume for ${company.name}`}
          />
        </div>
      )}
    </li>
  );
}

/** After "Start session": the Draft emails action, then each company's progress until all are done. */
export function DraftProgress({ sessionId }: { sessionId: string }) {
  const qc = useQueryClient();
  const key = ['outreach-session', sessionId];
  const session = useQuery({
    queryKey: key,
    queryFn: () => getSession(sessionId),
    refetchInterval: (q) => pollInterval(q.state.data, POLL_MS),
  });
  const draft = useMutation({
    mutationFn: () => draftSession(sessionId),
    onSuccess: (s) => qc.setQueryData(key, s),
  });

  const data = session.data;
  if (!data) return <ErrorNote error={session.error} />;
  const { total, finished, failed } = summarize(data.companies);
  const started = data.status !== 'draft';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {!started && (
          <Button variant="primary" disabled={draft.isPending} onClick={() => draft.mutate()}>
            {draft.isPending ? 'Starting...' : 'Draft emails'}
          </Button>
        )}
        {started && (
          <>
            <Eyebrow>
              {data.status === 'drafting' ? 'Drafting in the background' : 'Drafts are ready'}
            </Eyebrow>
            <span className="font-mono text-[13px] tabular-nums">
              {finished} of {total} companies{failed > 0 ? `, ${failed} failed` : ''}
            </span>
            <div className="w-40">
              <Meter value={finished} max={total} label="Companies drafted" />
            </div>
            <LinkButton size="sm" href={buildHash('/outreach', { session: sessionId })}>
              Review drafts
            </LinkButton>
          </>
        )}
      </div>
      <ErrorNote error={draft.error} />
      {started && (
        <ul className="m-0 list-none p-0">
          {data.companies.map((c) => (
            <CompanyRow key={c.companyId} company={c} />
          ))}
        </ul>
      )}
      <p className="m-0 text-xs text-mute">
        Research, a resume and the emails are written for each company. Nothing is sent: every draft
        waits for your approval.
      </p>
    </div>
  );
}
