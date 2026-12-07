import { useEffect, useState } from 'react';
import { FileX } from 'lucide-react';
import { getBlob, isUnavailable } from '@/api/http';
import { EmptyState } from './EmptyState';
import { Skeleton } from './Skeleton';
import { cn } from '@/lib/utils';

// PDFs are shown inline, never in a new tab or as a download. The bytes are read with fetch and shown
// from a blob URL, so a server's `Content-Disposition: attachment` cannot turn the view into a download.

type Source = { url: string } | { blob: Blob };

type Loaded =
  | { status: 'loading' }
  | { status: 'ready'; objectUrl: string }
  | { status: 'missing' }
  | { status: 'error'; message: string };

/** Object URL for a PDF given by URL (fetched) or as bytes. Revoked when the source changes or the view unmounts. */
function usePdfObjectUrl(source: Source | null): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const url = source && 'url' in source ? source.url : null;
  const blob = source && 'blob' in source ? source.blob : null;

  useEffect(() => {
    if (!url && !blob) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const show = (b: Blob) => {
      objectUrl = URL.createObjectURL(
        b.type === 'application/pdf' ? b : new Blob([b], { type: 'application/pdf' }),
      );
      setLoaded({ status: 'ready', objectUrl });
    };
    if (blob) show(blob);
    else if (url) {
      setLoaded({ status: 'loading' });
      getBlob(url, controller.signal).then(show, (err: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded(
          isUnavailable(err)
            ? { status: 'missing' }
            : {
                status: 'error',
                message: err instanceof Error ? err.message : 'Could not load the PDF',
              },
        );
      });
    }
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, blob]);

  return loaded;
}

interface PdfViewProps {
  /** A PDF at a URL, or the bytes already in hand (the live preview). Null shows the empty state. */
  source: Source | null;
  title: string;
  className?: string | undefined;
}

export function PdfView({ source, title, className }: PdfViewProps) {
  const loaded = usePdfObjectUrl(source);
  const frame = cn(
    'aspect-[8.5/11] w-full overflow-hidden rounded-md bg-white shadow-[0_1px_3px_rgba(0,0,0,0.18),0_12px_32px_rgba(0,0,0,0.12)]',
    className,
  );

  if (!source)
    return (
      <EmptyState icon={FileX} title="No resume attached">
        This draft has no PDF yet.
      </EmptyState>
    );
  if (loaded.status === 'loading') return <Skeleton className={frame} />;
  if (loaded.status === 'missing')
    return (
      <EmptyState icon={FileX} title="PDF not available">
        The file is gone or not built yet.
      </EmptyState>
    );
  if (loaded.status === 'error')
    return (
      <EmptyState icon={FileX} title="Could not show the PDF">
        {loaded.message}
      </EmptyState>
    );
  return (
    <iframe
      title={title}
      src={`${loaded.objectUrl}#toolbar=0&navpanes=0`}
      className={cn(frame, 'border-0')}
    />
  );
}
