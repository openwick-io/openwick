import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons';

export interface Toast {
  id: number;
  title: ReactNode;
  body?: ReactNode;
  tone?: 'up' | 'down' | 'neutral' | 'error';
  onClick?: () => void;
  testId?: string;
  /** Stays until it is dismissed. */
  sticky?: boolean;
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = next.current++;
    setToasts((list) => {
      const passing = list.filter((x) => !x.sticky).slice(-3);
      return [...list.filter((x) => x.sticky || passing.includes(x)), { ...t, id }];
    });
    return id;
  }, []);
  return { toasts, push, dismiss };
}

function ToastItem({ t, onDismiss }: { t: Toast; onDismiss(id: number): void }) {
  useEffect(() => {
    if (t.sticky) return;
    const timer = setTimeout(() => onDismiss(t.id), 6000);
    return () => clearTimeout(timer);
  }, [t.id, t.sticky, onDismiss]);
  return (
    <div
      className={`toast ${t.tone ?? 'neutral'}`}
      role="status"
      data-testid={t.testId}
      onClick={t.onClick}
    >
      <div className="toast-bar" />
      <div className="toast-content">
        <div className="toast-title">{t.title}</div>
        {t.body && <div className="toast-body">{t.body}</div>}
      </div>
      <button
        type="button"
        className="icon-btn"
        aria-label="Dismiss"
        onClick={(e) => {
          e.stopPropagation();
          onDismiss(t.id);
        }}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss(id: number): void }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
