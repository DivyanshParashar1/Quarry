import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type Tone = 'neutral' | 'ok' | 'error';

const text: Record<Tone, string> = { neutral: 'text-mute', ok: 'text-ink', error: 'text-danger' };
const dot: Record<Tone, string> = { neutral: 'bg-mute', ok: 'bg-brand', error: 'bg-danger' };

/** The small coloured dot of a status. Decorative: the pill's text carries the meaning. */
export function StatusDot({ tone = 'neutral', className }: { tone?: Tone; className?: string }) {
  return <i aria-hidden className={cn('size-1.5 shrink-0 rounded-full', dot[tone], className)} />;
}

export function Pill({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-panel px-2.5 text-xs font-medium',
        text[tone],
        className,
      )}
    >
      <StatusDot tone={tone} />
      {children}
    </span>
  );
}
