import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Send, Square } from 'lucide-react';
import {
  createChat,
  getChat,
  listChatSessions,
  postMessage,
  stopChat,
  type ChatMessage,
} from '@/api/chat';
import { isUnavailable } from '@/api/http';
import { useAssistant } from './assistant';
import { Button, Drawer, EmptyState, ErrorNote, IconButton, Input, Label } from '@/ui';
import { cn } from '@/lib/utils';

const POLL_MS = 1500;

function Message({ m }: { m: ChatMessage }) {
  if (m.role === 'user')
    return (
      <div className="max-w-[90%] self-end rounded-2xl bg-brand-soft px-3.5 py-3 text-[13px] leading-relaxed whitespace-pre-wrap">
        {m.content}
      </div>
    );
  if (m.role === 'assistant')
    return (
      <div className="rounded-2xl bg-soft px-3.5 py-3 text-[13px] leading-relaxed whitespace-pre-wrap">
        {m.content}
      </div>
    );
  if (m.role === 'tool') {
    return (
      <details className="text-xs text-mute">
        <summary className="cursor-pointer">{m.content.replace(/^mcp__quarry__/, '')}</summary>
        <pre className="mt-1 overflow-x-auto rounded-lg bg-soft p-2 whitespace-pre-wrap">
          {String(m.meta.input ?? m.meta.error ?? '')}
        </pre>
      </details>
    );
  }
  return (
    <div className={cn('text-xs text-mute', m.meta.kind === 'code_change' && 'text-ink')}>
      {m.content}
    </div>
  );
}

export function AssistantDrawer() {
  const { close, prefill, clearPrefill } = useAssistant();
  const qc = useQueryClient();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const bottom = useRef<HTMLDivElement>(null);

  const sessions = useQuery({
    queryKey: ['chat-sessions'],
    queryFn: listChatSessions,
    retry: false,
  });
  const sessionId = activeId ?? sessions.data?.[0]?.id ?? null;
  const chat = useQuery({
    queryKey: ['chat', sessionId],
    queryFn: () => getChat(sessionId ?? ''),
    enabled: !!sessionId,
    refetchInterval: (q) => (q.state.data?.running ? POLL_MS : false),
  });
  const running = chat.data?.running ?? false;

  useEffect(() => {
    if (prefill === null) return;
    setText(prefill);
    clearPrefill();
  }, [prefill, clearPrefill]);

  const messageCount = chat.data?.messages.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messageCount]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
    void qc.invalidateQueries({ queryKey: ['chat', sessionId] });
  };
  const newChat = useMutation({
    mutationFn: createChat,
    onSuccess: (s) => {
      setActiveId(s.id);
      void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
    },
  });
  const post = useMutation({
    mutationFn: async (message: string) => {
      const id = sessionId ?? (await createChat()).id;
      setActiveId(id);
      await postMessage(id, message);
    },
    onSuccess: () => setText(''),
    onSettled: refresh,
  });
  const stop = useMutation({ mutationFn: () => stopChat(sessionId ?? ''), onSettled: refresh });

  const submit = () => {
    const message = text.trim();
    if (message && !running) post.mutate(message);
  };
  const unavailable = isUnavailable(sessions.error);

  return (
    <Drawer title="Assistant" onClose={close}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto" aria-live="polite">
        {unavailable && (
          <EmptyState title="Assistant is off">
            Enable `chat.enabled` in the server config to chat with Quarry.
          </EmptyState>
        )}
        {!unavailable && messageCount === 0 && !chat.isPending && (
          <p className="m-0 text-[13px] text-mute">
            Ask or instruct. For example: tighten the selected drafts, or explain why one was
            rejected. It never approves or sends anything.
          </p>
        )}
        {chat.data?.messages.map((m) => (
          <Message key={m.id} m={m} />
        ))}
        {running && <p className="m-0 animate-pulse text-xs text-mute">Working...</p>}
        <div ref={bottom} />
      </div>
      <ErrorNote error={post.error} />
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <Label htmlFor="assistant-input" className="mb-0">
            Message
          </Label>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => newChat.mutate()}
            disabled={unavailable || newChat.isPending}
          >
            <Plus aria-hidden className="size-4" /> New chat
          </Button>
        </div>
        <div className="flex gap-2">
          <Input
            id="assistant-input"
            value={text}
            placeholder="Ask or instruct"
            disabled={unavailable}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
          />
          {running ? (
            <IconButton icon={Square} label="Stop" onClick={() => stop.mutate()} />
          ) : (
            <IconButton
              icon={Send}
              label="Send message"
              variant="primary"
              onClick={submit}
              disabled={unavailable || !text.trim() || post.isPending}
            />
          )}
        </div>
      </div>
    </Drawer>
  );
}
