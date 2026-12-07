import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';

interface DrawerProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** A 360px frosted column on the right edge: beside the page on wide screens, over it on narrow ones. */
export function Drawer({ title, onClose, children }: DrawerProps) {
  return (
    <aside
      aria-label={title}
      className="fixed inset-y-0 right-0 z-30 flex w-[min(360px,100vw)] flex-col gap-4 border-l border-line bg-glass p-5 backdrop-blur-2xl backdrop-saturate-[1.8] lg:sticky lg:top-0 lg:h-screen lg:shrink-0"
    >
      <div className="flex items-center justify-between">
        <b className="text-base">{title}</b>
        <IconButton icon={X} label={`Close ${title}`} variant="ghost" onClick={onClose} />
      </div>
      {children}
    </aside>
  );
}
