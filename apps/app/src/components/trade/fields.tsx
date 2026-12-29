import type { ReactNode } from 'react';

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
  onChange(v: string): void;
  /** Enter, or the field is left. */
  onDone?(): void;
}) {
  return (
    <label className="tk-field">
      <span>{p.label}</span>
      <input
        className="num"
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
