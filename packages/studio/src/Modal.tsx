import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { SxI } from './icons';

/** Minimal accessible dialog: Escape closes (unless `persistent`), focus moves in and returns, Tab stays inside. */
export function Modal({
  title,
  children,
  onClose,
  wide,
  persistent,
  footer,
  label,
}: {
  title: ReactNode;
  children: ReactNode;
  onClose?: () => void;
  wide?: boolean;
  persistent?: boolean;
  footer?: ReactNode;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>(
      '[data-autofocus], input:not([type=hidden]), textarea, select, button.btn-primary',
    );
    (first ?? el)?.focus();
    return () => prev?.focus?.();
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && !persistent && onClose) {
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab' && ref.current) {
      const f = [
        ...ref.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const a = f[0]!;
      const z = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    }
  };
  return (
    <div className="modal-root sx-modal-root" onKeyDown={onKey}>
      <div className="drawer-scrim" onClick={persistent ? undefined : onClose} />
      <div
        ref={ref}
        className={`modal sx-modal ${wide ? 'wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === 'string' ? title : undefined)}
        tabIndex={-1}
      >
        <div className="modal-head">
          <h2 className="h3" style={{ margin: 0 }}>
            {title}
          </h2>
          {onClose && !persistent && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={onClose}
              aria-label="Close"
            >
              <SxI name="x" />
            </button>
          )}
        </div>
        <div className="sx-modal-body">{children}</div>
        {footer && <div className="sx-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
