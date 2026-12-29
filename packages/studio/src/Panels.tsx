import { useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Bar } from './engine-types';
import { CandleChart } from './CandleChart';
import type { ChartMarker } from './CandleChart';
import { Sparkline } from './Sparkline';
import { priceNum } from './format';
import { equityPoints, backtest } from './analysis';
import type { ParamDef, RunOut } from './analysis';
import type { DatasetMeta } from './datasets';
import { SxI } from './icons';

export type Problem = {
  file: string | null;
  line: number | null;
  message: string;
  source: 'compile' | 'run';
};
export type LogEntry = { id: number; t: number; kind: 'info' | 'log' | 'error'; text: string };
export type RunState = {
  status: 'idle' | 'running' | 'ok' | 'error';
  result?: RunOut;
  bars: Bar[];
  symbol: string;
  interval: string;
  at?: number;
  stale: boolean;
  error?: string;
  ms?: number;
};
export const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'];

const hhmmss = (t: number) => new Date(t).toTimeString().slice(0, 8);
const fmtT = (t: number) => new Date(t).toISOString().slice(5, 16).replace('T', ' ');

/* ───────────────────────── Problems ───────────────────────── */

export function ProblemsPanel({
  problems,
  onJump,
  checking,
}: {
  problems: Problem[];
  onJump: (file: string | null, line: number | null) => void;
  checking: boolean;
}) {
  if (!problems.length)
    return (
      <div className="sx-empty-panel">
        <SxI name="check" size={18} />
        <span>{checking ? 'Checking…' : 'No problems found.'}</span>
      </div>
    );
  return (
    <ul className="sx-problems" aria-label="Problems">
      {problems.map((p, i) => (
        <li key={i}>
          <button
            type="button"
            onClick={() => onJump(p.file, p.line)}
            disabled={!p.file && !p.line}
            data-testid="problem"
          >
            <SxI name="alert" size={14} className="sx-err" />
            <span className="sx-prob-msg">{p.message}</span>
            <span className="sx-prob-loc mono">
              {p.file ?? 'project'}
              {p.line ? `:${p.line}` : ''}
            </span>
            <span className="sx-prob-src">{p.source === 'run' ? 'runtime' : 'compile'}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ───────────────────────── Console ───────────────────────── */

export function ConsolePanel({ logs, onClear }: { logs: LogEntry[]; onClear: () => void }) {
  return (
    <div className="sx-console">
      <div className="sx-console-bar">
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={onClear}
          disabled={!logs.length}
        >
          Clear
        </button>
      </div>
      {logs.length === 0 ? (
        <div className="sx-empty-panel">
          <SxI name="terminal" size={18} />
          <span>
            <code>print()</code> output and run messages appear here.
          </span>
        </div>
      ) : (
        <pre className="sx-log" aria-live="polite">
          {logs.map((l) => (
            <div key={l.id} className={`sx-log-${l.kind}`}>
              <span className="sx-log-t">{hhmmss(l.t)}</span>
              {l.text}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

/* ───────────────────────── Preview ───────────────────────── */

/** How many of the latest bars a run uses; the engine takes at most 20,000. */
export type RunWindow = '500' | '1000' | '5000' | '20000';
/** Shown under the run bar when scripts run on a server (openwick.io). */
export const SERVER_RUN_NOTE =
  "Runs on Openwick's servers. Your code and the selected bars are sent for the run only and are not stored.";
export const MAX_RUN_BARS = 20_000;

/** Test data picker and Run button. Runs use a CSV the user uploaded (nothing is fetched from the internet) and execute on Openwick's servers. */
export function RunControls({
  datasets,
  dataset,
  window: win,
  onChange,
  onUpload,
  onRun,
  running,
  uploadMsg,
  note = SERVER_RUN_NOTE,
}: {
  datasets: DatasetMeta[] | null;
  dataset: string | null;
  window: RunWindow;
  onChange: (p: { dataset?: string; window?: RunWindow }) => void;
  onUpload: (f: File) => void;
  onRun: () => void;
  running: boolean;
  uploadMsg: { ok: boolean; text: string } | null;
  /** The line under the run bar: where the script runs and what is sent. */
  note?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const has = !!datasets?.length;
  return (
    <form
      className="sx-runbar"
      onSubmit={(e) => {
        e.preventDefault();
        onRun();
      }}
    >
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        data-testid="studio-upload-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUpload(f);
          e.target.value = '';
        }}
      />
      {has ? (
        <>
          <label>
            <span>Test data</span>
            <select
              className="select"
              value={dataset ?? ''}
              onChange={(e) => onChange({ dataset: e.target.value })}
              data-testid="studio-dataset"
            >
              {datasets!.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.interval ?? '?'} · {d.rows.toLocaleString()} bars
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Bars</span>
            <select
              className="select"
              value={win}
              onChange={(e) => onChange({ window: e.target.value as RunWindow })}
            >
              <option value="500">Last 500</option>
              <option value="1000">Last 1,000</option>
              <option value="5000">Last 5,000</option>
              <option value="20000">Last 20,000 (max)</option>
            </select>
          </label>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => fileRef.current?.click()}
          >
            <SxI name="upload" size={13} /> Upload CSV
          </button>
          <button
            className="btn btn-primary btn-sm"
            disabled={running || !dataset}
            title="Ctrl/Cmd + Enter"
            data-testid="studio-run"
          >
            <SxI name={running ? 'refresh' : 'play'} size={13} /> {running ? 'Running…' : 'Run'}
          </button>
        </>
      ) : (
        <div className="sx-nodata">
          <div>
            <b>Upload test data to run your script</b>
            <span className="small muted">
              A CSV of candles with the header{' '}
              <span className="mono">time,open,high,low,close,volume</span> (time as Unix ms, Unix
              seconds or ISO-8601 UTC).
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => fileRef.current?.click()}
            data-testid="studio-upload"
          >
            <SxI name="upload" size={13} /> Upload CSV
          </button>
        </div>
      )}
      {uploadMsg && (
        <span
          className={`small ${uploadMsg.ok ? 'sx-ok' : 'ed-err'}`}
          role={uploadMsg.ok ? 'status' : 'alert'}
        >
          {uploadMsg.text}
        </span>
      )}
      <span className="sx-runbar-note small muted">{note}</span>
    </form>
  );
}

export function PreviewPanel({
  run,
  controls,
  onJump,
}: {
  run: RunState;
  controls: ReactNode;
  onJump: (f: string | null, l: number | null) => void;
}) {
  const r = run.result;
  const markers = useMemo<ChartMarker[]>(
    () =>
      r && !r.error
        ? r.signals.map((s) => ({ t: s.bar_time, side: s.side, price: s.price, note: s.note }))
        : [],
    [r],
  );
  const err = r?.error;
  return (
    <div className="sx-pv">
      {controls}
      {run.status === 'idle' && (
        <div className="sx-empty-panel big">
          <SxI name="chart" size={22} />
          <span>
            Press <span className="kbd">Ctrl</span> <span className="kbd">Enter</span> to run your
            script on real candles.
          </span>
        </div>
      )}
      {run.error && <p className="form-error">{run.error}</p>}
      {err && (
        <div className="form-error sx-run-err" role="alert">
          <b>
            {err.file ?? ''}
            {err.line ? `:${err.line}` : ''}{' '}
          </b>
          {err.message}
          {err.line ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onJump(err.file ?? 'main.star', err.line)}
            >
              Go to line
            </button>
          ) : null}
        </div>
      )}
      {r && run.bars.length > 0 && (
        <div className={`sx-chart ${run.status === 'running' ? 'busy' : ''}`}>
          {run.stale && (
            <p className="sx-stale small">
              <SxI name="info" size={13} /> The code changed since this run. Run again to refresh.
            </p>
          )}
          <header className="sx-chart-h">
            <b>{run.symbol}</b> <span className="muted mono small">{run.interval}</span>
            <span className="muted small num" style={{ marginLeft: 'auto' }}>
              {r.bars} bars · {r.duration_ms} ms · {r.signals.length} signals
            </span>
          </header>
          <CandleChart
            bars={run.bars}
            plots={err ? [] : r.plots}
            hlines={err ? [] : r.hlines}
            markers={markers}
            height={300}
            paneHeight={120}
            label={`${run.symbol} preview`}
          />
          <ul className="ed-legend small" aria-label="Plots">
            {r.plots.map((p) => (
              <li key={p.name}>
                <i style={{ background: p.color }} /> {p.name}
                <span className="muted">{p.pane === 'new' ? ' · own pane' : ''}</span>
              </li>
            ))}
            {r.hlines.map((h) => (
              <li key={h.name}>
                <i className="ed-dash" style={{ borderColor: h.color }} /> {h.name}{' '}
                <span className="muted num">{h.value}</span>
              </li>
            ))}
            {markers.length > 0 && (
              <li className="muted">
                <span className="up">▲</span> buy <span className="down">▼</span> sell ● close
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Backtest ───────────────────────── */

export function BacktestPanel({
  run,
  controls,
  kind,
}: {
  run: RunState;
  controls: ReactNode;
  kind: 'strategy' | 'indicator';
}) {
  const r = run.result;
  const test = useMemo(
    () => (r && !r.error && r.stats && run.bars.length ? backtest(r.signals, run.bars) : null),
    [r, run.bars],
  );
  const trades = useMemo(() => test?.trades ?? [], [test]);
  const stats = test?.stats;
  const eq = useMemo(() => equityPoints(trades), [trades]);
  return (
    <div className="sx-bt">
      {controls}
      {kind === 'indicator' && (
        <p className="small muted">
          This project looks like an indicator (no <code>signal()</code> calls), so there are no
          trades to test. Add signals to make it a strategy.
        </p>
      )}
      {!r && (
        <div className="sx-empty-panel big">
          <SxI name="chart" size={22} />
          <span>Run the project to see strategy statistics and trades.</span>
        </div>
      )}
      {stats && (
        <>
          {run.stale && (
            <p className="sx-stale small">
              <SxI name="info" size={13} /> The code changed since this run.
            </p>
          )}
          <div className="sx-kpis">
            <Stat label="Trades" value={stats.trades} />
            <Stat
              label="Win rate"
              value={stats.win_rate === null ? '–' : `${stats.win_rate.toFixed(0)}%`}
            />
            <Stat
              label="Net return"
              value={
                <span
                  className={stats.net_return_pct >= 0 ? 'up' : 'down'}
                >{`${stats.net_return_pct >= 0 ? '+' : ''}${stats.net_return_pct.toFixed(2)}%`}</span>
              }
              hint="Long / flat, stops and targets, no fees"
            />
            <Stat
              label="Max drawdown"
              value={
                <span className="down">{`-${Math.abs(stats.max_drawdown_pct).toFixed(2)}%`}</span>
              }
            />
            <div className="sx-stat sx-eq" aria-label="Equity curve">
              <span className="sx-stat-k">Equity (closed trades)</span>
              <Sparkline points={eq} width={200} height={36} />
            </div>
          </div>
          <div className="table-wrap sx-trades">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Entry (UTC)</th>
                  <th className="r">Entry</th>
                  <th>Exit (UTC)</th>
                  <th className="r">Exit</th>
                  <th className="r">Return</th>
                  <th className="r">Bars</th>
                </tr>
              </thead>
              <tbody>
                {trades.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted small">
                      No completed trades in this window.
                    </td>
                  </tr>
                )}
                {[...trades].reverse().map((t) => (
                  <tr key={t.n}>
                    <td className="num">{t.n}</td>
                    <td className="num small">{fmtT(t.entryT)}</td>
                    <td className="r num">{priceNum(t.entry)}</td>
                    <td className="num small">
                      {t.exitT ? fmtT(t.exitT) : <span className="chip chip-info">open</span>}
                      {(t.by === 'stop' || t.by === 'target') && (
                        <span className="muted"> {t.by}</span>
                      )}
                    </td>
                    <td className="r num">{t.exit !== null ? priceNum(t.exit) : '–'}</td>
                    <td
                      className={`r num ${t.retPct === null ? '' : t.retPct >= 0 ? 'up' : 'down'}`}
                    >
                      {t.retPct === null
                        ? '–'
                        : `${t.retPct >= 0 ? '+' : ''}${t.retPct.toFixed(2)}%`}
                    </td>
                    <td className="r num">{t.bars ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {r?.error && <p className="form-error">The last run failed: {r.error.message}</p>}
    </div>
  );
}
const Stat = ({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) => (
  <div className="sx-stat">
    <span className="sx-stat-k">{label}</span>
    <span className="sx-stat-v num">{value}</span>
    {hint && <span className="sx-stat-h small muted">{hint}</span>}
  </div>
);

/* ───────────────────────── Params ───────────────────────── */

export function ParamsPanel({
  defs,
  values,
  onChange,
  onReset,
}: {
  defs: ParamDef[];
  values: Record<string, number | boolean | string>;
  onChange: (name: string, v: number | boolean | string) => void;
  onReset: () => void;
}) {
  if (!defs.length)
    return (
      <div className="sx-empty-panel">
        <SxI name="sliders" size={18} />
        <span>
          No parameters yet. Add <code>param("length", 14)</code> to your code and it shows up here.
        </span>
      </div>
    );
  return (
    <div className="sx-params">
      <div className="sx-console-bar">
        <span className="small muted">
          Values used for Run and for Publish. Defaults come from your code.
        </span>
        <span className="spacer" />
        <button type="button" className="btn btn-quiet btn-sm" onClick={onReset}>
          Reset to defaults
        </button>
      </div>
      <div className="sx-param-grid">
        {defs.map((d) => {
          const v = values[d.name] ?? d.def;
          const id = `pp-${d.name}`;
          return (
            <div className="sx-param" key={d.name}>
              <label htmlFor={id}>
                <b className="mono">{d.name}</b>
                <span className="small muted">
                  {d.type} · default {String(d.def)} · {d.files.join(', ')}
                </span>
              </label>
              {d.type === 'bool' ? (
                <input
                  id={id}
                  type="checkbox"
                  checked={!!v}
                  onChange={(e) => onChange(d.name, e.target.checked)}
                />
              ) : d.type === 'str' ? (
                <input
                  id={id}
                  className="input"
                  value={String(v)}
                  onChange={(e) => onChange(d.name, e.target.value)}
                />
              ) : (
                <input
                  id={id}
                  className="input num"
                  type="number"
                  step={d.type === 'int' ? 1 : 'any'}
                  value={String(v)}
                  onChange={(e) =>
                    e.target.value !== '' &&
                    onChange(
                      d.name,
                      d.type === 'int'
                        ? Math.round(Number(e.target.value))
                        : Number(e.target.value),
                    )
                  }
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
