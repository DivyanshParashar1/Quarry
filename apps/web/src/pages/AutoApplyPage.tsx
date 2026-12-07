import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Zap } from 'lucide-react';
import { applyAll, listApplicationDrafts, runSequencer } from '@/api/applications';
import { ApplicationDraftCard } from '@/features/jobs/ApplicationDraftCard';
import { buildHash } from '@/lib/route';
import {
  Button,
  EmptyState,
  ErrorNote,
  LinkButton,
  PageHeader,
  SkeletonRows,
  useToast,
} from '@/ui';

export function AutoApplyPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const drafts = useQuery({ queryKey: ['application-drafts'], queryFn: listApplicationDrafts });
  const refresh = () => qc.invalidateQueries({ queryKey: ['application-drafts'] });
  const sequence = useMutation({
    mutationFn: runSequencer,
    onSuccess: (r) => {
      toast({ message: r.paused ? `Paused: ${r.paused}` : `Moved ${r.admitted} jobs forward.` });
      void qc.invalidateQueries({ queryKey: ['applications'] });
    },
  });
  const draftAll = useMutation({
    mutationFn: applyAll,
    onSuccess: () => {
      toast({ message: 'Drafted applications for every job that is ready.' });
      void refresh();
    },
  });

  return (
    <div className="flex max-w-[960px] flex-col gap-5 px-8 pt-7 pb-10">
      <PageHeader
        title="Auto-apply"
        subtitle="Quarry fills each application form. You approve every one before anything is submitted."
        actions={
          <div className="flex flex-wrap gap-2">
            <LinkButton href={buildHash('/applications')}>Applications</LinkButton>
            <Button disabled={sequence.isPending} onClick={() => sequence.mutate()}>
              {sequence.isPending ? 'Running...' : 'Run the sequencer'}
            </Button>
            <Button
              variant="primary"
              disabled={draftAll.isPending}
              onClick={() => draftAll.mutate()}
            >
              {draftAll.isPending ? 'Drafting...' : 'Draft all ready'}
            </Button>
          </div>
        }
      />
      <ErrorNote error={drafts.error ?? sequence.error ?? draftAll.error} />
      {drafts.isPending && <SkeletonRows />}
      {drafts.data?.length === 0 && (
        <EmptyState icon={Zap} title="No drafts waiting">
          Draft an application from a job, or let the sequencer draft the ones that are ready.
        </EmptyState>
      )}
      {drafts.data?.map((item) => (
        <ApplicationDraftCard key={item.id} item={item} />
      ))}
    </div>
  );
}
