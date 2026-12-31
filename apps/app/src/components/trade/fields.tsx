import { useRef, useState, type ReactNode } from 'react';
import { Icon } from '../icons';
import { useDismiss } from '../ui';

/** Digits and one point; a comma counts as a point. */
const clean = (v: string): string | null => {
  const t = v.replace(',', '.').trim();
  return /^\d*\.?\d*$/.test(t) ? t : null;
};
export const valid = (v: string) => Number(v) > 0;

export function NumberField(p: {
  label: string;
  value: string;
  unit?: ReactNode;
  placeholder?: string;
  testId: string;
  /** The name is shown somewhere else. */
  bare?: boolean;
  onChange(v: string): void;
  /** Enter, or the field is left. */
  onDone?(): void;
}) {
  return (
    <label className="tk-field">
      {!p.bare && <span>{p.label}</span>}
      <input
        className="num"
        aria-label={p.bare ? p.label : undefined}
        inputMode="decimal"
        autoComplete="off"
        value={p.value}
        placeholder={p.placeholder}
        data-testid={p.testId}
        onChange={(e) => {
          const v = clean(e.target.value);
          if (v !== null) p.onChange(v);
        }}
        onBlur={p.onDone}
        onKeyDown={(e) => e.key === 'Enter' && p.onDone?.()}
      />
      {p.unit && <small>{p.unit}</small>}
    </label>
  );
}

export function Choice<T extends string>(p: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  testId?: string;
  onChange(v: T): void;
}) {
  return (
    <select
      className="tk-select"
      aria-label={p.label}
      value={p.value}
      data-testid={p.testId}
      onChange={(e) => p.onChange(e.target.value as T)}
    >
      {p.options.map(([id, label]) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function Segments<T extends string>(p: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  className?: string;
  /** Adds the option's name as a class to the active button. */
  toned?: boolean;
  testId?(v: T): string;
  /** Why this option cannot be chosen, or null. */
  off?(v: T): string | null;
  onChange(v: T): void;
}) {
  return (
    <div className={`seg ${p.className ?? ''}`} role="group" aria-label={p.label}>
      {p.options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          className={p.value === id ? `active ${p.toned ? id : ''}` : ''}
          aria-pressed={p.value === id}
          data-testid={p.testId?.(id)}
          disabled={!!p.off?.(id)}
          title={p.off?.(id) ?? undefined}
          onClick={() => p.onChange(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** A value with its name above it. */
export function Labelled(p: { label: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="tk-fgroup">
      <div className="tk-label">
        <span>{p.label}</span>
        {p.right}
      </div>
      {p.children}
    </div>
  );
}

export interface MenuOption<T extends string> {
  id: T;
  title: string;
  note?: string;
  /** A coin to show in front. */
  coin?: string;
}

/** Like a select, with room for a line of explanation. */
export function Menu<T extends string>(p: {
  label: string;
  value: T | null;
  options: readonly MenuOption<T>[];
  /** What the closed menu shows. */
  children: ReactNode;
  className?: string;
  testId: string;
  onChange(v: T): void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  return (
    <div className={`tk-menu ${p.className ?? ''}`} ref={ref}>
      <button
        type="button"
        className={p.value === null ? '' : 'active'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={p.label}
        data-testid={p.testId}
        onClick={() => setOpen(!open)}
      >
        {p.children}
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="tk-menu-list" role="menu">
          {p.options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={o.id === p.value}
              data-testid={`${p.testId}-${o.id}`}
              onClick={() => {
                setOpen(false);
                p.onChange(o.id);
              }}
            >
              {o.coin && <Coin name={o.coin} />}
              <span>
                <b>{o.title}</b>
                {o.note && <small>{o.note}</small>}
              </span>
              {o.id === p.value && <Icon name="check" size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const GLYPH: Record<string, string> = {
  BTC: '₿',
  ETH: 'Ξ',
  USDT: '₮',
  USD: '$',
  USDC: '$',
  EUR: '€',
};
const Coin = ({ name }: { name: string }) => (
  <i className="tk-coin" aria-hidden="true">
    {GLYPH[name] ?? name.slice(0, 1)}
  </i>
);

/** 0 to 100 percent of what is there. */
export function PercentSlider(p: { value: number; onChange(v: number): void }) {
  const at = Math.max(0, Math.min(100, p.value));
  return (
    <div className="tk-slider">
      <div className="tk-track" style={{ ['--at' as string]: `${at}%` }}>
        {[0, 25, 50, 75, 100].map((n) => (
          <i key={n} className={n <= at ? 'on' : ''} style={{ left: `${n}%` }} />
        ))}
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(at)}
          aria-label="Part of what is available"
          data-testid="ticket-slider"
          onChange={(e) => p.onChange(Number(e.target.value))}
        />
      </div>
      <div className="tk-marks">
        {[0, 25, 50, 75, 100].map((n) => (
          <button
            key={n}
            type="button"
            data-testid={`ticket-pct-${n}`}
            onClick={() => p.onChange(n)}
          >
            {n}%
          </button>
        ))}
      </div>
    </div>
  );
}
