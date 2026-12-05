import { useMemo, useState } from 'react';
import type { ParamDef } from '../scripts/types';
import {
  METRICS,
  MAX_GRID,
  MAX_SWEEP_PARAMS,
  defaultRange,
  gridSize,
  heat,
  metricById,
  rankResults,
  type ParamRange,
} from '../studio/optimize';
import type { OptimizeSettings, SweepSetting, WalkForwardSettings } from '../studio/store';
import type { OptState, WfState } from '../studio/useStudio';

function Progress(p: { done: number; total: number; testid: string; onCancel(): void }) {
  const f = p.total ? p.done / p.total : 0;
  return (
    <div
      className="studio-progress"
      data-testid={p.testid}
      role="progressbar"
      aria-valuenow={Math.round(f * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="studio-bar">
        <i style={{ width: `${f * 100}%` }} />
      </div>
      <span className="num">
        {p.done}/{p.total}
      </span>
      <button type="button" className="btn small" data-testid="studio-cancel" onClick={p.onCancel}>
        Cancel
      </button>
    </div>
  );
}

/** Which parameters to sweep, and over which range. Shared by optimisation and walk-forward. */
function Sweeps(p: {
  defs: ParamDef[];
  sweeps: Record<string, SweepSetting>;
  ranges: ParamRange[];
  onChange(name: string, s: SweepSetting): void;
}) {
  const size = p.ranges.length ? gridSize(p.ranges) : 0;
  return (
    <div className="studio-sweeps" data-testid="studio-sweeps">
      {p.defs.length === 0 && <p className="muted studio-note">No numeric parameters to sweep.</p>}
      {p.defs.map((d) => {
        const s = p.sweeps[d.name] ?? { ...(defaultRange(d) as ParamRange), enabled: false };
        const set = (patch: Partial<SweepSetting>) => p.onChange(d.name, { ...s, ...patch });
        const num = (k: 'from' | 'to' | 'step') => (
          <input
            type="number"
            aria-label={`${d.name} ${k}`}
            data-testid={`studio-sweep-${d.name}-${k}`}
            value={s[k]}
            step={d.type === 'int' ? 1 : 'any'}
            onChange={(e) =>
              Number.isFinite(e.target.valueAsNumber) && set({ [k]: e.target.valueAsNumber })
            }
          />
        );
        return (
          <div className={`studio-sweep${s.enabled ? ' on' : ''}`} key={d.name}>
            <label>
              <input
                type="checkbox"
                data-testid={`studio-sweep-${d.name}`}
                checked={s.enabled}
                onChange={(e) => set({ enabled: e.target.checked })}
              />
              <span>{d.name}</span>
            </label>
            {num('from')}
            {num('to')}
            {num('step')}
          </div>
        );
      })}
      <div className="studio-sweep-sum muted" data-testid="studio-grid-size">
        {p.ranges.length === 0
          ? 'Tick 1 to 3 parameters (from, to, step).'
          : p.ranges.length > MAX_SWEEP_PARAMS
            ? `At most ${MAX_SWEEP_PARAMS} parameters.`
            : size > MAX_GRID
              ? `${size} combinations is too many (max ${MAX_GRID}).`
              : `${size} combination${size === 1 ? '' : 's'}`}
      </div>
    </div>
  );
}

const cellStyle = (t: number): React.CSSProperties => ({
  background: `color-mix(in srgb, var(--up) ${Math.round(t * 55)}%, color-mix(in srgb, var(--down) ${Math.round((1 - t) * 40)}%, transparent))`,
});

export function StudioOptimize(p: {
  opt: OptState;
  settings: OptimizeSettings;
  numericDefs: ParamDef[];
  ranges: ParamRange[];
  current: Record<string, number | boolean | string>;
  onSettings(patch: Partial<OptimizeSettings>): void;
  onSweep(name: string, s: SweepSetting): void;
  onRun(): void;
  onCancel(): void;
  onApply(params: Record<string, number>): void;
}) {
  const metric = metricById(p.settings.metric);
  const [view, setView] = useState<'table' | 'matrix'>('table');
  const ranked = useMemo(
    () => rankResults(p.opt.results, metric, p.settings.minTrades),
    [p.opt.results, metric, p.settings.minTrades],
  );
  const vals = ranked
    .map((r) => (r.stats ? metric.get(r.stats) : null))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const running = p.opt.status === 'running';
  const names = p.opt.names;
  const isCurrent = (c: Record<string, number>) => names.every((n) => p.current[n] === c[n]);

  // 2-D matrix when exactly two parameters were swept
  const matrix = useMemo(() => {
    if (names.length !== 2) return null;
    const [a, b] = names as [string, string];
    const xs = [...new Set(p.opt.results.map((r) => r.params[b] as number))].sort((x, y) => x - y);
    const ys = [...new Set(p.opt.results.map((r) => r.params[a] as number))].sort((x, y) => x - y);
    const at = new Map(p.opt.results.map((r) => [`${r.params[a]}|${r.params[b]}`, r]));
    return { a, b, xs, ys, at };
  }, [names, p.opt.results]);

  return (
    <div className="studio-opt" data-testid="studio-optimize">
      <div className="studio-opt-bar">
        <label className="studio-field inline">
          <span>Metric</span>
          <select
            data-testid="studio-opt-metric"
            value={p.settings.metric}
            onChange={(e) => p.onSettings({ metric: e.target.value })}
          >
            {METRICS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="studio-field inline">
          <span>Min trades</span>
          <input
            type="number"
            min={0}
            data-testid="studio-opt-mintrades"
            value={p.settings.minTrades}
            onChange={(e) =>
              Number.isFinite(e.target.valueAsNumber) &&
              p.onSettings({ minTrades: Math.max(0, Math.round(e.target.valueAsNumber)) })
            }
          />
        </label>
        <span className="spacer" />
        <button
          type="button"
          className="btn primary small"
          data-testid="studio-optimize-run"
          disabled={running || p.ranges.length === 0}
          onClick={p.onRun}
        >
          Optimise
        </button>
      </div>
      <Sweeps
        defs={p.numericDefs}
        sweeps={p.settings.sweeps}
        ranges={p.ranges}
        onChange={p.onSweep}
      />
      {running && (
        <Progress
          done={p.opt.done}
          total={p.opt.total}
          testid="studio-opt-progress"
          onCancel={p.onCancel}
        />
      )}
      {p.opt.status === 'error' && (
        <p className="error-text studio-note" data-testid="studio-opt-error">
          {p.opt.message}
        </p>
      )}
      {(p.opt.status === 'done' || p.opt.status === 'cancelled') && (
        <div className="studio-opt-sum muted" data-testid="studio-opt-summary">
          {p.opt.status === 'cancelled' ? 'Cancelled after ' : ''}
          {p.opt.results.length} runs in {(p.opt.ms / 1000).toFixed(1)} s, ranked by{' '}
          {metric.label.toLowerCase()}. Past results are not a promise: check walk-forward before
          trusting a winner.
        </div>
      )}
      {p.opt.results.length > 0 && (
        <>
          {matrix && (
            <div className="seg studio-seg" role="tablist">
              <button
                type="button"
                className={view === 'table' ? 'active' : ''}
                onClick={() => setView('table')}
                data-testid="studio-opt-view-table"
              >
                Table
              </button>
              <button
                type="button"
                className={view === 'matrix' ? 'active' : ''}
                onClick={() => setView('matrix')}
                data-testid="studio-opt-view-matrix"
              >
                Heat map
              </button>
            </div>
          )}
          {view === 'matrix' && matrix ? (
            <div className="studio-matrix-wrap">
              <table className="studio-matrix" data-testid="studio-opt-matrix">
                <thead>
                  <tr>
                    <th>
                      {matrix.a} ↓ / {matrix.b} →
                    </th>
                    {matrix.xs.map((x) => (
                      <th key={x} className="num">
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.ys.map((y) => (
                    <tr key={y}>
                      <th className="num">{y}</th>
                      {matrix.xs.map((x) => {
                        const r = matrix.at.get(`${y}|${x}`);
                        const v =
                          r?.stats && r.stats.trades >= p.settings.minTrades
                            ? metric.get(r.stats)
                            : null;
                        return (
                          <td
                            key={x}
                            className="num"
                            style={
                              v === null
                                ? undefined
                                : cellStyle(heat(v, lo, hi, metric.higherIsBetter))
                            }
                            onClick={() => r && r.stats && p.onApply(r.params)}
                            data-testid={`studio-opt-cell-${y}-${x}`}
                          >
                            {v === null ? '·' : metric.fmt(v)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="studio-trades-wrap">
              <table className="log studio-opt-table" data-testid="studio-opt-results">
                <thead>
                  <tr>
                    <th className="num">#</th>
                    {names.map((n) => (
                      <th key={n} className="num">
                        {n}
                      </th>
                    ))}
                    <th className="num">{metric.label}</th>
                    <th className="num">Net %</th>
                    <th className="num">DD %</th>
                    <th className="num">Trades</th>
                    <th className="num">Win %</th>
                    <th className="num">PF</th>
                    <th className="num">Sharpe</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.slice(0, 300).map((r, i) => {
                    const s = r.stats;
                    const v = s ? metric.get(s) : null;
                    const thin = !!s && s.trades < p.settings.minTrades;
                    return (
                      <tr
                        key={JSON.stringify(r.params)}
                        data-testid={`studio-opt-row-${i}`}
                        className={`${isCurrent(r.params) ? 'sel' : ''}${thin || !s ? ' dim' : ''}`}
                        onClick={() => s && p.onApply(r.params)}
                        title={r.error ?? (s ? 'Click to apply these parameters' : '')}
                      >
                        <td className="num">{i + 1}</td>
                        {names.map((n) => (
                          <td key={n} className="num">
                            {r.params[n]}
                          </td>
                        ))}
                        <td
                          className="num studio-heat"
                          style={
                            s && v !== null && !thin
                              ? cellStyle(heat(v, lo, hi, metric.higherIsBetter))
                              : undefined
                          }
                        >
                          {r.error ? 'error' : v === null ? '—' : metric.fmt(v)}
                        </td>
                        <td className="num">{s ? s.netReturnPct.toFixed(2) : ''}</td>
                        <td className="num">{s ? s.maxDrawdownPct.toFixed(2) : ''}</td>
                        <td className="num">{s ? s.trades : ''}</td>
                        <td className="num">
                          {s?.winRatePct == null ? '' : s.winRatePct.toFixed(1)}
                        </td>
                        <td className="num">
                          {s?.profitFactor == null
                            ? ''
                            : Number.isFinite(s.profitFactor)
                              ? s.profitFactor.toFixed(2)
                              : '∞'}
                        </td>
                        <td className="num">{s?.sharpe == null ? '' : s.sharpe.toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function StudioWalkForward(p: {
  wf: WfState;
  settings: WalkForwardSettings;
  barsUsed: number;
  optimize: OptimizeSettings;
  numericDefs: ParamDef[];
  ranges: ParamRange[];
  onSettings(patch: Partial<WalkForwardSettings>): void;
  onSweep(name: string, s: SweepSetting): void;
  onRun(): void;
  onCancel(): void;
}) {
  const running = p.wf.status === 'running';
  const s = p.wf.summary;
  const metric = metricById(p.optimize.metric);
  return (
    <div className="studio-opt" data-testid="studio-wf">
      <p className="muted studio-note">
        Optimise the ticked parameters on each in-sample window by{' '}
        <b>{metric.label.toLowerCase()}</b>, then trade the winner on the next, unseen out-of-sample
        window. Only out-of-sample results count.
      </p>
      <div className="studio-opt-bar">
        <label className="studio-field inline">
          <span>Folds</span>
          <input
            type="number"
            min={1}
            max={12}
            data-testid="studio-wf-folds-input"
            value={p.settings.folds}
            onChange={(e) =>
              Number.isFinite(e.target.valueAsNumber) &&
              p.onSettings({ folds: Math.min(12, Math.max(1, Math.round(e.target.valueAsNumber))) })
            }
          />
        </label>
        <label className="studio-field inline">
          <span>In-sample</span>
          <input
            type="number"
            min={10}
            max={90}
            step={5}
            data-testid="studio-wf-ispct"
            value={p.settings.isPct}
            onChange={(e) =>
              Number.isFinite(e.target.valueAsNumber) &&
              p.onSettings({ isPct: Math.min(90, Math.max(10, e.target.valueAsNumber)) })
            }
          />
          <em>%</em>
        </label>
        <label className="studio-field inline">
          <input
            type="checkbox"
            data-testid="studio-wf-anchored"
            checked={p.settings.anchored}
            onChange={(e) => p.onSettings({ anchored: e.target.checked })}
          />
          <span>Anchored</span>
        </label>
        <span className="spacer" />
        <button
          type="button"
          className="btn primary small"
          data-testid="studio-wf-run"
          disabled={running || p.ranges.length === 0}
          onClick={p.onRun}
        >
          Run walk-forward
        </button>
      </div>
      <Sweeps
        defs={p.numericDefs}
        sweeps={p.optimize.sweeps}
        ranges={p.ranges}
        onChange={p.onSweep}
      />
      <div className="muted studio-note">{p.barsUsed} bars on the chart.</div>
      {running && (
        <Progress
          done={p.wf.done}
          total={p.wf.total}
          testid="studio-wf-progress"
          onCancel={p.onCancel}
        />
      )}
      {p.wf.status === 'error' && (
        <p className="error-text studio-note" data-testid="studio-wf-error">
          {p.wf.message}
        </p>
      )}
      {s && (
        <div className="studio-stats" data-testid="studio-wf-summary">
          <div className="studio-stat" data-testid="studio-wf-stat-oos-return">
            <span>OOS return (chained)</span>
            <b className={`num ${s.oosCompoundedPct >= 0 ? 'up' : 'down'}`}>
              {s.oosCompoundedPct.toFixed(2)}%
            </b>
          </div>
          <div className="studio-stat" data-testid="studio-wf-stat-oos-mean">
            <span>OOS mean / fold</span>
            <b className="num">{s.oosMeanReturnPct.toFixed(2)}%</b>
          </div>
          <div className="studio-stat">
            <span>IS mean / fold</span>
            <b className="num">{s.isMeanReturnPct.toFixed(2)}%</b>
          </div>
          <div
            className="studio-stat"
            data-tip="Mean OOS return divided by mean IS return; near 1 is robust, near 0 is overfit"
          >
            <span>Efficiency</span>
            <b className="num">{s.efficiency === null ? '—' : s.efficiency.toFixed(2)}</b>
          </div>
          <div className="studio-stat">
            <span>Profitable folds</span>
            <b className="num">{s.profitableFoldsPct.toFixed(0)}%</b>
          </div>
          <div className="studio-stat">
            <span>OOS trades</span>
            <b className="num">{s.oosTrades}</b>
          </div>
          <div className="studio-stat">
            <span>Worst OOS DD</span>
            <b className="num down">−{s.worstOosDrawdownPct.toFixed(2)}%</b>
          </div>
        </div>
      )}
      {p.wf.results.length > 0 && (
        <div className="studio-trades-wrap">
          <table className="log" data-testid="studio-wf-table">
            <thead>
              <tr>
                <th className="num">Fold</th>
                <th>Out-of-sample window</th>
                <th>Chosen params</th>
                <th className="num">IS {metric.label}</th>
                <th className="num">OOS net %</th>
                <th className="num">OOS DD %</th>
                <th className="num">OOS trades</th>
                <th className="num">OOS Sharpe</th>
              </tr>
            </thead>
            <tbody>
              {p.wf.results.map((r) => (
                <tr key={r.fold.fold} data-testid={`studio-wf-row-${r.fold.fold}`}>
                  <td className="num">{r.fold.fold}</td>
                  <td className="num muted">
                    bars {r.fold.oosStart}–{r.fold.oosEnd}
                  </td>
                  <td className="num">
                    {r.params ? (
                      Object.entries(r.params)
                        .map(([k, v]) => `${k}=${v}`)
                        .join(' ')
                    ) : (
                      <span className="error-text">{r.error}</span>
                    )}
                  </td>
                  <td className="num">
                    {r.isStats && metric.get(r.isStats) !== null
                      ? metric.fmt(metric.get(r.isStats) as number)
                      : '—'}
                  </td>
                  <td
                    className={`num ${r.oosStats ? (r.oosStats.netReturnPct >= 0 ? 'up' : 'down') : ''}`}
                  >
                    {r.oosStats ? r.oosStats.netReturnPct.toFixed(2) : '—'}
                  </td>
                  <td className="num">{r.oosStats ? r.oosStats.maxDrawdownPct.toFixed(2) : '—'}</td>
                  <td className="num">{r.oosStats ? r.oosStats.trades : '—'}</td>
                  <td className="num">
                    {r.oosStats?.sharpe == null ? '—' : r.oosStats.sharpe.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
