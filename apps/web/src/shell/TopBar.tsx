import { useQuery } from '@tanstack/react-query';
import { MessageCircle, Search } from 'lucide-react';
import { accountsOf, getSendingContext } from '@/api/accounts';
import { useAssistant } from './assistant';
import { titleFor } from './nav';
import { Button, StatusDot } from '@/ui';

interface TopBarProps {
  path: string;
  onOpenPalette: () => void;
}

export function TopBar({ path, onOpenPalette }: TopBarProps) {
  const { title, crumb } = titleFor(path);
  const assistant = useAssistant();
  const context = useQuery({
    queryKey: ['sending-context'],
    queryFn: getSendingContext,
    retry: false,
    staleTime: 60_000,
  });
  const account = accountsOf(context.data?.gmail).find((a) => a.isDefault && a.connected);

  return (
    <header className="flex flex-wrap items-center gap-4 border-b border-line bg-glass px-8 py-4 backdrop-blur-xl backdrop-saturate-[1.8]">
      <h1 className="m-0 mr-auto text-xl font-semibold tracking-[-0.01em]">
        {title}
        {crumb && <span className="font-normal text-mute"> &nbsp;/&nbsp; {crumb}</span>}
      </h1>
      <button
        type="button"
        onClick={onOpenPalette}
        className="relative flex h-11 w-[300px] max-w-full cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-panel pr-3 pl-3.5 text-sm text-mute"
      >
        <Search aria-hidden className="size-[18px] shrink-0" strokeWidth={1.6} />
        <span className="flex-1 text-left">Search or run a command</span>
        <kbd className="rounded-md border border-line bg-soft px-1.5 py-0.5 font-mono text-[11px] font-medium">
          ⌘K
        </kbd>
      </button>
      <span
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-panel px-3.5 text-[13px]"
        title="Sending account"
      >
        <StatusDot tone={account ? 'ok' : 'neutral'} className="size-1.5" />
        <span className="font-mono text-xs">{account?.address ?? 'No sending account'}</span>
      </span>
      <Button onClick={assistant.toggle} aria-pressed={assistant.open}>
        <MessageCircle aria-hidden className="size-[18px]" strokeWidth={1.6} />
        Assistant
      </Button>
    </header>
  );
}
