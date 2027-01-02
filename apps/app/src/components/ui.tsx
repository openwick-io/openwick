import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Icon, type IconName } from './icons';
import { useBackClose } from './phone/Sheet';
import { isAndroidApp } from '../lib/androidBack';

/** Call `onClose` on a pointerdown outside `ref` or on Escape while `active`. */
export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  active = true,
  /** A second element that counts as inside, for a popover rendered elsewhere. */
  also?: RefObject<HTMLElement | null>,
) {
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    if (!active) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t) && !also?.current?.contains(t)) cb.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cb.current();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [ref, active, also]);
}

export function IconButton({
  icon,
  label,
  desc,
  shortcut,
  onClick,
  active,
  disabled,
  className,
  size,
  children,
  tipSide = 'bottom',
  testId,
}: {
  testId?: string;
  icon: IconName;
  label: string;
  /** One-line explanation shown under the title in the tooltip. */
  desc?: string;
  /** Keyboard shortcut shown as key caps, e.g. `Alt+T`. */
  shortcut?: string;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  size?: number;
  children?: ReactNode;
  tipSide?: 'bottom' | 'right' | 'left' | 'top';
}) {
  return (
    <button
      type="button"
      className={`icon-btn${active ? ' active' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      aria-pressed={active}
      data-tip={label}
      data-tip-desc={desc}
      data-tip-key={shortcut}
      data-tip-side={tipSide}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
    >
      <Icon name={icon} size={size} />
      {children}
    </button>
  );
}

export function Modal({
  title,
  onClose,
  children,
  width = 440,
  footer,
  testId,
  backClose = true,
  outside = true,
  page = false,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  testId?: string;
  /** On a phone and in the Android app the back button closes the dialog, like a sheet. */
  backClose?: boolean;
  /** A click next to the dialog closes it. Not where something typed would be lost. */
  outside?: boolean;
  /** Fills a phone like the pages of its menu, with a way back instead of a cross. */
  page?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  useDismiss(outside ? ref : backdrop, onClose);
  const [onPhone] = useState(
    () =>
      isAndroidApp() ||
      (typeof document !== 'undefined' && document.documentElement.dataset.form === 'phone'),
  );
  useBackClose(backClose && onPhone, onClose);
  useEffect(() => {
    const find = (s: string) => ref.current?.querySelector<HTMLElement>(s);
    const el = find('[data-autofocus]') ?? find('input, select, button:not(.modal-close)');
    el?.focus();
  }, []);
  return (
    <div className="modal-backdrop" ref={backdrop}>
      <div
        ref={ref}
        className={`modal${page ? ' page' : ''}`}
        role="dialog"
        aria-modal="true"
        data-testid={testId}
        style={{ width }}
      >
        <div className="modal-head">
          {page && (
            <button
              type="button"
              className="modal-close icon-btn"
              aria-label="Back"
              data-autofocus
              onClick={onClose}
            >
              <Icon name="chevronRight" size={20} className="ph-back" />
            </button>
          )}
          <h2>{title}</h2>
          {!page && (
            <button
              type="button"
              className="modal-close icon-btn"
              aria-label="Close"
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          )}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
}
