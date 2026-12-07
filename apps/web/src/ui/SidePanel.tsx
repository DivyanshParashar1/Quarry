import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Eyebrow, Glass } from './Card';
import { IconButton } from './IconButton';
import { cn } from '@/lib/utils';

interface SidePanelProps {
  title: string;
  onClose?: () => void;
  children: ReactNode;
  className?: string;
}

/** A frosted panel beside the content (resume viewer, job detail, spreadsheet preview). */
export function SidePanel({ title, onClose, children, className }: SidePanelProps) {
  return (
    <Glass aria-label={title} className={cn('flex flex-col gap-3 p-4', className)}>
      <div className="flex items-center justify-between gap-2">
        <Eyebrow>{title}</Eyebrow>
        {onClose && (
          <IconButton
            icon={X}
            label={`Close ${title.toLowerCase()}`}
            variant="ghost"
            onClick={onClose}
          />
        )}
      </div>
      {children}
    </Glass>
  );
}
