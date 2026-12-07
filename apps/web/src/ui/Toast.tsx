import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from './Button';

interface ToastInput {
  message: string;
  action?: { label: string; run: () => void };
}

interface ToastItem extends ToastInput {
  id: number;
}

const DISMISS_MS = 6000;
const ToastContext = createContext<((t: ToastInput) => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback(
    (id: number) => setItems((all) => all.filter((t) => t.id !== id)),
    [],
  );
  const push = useCallback(
    (t: ToastInput) => {
      const id = nextId.current++;
      setItems((all) => [...all, { ...t, id }]);
      window.setTimeout(() => dismiss(id), DISMISS_MS);
    },
    [dismiss],
  );
  const value = useMemo(() => push, [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-line bg-glass px-[18px] py-3.5 shadow-card backdrop-blur-xl"
          >
            <CheckCircle2 aria-hidden className="size-[18px] text-brand" strokeWidth={1.6} />
            <span>{t.message}</span>
            {t.action && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  t.action?.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </Button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): (t: ToastInput) => void {
  const push = useContext(ToastContext);
  if (!push) throw new Error('useToast needs a ToastProvider');
  return push;
}
