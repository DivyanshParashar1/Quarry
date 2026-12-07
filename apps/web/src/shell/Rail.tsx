import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Logo } from './Logo';
import { ASSISTANT_ICON, MAIN_NAV, MORE_NAV, SETTINGS_NAV, railPathFor, type NavItem } from './nav';
import { buildHash } from '@/lib/route';
import { cn } from '@/lib/utils';

const itemClass = (current: boolean) =>
  cn(
    'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-3 text-sm font-medium no-underline hover:bg-soft hover:text-ink',
    current ? 'bg-soft text-ink' : 'text-mute',
  );

function RailLink({
  item,
  current,
  collapsed,
}: {
  item: NavItem;
  current: boolean;
  collapsed: boolean;
}) {
  const Icon = item.icon;
  return (
    <a
      href={buildHash(item.path)}
      aria-current={current ? 'page' : undefined}
      aria-label={collapsed ? item.label : undefined}
      title={collapsed ? item.label : undefined}
      className={itemClass(current)}
    >
      <Icon aria-hidden className="size-5 shrink-0" strokeWidth={1.6} />
      {!collapsed && <span>{item.label}</span>}
    </a>
  );
}

interface RailProps {
  path: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  assistantOpen: boolean;
  onToggleAssistant: () => void;
}

export function Rail({
  path,
  collapsed,
  onToggleCollapsed,
  assistantOpen,
  onToggleAssistant,
}: RailProps) {
  const current = railPathFor(path);
  const link = (item: NavItem) => (
    <RailLink key={item.path} item={item} current={item.path === current} collapsed={collapsed} />
  );
  const AssistantIcon = ASSISTANT_ICON;
  const Chevron = collapsed ? ChevronRight : ChevronLeft;

  return (
    <nav
      aria-label="Primary"
      className={cn(
        'sticky top-0 flex h-screen shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-glass px-3 py-5 backdrop-blur-xl backdrop-saturate-[1.8]',
        collapsed ? 'w-[76px]' : 'w-[232px]',
      )}
    >
      <div className="flex items-center gap-2.5 px-3 pt-1 pb-5 text-base font-semibold tracking-[-0.01em]">
        <Logo className="size-6 shrink-0 text-ink" />
        {!collapsed && <b>Quarry</b>}
      </div>
      {MAIN_NAV.map(link)}
      <button
        type="button"
        aria-pressed={assistantOpen}
        aria-label={collapsed ? 'Assistant' : undefined}
        title={collapsed ? 'Assistant' : undefined}
        onClick={onToggleAssistant}
        className={itemClass(assistantOpen)}
      >
        <AssistantIcon aria-hidden className="size-5 shrink-0" strokeWidth={1.6} />
        {!collapsed && <span>Assistant</span>}
      </button>
      {link(SETTINGS_NAV)}
      <div className="flex-1" />
      <div role="group" aria-label="More" className="flex flex-col gap-1 border-t border-line pt-3">
        {!collapsed && (
          <span className="px-3 pb-1 text-xs font-medium tracking-[0.06em] text-mute uppercase">
            More
          </span>
        )}
        {MORE_NAV.map(link)}
      </div>
      <button
        type="button"
        onClick={onToggleCollapsed}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className={itemClass(false)}
      >
        <Chevron aria-hidden className="size-5 shrink-0" strokeWidth={1.6} />
        {!collapsed && <span>Collapse</span>}
      </button>
    </nav>
  );
}
