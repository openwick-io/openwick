/** Small pure helpers for the Studio charts and for placing trades on the main chart. */
import type { Marker } from '@openwick/chart';
import type { Trade } from './backtest';

/** "Nice" axis ticks covering [min, max]: about `count` values with 1/2/5 x 10^k steps. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (max <= min) return [min];
  const raw = (max - min) / Math.max(1, count);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step)
    out.push(Number(v.toPrecision(12)));
  return out;
}

/** Index of the nearest of `n` evenly spaced samples for a pointer fraction 0..1. */
export const indexAt = (frac: number, n: number): number =>
  n <= 1 ? 0 : Math.min(n - 1, Math.max(0, Math.round(frac * (n - 1))));

export const fmtMoney = (v: number): string =>
  Math.abs(v) >= 1e6
    ? `${(v / 1e6).toFixed(2)}M`
    : Math.abs(v) >= 1e4
      ? `${(v / 1e3).toFixed(1)}k`
      : v.toFixed(Math.abs(v) >= 100 ? 0 : 2);

/** Entry and exit markers for trades (Marker API of the main chart). */
export function tradeMarkers(trades: readonly Trade[], label = 'Studio'): Marker[] {
  const out: Marker[] = [];
  for (const t of trades) {
    out.push({
      id: `studio-${t.n}-in`,
      time: t.entryTime,
      side: t.dir === 'long' ? 'buy' : 'sell',
      price: t.entryPrice,
      label,
      text: `#${t.n} ${t.dir} entry`,
    });
    out.push({
      id: `studio-${t.n}-out`,
      time: t.exitTime,
      side: 'close',
      price: t.exitPrice,
      label,
      text: `#${t.n} exit (${t.reason}) ${t.pnl >= 0 ? '+' : ''}${t.pnlPct.toFixed(2)}%`,
    });
  }
  return out;
}
