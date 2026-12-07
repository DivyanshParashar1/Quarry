import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CheckRowProps {
  checked: boolean;
  onToggle: () => void;
  children: ReactNode;
  /** Right-aligned secondary text. */
  aside?: ReactNode;
  disabled?: boolean;
  className?: string;
}

/** A full-width toggle row with a square check box (resume entries, bullets, found projects). */
export function CheckRow({
  checked,
  onToggle,
  children,
  aside,
  disabled,
  className,
}: CheckRowProps) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border-0 px-3 text-left text-sm text-ink hover:bg-soft disabled:cursor-default disabled:opacity-45',
        checked ? 'bg-brand-soft' : 'bg-transparent',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-5 shrink-0 place-items-center rounded-md border-[1.5px] text-on-brand',
          checked ? 'border-brand bg-brand' : 'border-mute',
        )}
      >
        {checked && <Check className="size-3.5" strokeWidth={2.4} />}
      </span>
      <span className="flex-1">{children}</span>
      {aside && <span className="text-xs text-mute">{aside}</span>}
    </button>
  );
}
