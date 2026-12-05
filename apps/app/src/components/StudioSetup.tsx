import type { ParamDef, ParamValue } from '../scripts/types';
import type { SizeMode } from '../studio/backtest';
import type { BtSettings } from '../studio/store';

function NumField(p: {
  id: string;
  label: string;
  value: number;
  step?: number | 'any';
  min?: number;
  suffix?: string;
  onChange(v: number): void;
}) {
  return (
    <label className="studio-field">
      <span>{p.label}</span>
      <span className="studio-input">
        <input
          type="number"
          data-testid={p.id}
          value={Number.isFinite(p.value) ? p.value : ''}
          step={p.step ?? 'any'}
          min={p.min}
          onChange={(e) => {
            const v = e.target.valueAsNumber;
            if (Number.isFinite(v)) p.onChange(v);
          }}
        />
        {p.suffix && <em>{p.suffix}</em>}
      </span>
    </label>
  );
}

export function StudioParams(p: {
  defs: ParamDef[];
  values: Record<string, ParamValue>;
  onChange(name: string, v: ParamValue): void;
  onReset(): void;
}) {
  return (
    <section className="studio-card" data-testid="studio-params">
      <header>
        <b>Parameters</b>
        <span className="muted">from param()</span>
        <span className="spacer" />
        {p.defs.length > 0 && (
          <button
            type="button"
            className="studio-link"
            data-testid="studio-params-reset"
            onClick={p.onReset}
          >
            Defaults
          </button>
        )}
      </header>
      {p.defs.length === 0 ? (
        <p className="muted studio-note">
          No <code>param(&quot;name&quot;, default)</code> calls in the project. Add one and a
          control appears here.
        </p>
      ) : (
        p.defs.map((d) => {
          const v = p.values[d.name] as ParamValue;
          const id = `studio-param-${d.name}`;
          if (d.type === 'bool')
            return (
              <label className="studio-field" key={d.name}>
                <span>{d.name}</span>
                <input
                  type="checkbox"
                  data-testid={id}
                  checked={v === true}
                  onChange={(e) => p.onChange(d.name, e.target.checked)}
                />
              </label>
            );
          if (d.type === 'string')
            return (
              <label className="studio-field" key={d.name}>
                <span>{d.name}</span>
                <span className="studio-input">
                  <input
                    type="text"
                    data-testid={id}
                    value={String(v)}
                    onChange={(e) => p.onChange(d.name, e.target.value)}
                  />
                </span>
              </label>
            );
          return (
            <NumField
              key={d.name}
              id={id}
              label={d.name}
              value={v as number}
              step={d.type === 'int' ? 1 : 'any'}
              onChange={(x) => p.onChange(d.name, d.type === 'int' ? Math.round(x) : x)}
            />
          );
        })
      )}
    </section>
  );
}

export function StudioSettings(p: {
  s: BtSettings;
  barsAvailable: number;
  onChange(patch: Partial<BtSettings>): void;
}) {
  const s = p.s;
  return (
    <section className="studio-card" data-testid="studio-settings">
      <header>
        <b>Backtest</b>
        <span className="muted">runs on your device</span>
      </header>
      <NumField
        id="studio-capital"
        label="Initial capital"
        value={s.initialCapital}
        min={1}
        onChange={(v) => p.onChange({ initialCapital: Math.max(1, v) })}
      />
      <NumField
        id="studio-fee"
        label="Fee per fill"
        value={s.feePct}
        min={0}
        step={0.01}
        suffix="%"
        onChange={(v) => p.onChange({ feePct: Math.max(0, v) })}
      />
      <NumField
        id="studio-slippage"
        label="Slippage"
        value={s.slippagePct}
        min={0}
        step={0.01}
        suffix="%"
        onChange={(v) => p.onChange({ slippagePct: Math.max(0, v) })}
      />
      <label className="studio-field">
        <span>Position size</span>
        <span className="studio-input">
          <select
            data-testid="studio-size-mode"
            value={s.sizeMode}
            onChange={(e) => p.onChange({ sizeMode: e.target.value as SizeMode })}
          >
            <option value="percent">% of equity</option>
            <option value="cash">Fixed cash</option>
            <option value="units">Fixed units</option>
          </select>
        </span>
      </label>
      <NumField
        id="studio-size"
        label={
          s.sizeMode === 'percent'
            ? 'Size (%)'
            : s.sizeMode === 'cash'
              ? 'Cash per trade'
              : 'Units per trade'
        }
        value={s.sizeValue}
        min={0}
        onChange={(v) => p.onChange({ sizeValue: Math.max(0, v) })}
      />
      <label className="studio-field">
        <span>Fill at</span>
        <span className="studio-input">
          <select
            data-testid="studio-fill"
            value={s.fill}
            onChange={(e) =>
              p.onChange({ fill: e.target.value === 'close' ? 'close' : 'nextOpen' })
            }
          >
            <option value="nextOpen">Next bar open</option>
            <option value="close">Signal bar close</option>
          </select>
        </span>
      </label>
      <label
        className="studio-field"
        data-tip="Exit at the stop= / target= of the entry signal when a bar's range touches it (stop first)"
      >
        <span>Use stop / target</span>
        <input
          type="checkbox"
          data-testid="studio-use-stops"
          checked={s.useStops}
          onChange={(e) => p.onChange({ useStops: e.target.checked })}
        />
      </label>
      <label className="studio-field" data-tip="A sell signal opens a short when flat">
        <span>Allow shorting</span>
        <input
          type="checkbox"
          data-testid="studio-allow-short"
          checked={s.allowShort}
          onChange={(e) => p.onChange({ allowShort: e.target.checked })}
        />
      </label>
      <NumField
        id="studio-bars"
        label={`Bars (of ${p.barsAvailable})`}
        value={s.maxBars}
        min={50}
        step={50}
        onChange={(v) => p.onChange({ maxBars: Math.round(Math.min(5000, Math.max(50, v))) })}
      />
    </section>
  );
}
