import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

interface AssistantApi {
  open: boolean;
  /** Text to put in the message box when the drawer opens (consumed once). */
  prefill: string | null;
  toggle: () => void;
  close: () => void;
  /** Open the drawer, optionally with a message already typed. */
  show: (prefill?: string) => void;
  clearPrefill: () => void;
}

const AssistantContext = createContext<AssistantApi | null>(null);

export function AssistantProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [prefill, setPrefill] = useState<string | null>(null);

  const toggle = useCallback(() => setOpen((o) => !o), []);
  const close = useCallback(() => setOpen(false), []);
  const show = useCallback((text?: string) => {
    setPrefill(text ?? null);
    setOpen(true);
  }, []);
  const clearPrefill = useCallback(() => setPrefill(null), []);

  const value = useMemo(
    () => ({ open, prefill, toggle, close, show, clearPrefill }),
    [open, prefill, toggle, close, show, clearPrefill],
  );
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

export function useAssistant(): AssistantApi {
  const api = useContext(AssistantContext);
  if (!api) throw new Error('useAssistant needs an AssistantProvider');
  return api;
}
