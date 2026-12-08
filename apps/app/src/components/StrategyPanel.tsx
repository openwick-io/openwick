import { useState } from 'react';
import { formatValue, pricePrecision } from '@openwick/chart';
import type { ScriptRun } from '../state/useScripts';
import type { ScriptStudyConfig } from '../state/workspace';
import { Icon } from './icons';
import { sideClass } from './Sidebar';

function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

const pct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;

export interface StrategyEntry {
  study: ScriptStudyConfig;
  run: ScriptRun | undefined;
}

/** Strategy tab: backtest stats and signals of a strategy script on the chart. */
export function StrategyPanel({
  entries,
  tfLabel,
  symbol,
}: {
  entries: StrategyEntry[];
  tfLabel: string;
  symbol: string;
}) {
  const [pick, setPick] = useState<string | null>(null);
  if (entries.length === 0)
    return (
      <div className="bp-empty">
        <Icon name="strategy" size={22} />
        <p>
          <b>No strategy on the chart.</b>{' '}
          {document.documentElement.dataset.form === 'phone' ? (
            <>Open the Marketplace tab</>
          ) : (
            <>
              Press <kbd>/</kbd>
            </>
          )}
          , filter by <i>Strategies</i> and add one, for example <i>EMA Cross</i>. Free, runs on
          your device, no account needed.
        </p>
      </div>
    );
  const e = entries.find((x) => x.study.id === pick) ?? (entries[0] as StrategyEntry);
  const rr = e.run?.result;
  const stats = rr?.stats;
  const signals = rr?.signals ?? [];
  // Pair entries with exits (long/flat) to show the return of each closed trade.
  const rets: (number | null)[] = [];
  let entry: number | null = null;
  for (const s of signals) {
    if (s.side === 'buy') {
      entry ??= s.price;
      rets.push(null);
    } else if (entry !== null) {
      rets.push((s.price / entry - 1) * 100);
      entry = null;
    } else rets.push(null);
  }
  // newest first, capped so very chatty strategies stay responsive
  const order = signals
    .map((_, i) => i)
    .reverse()
    .slice(0, 500);
  const stat = (label: string, value: string, tone?: string) => (
    <div className="st-tile">
      <span>{label}</span>
      <b className={`num ${tone ?? ''}`}>{value}</b>
    </div>
  );
  return (
    <div className="strategy-panel">
      <div className="st-head">
        {entries.length > 1 ? (
          <select
            value={e.study.id}
            onChange={(ev) => setPick(ev.target.value)}
            aria-label="Strategy"
          >
            {entries.map((x) => (
              <option key={x.study.id} value={x.study.id}>
                {x.study.name}
              </option>
            ))}
          </select>
        ) : (
          <b className="st-name">{e.study.name}</b>
        )}
        <span className="muted st-sub">
          {symbol} · {tfLabel}
          {rr ? ` · ${rr.bars} bars` : ''}
        </span>
        {e.run?.status === 'running' && <span className="muted">Running…</span>}
        {e.run?.status === 'error' && (
          <span className="error-text">
            {e.run.error?.line ? `Line ${e.run.error.line}: ` : ''}
            {e.run.error?.message}
          </span>
        )}
      </div>
      {stats && (
        <div className="st-stats">
          {stat('Trades', String(stats.trades))}
          {stat('Win rate', stats.win_rate === null ? '—' : `${stats.win_rate.toFixed(1)}%`)}
          {stat('Net return', pct(stats.net_return_pct), stats.net_return_pct >= 0 ? 'up' : 'down')}
          {stat('Max drawdown', `${stats.max_drawdown_pct.toFixed(2)}%`, 'down')}
          <small className="st-note">
            Long/flat backtest on the bars shown, no promise about the future.
          </small>
        </div>
      )}
      {signals.length > 0 ? (
        <table className="log">
          <thead>
            <tr>
              <th>Bar time (UTC)</th>
              <th>Side</th>
              <th className="num">Price</th>
              <th className="num">Trade return</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {order.map((i) => {
              const s = signals[i] as (typeof signals)[number];
              const r = rets[i];
              return (
                <tr key={i}>
                  <td className="num">{fmtTime(s.bar_time)}</td>
                  <td>
                    <span className={`side-chip ${sideClass(s.side)}`}>{s.side}</span>
                  </td>
                  <td className="num">{formatValue(s.price, pricePrecision(s.price))}</td>
                  <td className={`num ${r == null ? '' : r >= 0 ? 'up' : 'down'}`}>
                    {r == null ? '—' : pct(r)}
                  </td>
                  <td className="muted">{s.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        rr && <p className="st-none muted">This strategy produced no signals on these bars.</p>
      )}
    </div>
  );
}
