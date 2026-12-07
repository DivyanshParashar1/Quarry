import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getCatalog, type ResumeCatalog } from '@/api/resume';
import { isUnavailable } from '@/api/http';
import { StudioControls } from '@/features/resume/StudioControls';
import { LivePreview } from '@/features/resume/LivePreview';
import { useLiveRender } from '@/features/resume/useLiveRender';
import { initialState, toSelection } from '@/lib/resumeStudio';
import { ErrorNote, NotAvailable, PageHeader, SkeletonRows } from '@/ui';

function Studio({ catalog }: { catalog: ResumeCatalog }) {
  const [state, setState] = useState(() => initialState(catalog));
  const [tailoredFor, setTailoredFor] = useState<string | null>(null);
  const selection = toSelection(state);
  const render = useLiveRender(selection);

  return (
    <div className="flex flex-wrap items-start gap-6">
      <StudioControls
        catalog={catalog}
        state={state}
        onChange={setState}
        onTailored={setTailoredFor}
      />
      <LivePreview
        selection={selection}
        render={render}
        caption={`${tailoredFor ? `Tailored for ${tailoredFor}` : 'Not tailored'} · ${state.template}`}
      />
    </div>
  );
}

export function ResumePage() {
  const catalog = useQuery({ queryKey: ['resume-catalog'], queryFn: getCatalog, retry: false });
  return (
    <div className="flex flex-col gap-5 px-8 pt-7 pb-10">
      <PageHeader
        title="Resume studio"
        subtitle="Every change re-renders the one-page PDF on the right."
      />
      {catalog.isPending && <SkeletonRows />}
      {isUnavailable(catalog.error) && <NotAvailable what="The resume studio" />}
      {catalog.error && !isUnavailable(catalog.error) && <ErrorNote error={catalog.error} />}
      {catalog.data && <Studio catalog={catalog.data} />}
    </div>
  );
}
