import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../icons';

// ---------------------------------------------------------------- back button

/**
 * Open sheets and pages, innermost last. The system back button (Android) and the browser's back gesture close the
 * innermost one instead of leaving the app. While any layer is open there is one extra ("guard") history entry; back
 * consumes it, closes the innermost layer and re-arms it if more layers are open.
 */
const layers: { id: number; close: () => void }[] = [];
let armed = false;
let skipPops = 0;
let nextId = 1;
let listening = false;

function arm() {
  if (armed) return;
  window.history.pushState({ ...(window.history.state ?? {}), owLayer: true }, '');
  armed = true;
}

function onPop() {
  if (skipPops > 0) {
    skipPops--;
    return;
  }
  armed = false;
  layers.pop()?.close();
  if (layers.length) arm();
}

/** While `open`, the back button calls `onClose`. */
export function useBackClose(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    if (!listening) {
      window.addEventListener('popstate', onPop);
      listening = true;
    }
    const id = nextId++;
    layers.push({ id, close: () => closeRef.current() });
    arm();
    return () => {
      const i = layers.findIndex((l) => l.id === id);
      if (i < 0) return; // closed by the back button
      layers.splice(i, 1);
      // Closed in the UI: drop the guard entry once nothing is open any more. Deferred, so a layer that re-opens at
      // once (React re-mounting effects) keeps it.
      setTimeout(() => {
        if (layers.length === 0 && armed) {
          armed = false;
          skipPops++;
          window.history.back();
        }
      }, 0);
    };
  }, [open]);
}

// ---------------------------------------------------------------- sheet

/** Bottom sheet: slides up over the app, closes on the backdrop, the close button, a swipe down or back. */
export function Sheet({
  title,
  onClose,
  children,
  tall = false,
  testId,
  action,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Use most of the screen height (lists); otherwise as tall as the content. */
  tall?: boolean;
  testId?: string;
  /** Extra control at the right of the title. */
  action?: ReactNode;
}) {
  useBackClose(true, onClose);
  const [dy, setDy] = useState(0);
  const start = useRef<number | null>(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="ph-sheet-backdrop" onClick={onClose}>
      <div
        className={`ph-sheet${tall ? ' tall' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        data-testid={testId}
        style={dy ? { transform: `translateY(${dy}px)`, transition: 'none' } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="ph-sheet-grip"
          onPointerDown={(e) => {
            start.current = e.clientY;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (start.current !== null) setDy(Math.max(0, e.clientY - start.current));
          }}
          onPointerUp={() => {
            start.current = null;
            if (dy > 90) onClose();
            setDy(0);
          }}
          onPointerCancel={() => {
            start.current = null;
            setDy(0);
          }}
        >
          <span className="ph-grip-bar" />
          <div className="ph-sheet-head">
            <h2>{title}</h2>
            {action}
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
        </div>
        <div className="ph-sheet-body">{children}</div>
      </div>
    </div>
  );
}

/** A list row in a sheet or page: icon, label, optional detail on the right, chevron when it opens something. */
export function Row({
  icon,
  children,
  detail,
  onClick,
  active,
  danger,
  chevron,
  testId,
  href,
}: {
  icon?: ReactNode;
  children: ReactNode;
  detail?: ReactNode;
  onClick?: () => void;
  active?: boolean;
  danger?: boolean;
  chevron?: boolean;
  testId?: string;
  href?: string;
}) {
  const body = (
    <>
      {icon && <span className="ph-row-icon">{icon}</span>}
      <span className="ph-row-label">{children}</span>
      {detail != null && <span className="ph-row-detail">{detail}</span>}
      {active && <Icon name="check" size={18} className="ph-row-check" />}
      {chevron && <Icon name="chevronRight" size={18} className="ph-row-chevron" />}
    </>
  );
  const cls = `ph-row${active ? ' active' : ''}${danger ? ' danger' : ''}`;
  return href ? (
    <a className={cls} href={href} target="_blank" rel="noreferrer" data-testid={testId}>
      {body}
    </a>
  ) : (
    <button type="button" className={cls} onClick={onClick} data-testid={testId}>
      {body}
    </button>
  );
}
