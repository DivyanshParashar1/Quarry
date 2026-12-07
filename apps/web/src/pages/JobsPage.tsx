import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Briefcase } from 'lucide-react';
import { listJobs, type JobRow } from '@/api/jobs';
import { JobPanel } from '@/features/jobs/JobPanel';
import { cap, relativeDate } from '@/lib/format';
import {
  apiParams,
  filtersFromSearch,
  filtersToSearch,
  scoreTone,
  type Filters,
  type View,
} from '@/lib/filters';
import { buildHash, setQuery, useRoute } from '@/lib/route';
import { useDebounced } from '@/lib/useDebounced';
import {
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  LinkButton,
  PageHeader,
  Segmented,
  SkeletonRows,
} from '@/ui';
import { cn } from '@/lib/utils';

const PAGE = 50;

const VIEWS: ReadonlyArray<{ value: View; label: string }> = [
  { value: 'ranked', label: 'Ranked' },
  { value: 'all', label: 'All' },
  { value: 'unscored', label: 'Unscored' },
  { value: 'excluded', label: 'Excluded' },
  { value: 'unclear', label: 'Unclear location' },
];

const SCORE_TEXT = {
  good: 'text-brand',
  ok: 'text-ink',
  weak: 'text-mute',
  none: 'text-mute',
} as const;

function JobItem({
  job,
  selected,
  onSelect,
}: {
  job: JobRow;
  selected: boolean;
  onSelect: () => void;
}) {
  const tone = scoreTone(job.score, job.method);
  return (
    <li className="border-t border-line first:border-t-0">
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          'flex min-h-16 w-full cursor-pointer items-center gap-4 border-0 bg-transparent px-4 py-2 text-left text-ink hover:bg-soft',
          selected && 'bg-soft',
        )}
      >
        <span
          className={cn(
            'w-10 shrink-0 text-center font-mono text-lg font-medium tabular-nums',
            SCORE_TEXT[tone],
          )}
        >
          {tone === 'none' ? '-' : job.score}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{job.title}</span>
          <span className="block truncate text-xs text-mute">
            {job.company}
            {job.locations.length > 0 && ` · ${job.locations.slice(0, 2).join(' · ')}`}
            {job.remotePolicy && ` · ${cap(job.remotePolicy)}`}
          </span>
        </span>
        <span className="shrink-0 text-xs text-mute">
          {relativeDate(job.postedAt ?? job.firstSeenAt)}
        </span>
      </button>
    </li>
  );
}

export function JobsPage() {
  const route = useRoute();
  const filters = useMemo(() => filtersFromSearch(`?${route.query}`), [route.query]);
  const selectedId = route.query.get('id');
  const [text, setText] = useState(filters.q);
  const debouncedText = useDebounced(text, 250);

  const write = (next: Filters, id: string | null) =>
    setQuery('/jobs', {
      ...Object.fromEntries(new URLSearchParams(filtersToSearch(next, null))),
      id,
    });
  useEffect(() => {
    if (debouncedText !== filters.q) write({ ...filters, q: debouncedText }, selectedId);
  }, [debouncedText, filters, selectedId]);

  const jobs = useInfiniteQuery({
    queryKey: ['jobs', filters],
    queryFn: ({ pageParam, signal }) => listJobs(apiParams(filters, PAGE, pageParam), signal),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.rows.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
  });
  const rows = jobs.data?.pages.flatMap((p) => p.rows) ?? [];
  const total = jobs.data?.pages[0]?.total ?? 0;

  return (
    <div className="flex flex-wrap items-start gap-6 px-8 pt-7 pb-10">
      <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-5">
        <PageHeader
          title="Jobs"
          subtitle="Open roles in India, ranked against your profile."
          actions={<LinkButton href={buildHash('/jobs/sources')}>Sources</LinkButton>}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="View"
            options={VIEWS}
            value={filters.view}
            onChange={(view) => write({ ...filters, view }, selectedId)}
          />
          <label className="flex-[1_1_220px]">
            <span className="sr-only">Search jobs</span>
            <Input
              placeholder="Search title or company"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <Segmented
            label="Sort"
            options={[
              { value: 'score', label: 'Best match' },
              { value: 'posted', label: 'Newest' },
            ]}
            value={filters.sort}
            onChange={(sort) => write({ ...filters, sort }, selectedId)}
          />
        </div>
        <ErrorNote error={jobs.error} />
        <Card className="overflow-hidden">
          {jobs.isPending ? (
            <SkeletonRows rows={6} />
          ) : rows.length === 0 ? (
            <EmptyState icon={Briefcase} title="No jobs match">
              Change the view or the search. New jobs arrive when sources are fetched.
            </EmptyState>
          ) : (
            <ul className="m-0 list-none p-0" aria-label="Jobs">
              {rows.map((j) => (
                <JobItem
                  key={j.id}
                  job={j}
                  selected={j.id === selectedId}
                  onSelect={() => write(filters, j.id)}
                />
              ))}
            </ul>
          )}
          {rows.length > 0 && (
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-xs text-mute">
              <span className="font-mono tabular-nums">
                {rows.length} of {total}
              </span>
              {jobs.hasNextPage && (
                <Button
                  size="sm"
                  disabled={jobs.isFetchingNextPage}
                  onClick={() => void jobs.fetchNextPage()}
                >
                  {jobs.isFetchingNextPage ? 'Loading...' : 'Load more'}
                </Button>
              )}
            </div>
          )}
        </Card>
      </div>
      {selectedId && (
        <JobPanel key={selectedId} id={selectedId} onClose={() => write(filters, null)} />
      )}
    </div>
  );
}
