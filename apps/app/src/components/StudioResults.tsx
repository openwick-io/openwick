import { useMemo } from 'react';
import { formatValue, pricePrecision } from '@openwick/chart';
import type { BtResult, BtStats, Trade } from '../studio/backtest';
import { fmtMoney } from '../studio/chartmath';
import type { RunState } from '../studio/useStudio';
import { EquityChart } from './StudioCharts';

const pct = (v: number | null, d = 2) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`);
const num2 = (v: number | null) => (v === null ? '—' : Number.isFinite(v) ? v.toFixed(2) : '∞');
const money = (v: number | null) =>
  v === null ? '—' : `${v >= 0 ? '+' : '−'}${fmtMoney(Math.abs(v))}`;
const tone = (v: number | null) => (v === null || v === 0 ? '' : v > 0 ? 'up' : 'down');

export function fmtTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
}

export interface StatTile {
  id: string;
  label: string;
  value: string;
  tone?: string;
  hint?: string;
}

/** The stats shown in the grid; `id` becomes `data-testid="studio-stat-<id>"`. */
export function statTiles(s: BtStats): StatTile[] {
  return [
    {
      id: 'net-return',
      label: 'Net return',
      value: pct(s.netReturnPct),
      tone: tone(s.netReturnPct),
      hint: 'After fees and slippage, open position marked at the last close',
    },
    { id: 'net-profit', label: 'Net profit', value: money(s.netProfit), tone: tone(s.netProfit) },
    { id: 'buy-hold', label: 'Buy & hold', value: pct(s.buyHoldPct), tone: tone(s.buyHoldPct) },
    {
      id: 'cagr',
      label: 'CAGR',
      value: pct(s.cagrPct, 1),
      tone: tone(s.cagrPct),
      hint: 'Shown only for windows of 30 days or more',
    },
    {
      id: 'max-drawdown',
      label: 'Max drawdown',
      value: `−${s.maxDrawdownPct.toFixed(2)}%`,
      tone: s.maxDrawdownPct > 0 ? 'down' : '',
      hint: 'Largest peak-to-trough fall of the equity curve',
    },
    {
      id: 'sharpe',
      label: 'Sharpe',
      value: num2(s.sharpe),
      hint: 'Mean / standard deviation of bar returns, annualised, risk-free rate 0',
    },
    {
      id: 'sortino',
      label: 'Sortino',
      value: num2(s.sortino),
      hint: 'Like Sharpe, downside deviation only',
    },
    { id: 'trades', label: 'Trades', value: String(s.trades) },
    {
      id: 'win-rate',
      label: 'Win rate',
      value: s.winRatePct === null ? '—' : `${s.winRatePct.toFixed(1)}%`,
    },
    {
      id: 'profit-factor',
      label: 'Profit factor',
      value: num2(s.profitFactor),
      hint: 'Gross profit / gross loss',
    },
    { id: 'avg-trade', label: 'Avg trade', value: pct(s.avgTradePct), tone: tone(s.avgTradePct) },
    {
      id: 'avg-win-loss',
      label: 'Avg win / loss',
      value:
        s.avgWin === null && s.avgLoss === null ? '—' : `${money(s.avgWin)} / ${money(s.avgLoss)}`,
    },
    {
      id: 'largest-loss',
      label: 'Largest loss',
      value: money(s.largestLoss),
      tone: tone(s.largestLoss),
    },
    {
      id: 'exposure',
      label: 'Exposure',
      value: `${s.exposurePct.toFixed(1)}%`,
      hint: 'Share of bars with an open position',
    },
    {
      id: 'avg-bars',
      label: 'Avg bars held',
      value: s.avgBars === null ? '—' : s.avgBars.toFixed(1),
    },
    { id: 'fees', label: 'Fees paid', value: fmtMoney(s.totalFees) },
  ];
}

export function StudioResults(p: {
  run: RunState;
  result: BtResult | null;
  selected: number | null;
  stale?: boolean;
  onSelect(n: number | null): void;
}) {
  const r = p.result;
  const rows = useMemo(() => {
    if (!r) return [] as Trade[];
    const all = [...r.trades, ...(r.openTrade ? [r.openTrade] : [])];
    return all.reverse().slice(0, 1000);
  }, [r]);
  const sel = rows.find((t) => t.n === p.selected) ?? null;

  if (p.run.status === 'idle')
    return (
      <div className="studio-empty" data-testid="studio-results-empty">
        <b>No results yet.</b> Press <kbd>Run</kbd> or <kbd>Ctrl</kbd>+<kbd>Enter</kbd> in the
        editor.
      </div>
    );
  if (!r)
    return (
      <div className="studio-empty" data-testid="studio-results-empty">
        {p.run.status === 'running' ? (
          'Running…'
        ) : (
          <span className="error-text" data-testid="studio-run-error">
            {'line' in (p.run.error ?? {})
              ? `${(p.run.error as { file: string; line: number }).file}:${(p.run.error as { line: number }).line} `
              : ''}
            {p.run.error?.message ?? 'The script failed'}
          </span>
        )}
      </div>
    );

  const hi = sel ? { from: sel.entryIndex, to: sel.exitIndex } : null;
  return (
    <div className="studio-results" data-testid="studio-results">
      {p.stale && (
        <div className="studio-stale error-text" data-testid="studio-run-error">
          The script has an error, showing the last good run. {p.run.error?.message ?? ''}
        </div>
      )}
      <div className="studio-stats" data-testid="studio-stats">
        {statTiles(r.stats).map((t) => (
          <div
            className="studio-stat"
            key={t.id}
            data-tip={t.hint}
            data-testid={`studio-stat-${t.id}`}
          >
            <span>{t.label}</span>
            <b className={`num ${t.tone ?? ''}`}>{t.value}</b>
          </div>
        ))}
      </div>
      <EquityChart
        times={r.times}
        equity={r.equity}
        bench={r.bench}
        drawdown={r.drawdown}
        highlight={hi}
        height={250}
      />
      <div className="studio-trades-head">
        <b>Trades</b>
        <span className="muted num">
          {r.trades.length} closed{r.openTrade ? ' + 1 open' : ''}
        </span>
        {sel && (
          <button
            type="button"
            className="btn small"
            onClick={() => p.onSelect(null)}
            data-testid="studio-trade-clear"
          >
            Clear selection
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="muted studio-note">
          No trades: the strategy produced no usable signals on these bars.
        </p>
      ) : (
        <div className="studio-trades-wrap">
          <table className="log studio-trades" data-testid="studio-trades">
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Dir</th>
                <th>Entry (UTC)</th>
                <th className="num">Entry</th>
                <th>Exit (UTC)</th>
                <th className="num">Exit</th>
                <th className="num">PnL</th>
                <th className="num">PnL %</th>
                <th className="num">Bars</th>
                <th>Exit by</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr
                  key={t.n}
                  data-testid={`studio-trade-${t.n}`}
                  className={t.n === p.selected ? 'sel' : ''}
                  aria-selected={t.n === p.selected}
                  onClick={() => p.onSelect(t.n === p.selected ? null : t.n)}
                >
                  <td className="num">{t.n}</td>
                  <td>
                    <span className={`side-chip ${t.dir === 'long' ? 'up' : 'down'}`}>{t.dir}</span>
                  </td>
                  <td className="num">{fmtTime(t.entryTime)}</td>
                  <td className="num">{formatValue(t.entryPrice, pricePrecision(t.entryPrice))}</td>
                  <td className="num">{fmtTime(t.exitTime)}</td>
                  <td className="num">{formatValue(t.exitPrice, pricePrecision(t.exitPrice))}</td>
                  <td className={`num ${tone(t.pnl)}`}>{money(t.pnl)}</td>
                  <td className={`num ${tone(t.pnl)}`}>{pct(t.pnlPct)}</td>
                  <td className="num">{t.bars}</td>
                  <td className="muted">{t.reason === 'open' ? 'open' : t.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
