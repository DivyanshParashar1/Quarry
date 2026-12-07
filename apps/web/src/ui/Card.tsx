import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-2xl border border-line bg-panel shadow-card', className)}
      {...rest}
    />
  );
}

/** The frosted surface of side panels. */
export function Glass({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return (
    <section
      className={cn(
        'rounded-2xl border border-line bg-glass backdrop-blur-xl backdrop-saturate-[1.8]',
        className,
      )}
      {...rest}
    />
  );
}

/** The small uppercase section label (the design's `h2`). */
export function Eyebrow({ className, ...rest }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={cn('m-0 text-xs font-medium tracking-[0.06em] text-mute uppercase', className)}
      {...rest}
    />
  );
}

/** The big tabular number of a stat card. */
export function BigNumber({ children }: { children: string | number }) {
  return (
    <span className="font-mono text-[40px] leading-none font-medium tracking-[-0.03em] tabular-nums">
      {children}
    </span>
  );
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className="h-1 rounded-sm bg-line"
    >
      <div className="h-1 rounded-sm bg-brand" style={{ width: `${pct}%` }} />
    </div>
  );
}
