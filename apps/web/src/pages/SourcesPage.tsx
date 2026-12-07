import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Radar } from 'lucide-react';
import { getDiscovered, recheckSources, runDiscovery } from '@/api/jobs';
import { relativeDate } from '@/lib/format';
import { buildHash } from '@/lib/route';
import {
  Button,
  Card,
  EmptyState,
  ErrorNote,
  LinkButton,
  PageHeader,
  Pill,
  SkeletonRows,
  Table,
  Td,
  Th,
  useToast,
} from '@/ui';

const DAYS = 7;

export function SourcesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const discovered = useQuery({
    queryKey: ['discovered', DAYS],
    queryFn: () => getDiscovered(DAYS),
    refetchInterval: (q) => (q.state.data?.running ? 5000 : false),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['discovered'] });
  const discover = useMutation({
    mutationFn: runDiscovery,
    onSuccess: () => {
      toast({ message: 'Discovery started. New companies appear here as they are found.' });
      void refresh();
    },
  });
  const recheck = useMutation({
    mutationFn: recheckSources,
    onSuccess: (r) => {
      toast({
        message: `Checked ${r.checked} boards: ${r.newSources} new, ${r.staleSources} stale.`,
      });
      void refresh();
    },
  });
  const data = discovered.data;

  return (
    <div className="flex flex-col gap-5 px-8 pt-7 pb-10">
      <PageHeader
        title="Sources"
        subtitle={`Companies added in the last ${DAYS} days and the job boards Quarry reads for them.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <LinkButton href={buildHash('/jobs')}>Back to Jobs</LinkButton>
            <Button disabled={recheck.isPending} onClick={() => recheck.mutate()}>
              {recheck.isPending ? 'Checking...' : 'Recheck boards'}
            </Button>
            <Button
              variant="primary"
              disabled={discover.isPending || !!data?.running}
              onClick={() => discover.mutate()}
            >
              {data?.running ? 'Discovery running' : 'Run discovery'}
            </Button>
          </div>
        }
      />
      {data?.alert && (
        <p role="alert" className="m-0 rounded-xl border border-line bg-soft px-4 py-3 text-[13px]">
          Discovery added {data.lastDay} companies in the last 24 hours (alert threshold{' '}
          {data.alertThreshold}). A list source may have changed shape; review them below.
        </p>
      )}
      <ErrorNote error={discovered.error ?? discover.error ?? recheck.error} />
      <Card className="overflow-hidden">
        {discovered.isPending ? (
          <SkeletonRows />
        ) : !data || data.companies.length === 0 ? (
          <EmptyState icon={Radar} title="Nothing new">
            No companies were discovered in this period.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Company</Th>
                <Th>Domain</Th>
                <Th>Found via</Th>
                <Th>Boards</Th>
                <Th>Added</Th>
              </tr>
            </thead>
            <tbody>
              {data.companies.map((c) => (
                <tr key={c.id}>
                  <Td className="font-medium">{c.name}</Td>
                  <Td className="font-mono text-xs">{c.domain ?? ''}</Td>
                  <Td className="text-mute">{c.discoveredVia ?? ''}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-1.5">
                      {c.sources.map((s) => (
                        <Pill
                          key={`${s.atsType}-${s.boardToken}`}
                          tone={s.status === 'ok' || s.status === 'active' ? 'ok' : 'neutral'}
                        >
                          {s.atsType}
                        </Pill>
                      ))}
                      {c.sources.length === 0 && <span className="text-mute">none yet</span>}
                    </div>
                  </Td>
                  <Td className="text-xs text-mute">{relativeDate(c.discoveredAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
