import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, children, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center gap-2 p-8 text-center', className)}>
      {Icon && <Icon aria-hidden className="size-5 text-mute" strokeWidth={1.6} />}
      <b className="font-medium">{title}</b>
      {children && <p className="m-0 max-w-sm text-[13px] text-mute">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** What a page shows when its endpoint is not built yet or its backend is off. */
export function NotAvailable({ what }: { what: string }) {
  return (
    <EmptyState title="Not available yet">
      {what} needs a part of the server that is still being built. Nothing is lost; it will appear
      here once it is ready.
    </EmptyState>
  );
}
