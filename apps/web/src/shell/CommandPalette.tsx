import { useEffect, useMemo, useRef, useState } from 'react';
import { useAssistant } from './assistant';
import { MAIN_NAV, MORE_NAV, SETTINGS_NAV } from './nav';
import { filterCommands } from '@/lib/commands';
import { navigate } from '@/lib/route';
import { cn } from '@/lib/utils';

interface Command {
  id: string;
  label: string;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

/** ⌘K: jump to a page or run an action. A native modal dialog gives focus trapping and Escape for free. */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const assistant = useAssistant();

  const commands = useMemo<Command[]>(
    () => [
      ...[...MAIN_NAV, SETTINGS_NAV, ...MORE_NAV].map((n) => ({
        id: n.path,
        label: `Go to ${n.label}`,
        run: () => navigate(n.path),
      })),
      {
        id: 'import',
        label: 'Import a list',
        keywords: 'excel csv spreadsheet outreach upload',
        run: () => navigate('/outreach/import'),
      },
      {
        id: 'sources',
        label: 'Job sources',
        keywords: 'discovery boards companies',
        run: () => navigate('/jobs/sources'),
      },
      {
        id: 'auto-apply',
        label: 'Auto-apply',
        keywords: 'applications forms',
        run: () => navigate('/auto-apply'),
      },
      {
        id: 'onboarding',
        label: 'Run setup again',
        keywords: 'onboarding projects resume',
        run: () => navigate('/onboarding'),
      },
      {
        id: 'assistant',
        label: 'Open Assistant',
        keywords: 'chat ask',
        run: () => assistant.show(),
      },
    ],
    [assistant],
  );
  const shown = filterCommands(commands, query);
  const active = Math.min(index, Math.max(0, shown.length - 1));

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      setQuery('');
      setIndex(0);
      el.showModal();
    }
    if (!open && el.open) el.close();
  }, [open]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Search or run a command"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
      className="m-auto mt-[12vh] w-[min(560px,calc(100vw-32px))] rounded-2xl border border-line bg-panel p-0 text-ink shadow-card backdrop:bg-black/30"
    >
      <input
        autoFocus
        role="combobox"
        aria-expanded
        aria-controls="command-list"
        aria-activedescendant={shown[active] ? `cmd-${shown[active].id}` : undefined}
        value={query}
        placeholder="Search or run a command"
        onChange={(e) => {
          setQuery(e.target.value);
          setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIndex(Math.min(active + 1, shown.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIndex(Math.max(active - 1, 0));
          } else if (e.key === 'Enter') run(shown[active]);
        }}
        className="h-12 w-full rounded-t-2xl border-0 border-b border-line bg-transparent px-4 text-sm outline-none"
      />
      <ul
        id="command-list"
        role="listbox"
        aria-label="Commands"
        className="m-0 max-h-80 list-none overflow-y-auto p-2"
      >
        {shown.map((c, i) => (
          <li
            key={c.id}
            id={`cmd-${c.id}`}
            role="option"
            aria-selected={i === active}
            onMouseEnter={() => setIndex(i)}
            onClick={() => run(c)}
            className={cn(
              'flex min-h-11 cursor-pointer items-center rounded-xl px-3 text-sm',
              i === active && 'bg-soft',
            )}
          >
            {c.label}
          </li>
        ))}
        {shown.length === 0 && (
          <li className="px-3 py-6 text-center text-mute">Nothing matches.</li>
        )}
      </ul>
    </dialog>
  );
}
