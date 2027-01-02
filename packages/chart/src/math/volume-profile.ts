import type { Candle, IndexRange } from '../types';

export interface VolumeProfile {
  /** Price of the lower edge of the first row, and the height of a row. */
  min: number;
  step: number;
  /** Volume of every row, from candles that closed higher and lower than they opened. */
  up: Float64Array;
  down: Float64Array;
  /** Largest row. */
  max: number;
  /** Row with the most volume (point of control). */
  poc: number;
  /** First and last row of the value area: the rows around the point of control that hold `share` of all volume. */
  from: number;
  to: number;
}

/**
 * Volume by price. Nobody knows at which prices inside a candle the volume was traded, so each candle spreads its volume
 * evenly from its low to its high. One pass over the candles, however many rows one of them covers.
 */
export function volumeProfile(
  candles: readonly Candle[],
  range: IndexRange,
  rows: number,
  share = 0.7,
): VolumeProfile | null {
  let min = Infinity;
  let top = -Infinity;
  for (let i = range.start; i < range.end; i++) {
    const c = candles[i] as Candle;
    if (c.low < min) min = c.low;
    if (c.high > top) top = c.high;
  }
  if (!(top >= min) || rows < 1) return null;
  const step = (top - min) / rows || Math.abs(min) * 1e-6 || 1;
  const up = new Float64Array(rows);
  const down = new Float64Array(rows);
  // Rows that are covered from edge to edge: how much the amount changes from one row to the next.
  const fullUp = new Float64Array(rows + 1);
  const fullDown = new Float64Array(rows + 1);
  const rowOf = (price: number) =>
    Math.min(rows - 1, Math.max(0, Math.floor((price - min) / step)));
  for (let i = range.start; i < range.end; i++) {
    const c = candles[i] as Candle;
    if (!(c.volume > 0)) continue;
    const [out, full] = c.close >= c.open ? [up, fullUp] : [down, fullDown];
    const a = rowOf(c.low);
    const b = rowOf(c.high);
    if (a === b) {
      out[a]! += c.volume;
      continue;
    }
    const per = c.volume / (c.high - c.low);
    out[a]! += per * (min + (a + 1) * step - c.low);
    out[b]! += per * (c.high - (min + b * step));
    full[a + 1]! += per * step;
    full[b]! -= per * step;
  }
  let fu = 0;
  let fd = 0;
  let total = 0;
  let poc = 0;
  const all = new Float64Array(rows);
  for (let r = 0; r < rows; r++) {
    fu += fullUp[r]!;
    fd += fullDown[r]!;
    up[r]! += fu;
    down[r]! += fd;
    all[r] = up[r]! + down[r]!;
    total += all[r]!;
    if (all[r]! > all[poc]!) poc = r;
  }
  if (!(total > 0)) return null;
  let from = poc;
  let to = poc;
  let sum = all[poc]!;
  while (sum < total * share && (from > 0 || to < rows - 1)) {
    const below = from > 0 ? all[from - 1]! : -1;
    const above = to < rows - 1 ? all[to + 1]! : -1;
    if (above >= below) sum += all[++to]!;
    else sum += all[--from]!;
  }
  return { min, step, up, down, max: all[poc]!, poc, from, to };
}
