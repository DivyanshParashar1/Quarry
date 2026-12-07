import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="mr-auto">
        <h2 className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em]">{title}</h2>
        {subtitle && <p className="mt-0.5 mb-0 text-mute">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

/** An inline, accessible error line for failed requests. */
export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="m-0 text-[13px] text-danger">
      {error instanceof Error ? error.message : String(error)}
    </p>
  );
}
