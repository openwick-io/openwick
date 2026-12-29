import { useState } from 'react';
import { formatValue, pricePrecision } from '@openwick/chart';
import type { Signal, Trade } from '@openwick/studio';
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

interface Row {
  key: string;
  time: number;
  side: Signal['side'];
  label: string;
  price: number;
  ret: number | null;
  note: string;
}

/** The signals, plus a row for each trade that ended at its stop or target. Newest first, at most 500. */
export function strategyRows(signals: Signal[], trades: Trade[]): Row[] {
  const exits = new Map<number, Trade>(); // by exit signal: at most one trade closes per bar and price
  const rows: Row[] = [];
  for (const t of trades) {
    if (t.exitT === null || t.exit === null) continue;
    if (t.by === 'signal') exits.set(t.exitT, t);
    else
      rows.push({
        key: `x${t.n}`,
        time: t.exitT,
        side: 'close',
        label: t.by === 'stop' ? 'stop' : 'target',
        price: t.exit,
        ret: t.retPct,
        note: t.by === 'stop' ? 'Left at the stop' : 'Left at the target',
      });
  }
  signals.forEach((s, i) => {
    const t = s.side === 'buy' ? undefined : exits.get(s.bar_time);
    if (t) exits.delete(s.bar_time);
    rows.push({
      key: `s${i}`,
      time: s.bar_time,
      side: s.side,
      label: s.side,
      price: s.price,
      ret: t?.retPct ?? null,
      note: s.note,
    });
  });
  // Stable: on the same bar the level was hit before the signals at the close.
  return rows
    .sort((a, b) => a.time - b.time)
    .reverse()
    .slice(0, 500);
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
  const stats = e.run?.test?.stats;
  const signals = rr?.signals ?? [];
  const rows = strategyRows(signals, e.run?.test?.trades ?? []);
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
            Long/flat test on the bars shown, with stops and targets, without fees. No promise about
            the future.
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
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="num">{fmtTime(r.time)}</td>
                <td>
                  <span className={`side-chip ${sideClass(r.side)}`}>{r.label}</span>
                </td>
                <td className="num">{formatValue(r.price, pricePrecision(r.price))}</td>
                <td className={`num ${r.ret === null ? '' : r.ret >= 0 ? 'up' : 'down'}`}>
                  {r.ret === null ? '—' : pct(r.ret)}
                </td>
                <td className="muted">{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        rr && <p className="st-none muted">This strategy produced no signals on these bars.</p>
      )}
    </div>
  );
}
