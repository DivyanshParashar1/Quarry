import { useEffect, useState, type ReactNode } from 'react';
import { AssistantDrawer } from './AssistantDrawer';
import { useAssistant } from './assistant';
import { CommandPalette } from './CommandPalette';
import { Rail } from './Rail';
import { TopBar } from './TopBar';

const COLLAPSED_KEY = 'quarry.rail.collapsed';

interface AppShellProps {
  path: string;
  children: ReactNode;
}

export function AppShell({ path, children }: AppShellProps) {
  const assistant = useAssistant();
  const [collapsed, setCollapsed] = useState(
    () => window.localStorage.getItem(COLLAPSED_KEY) === '1',
  );
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleCollapsed = () => {
    window.localStorage.setItem(COLLAPSED_KEY, collapsed ? '0' : '1');
    setCollapsed(!collapsed);
  };

  return (
    <div className="flex min-h-screen items-stretch">
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-lg focus:bg-panel focus:p-2"
      >
        Skip to content
      </a>
      <Rail
        path={path}
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
        assistantOpen={assistant.open}
        onToggleAssistant={assistant.toggle}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar path={path} onOpenPalette={() => setPaletteOpen(true)} />
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
          {children}
        </main>
      </div>
      {assistant.open && <AssistantDrawer />}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
