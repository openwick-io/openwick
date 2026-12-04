import type { Candle, IndexRange, PriceRange } from '../types';

/** First index whose time is >= t (candles sorted ascending by time). */
export function lowerBound(candles: readonly Candle[], t: number): number {
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((candles[mid] as Candle).time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Indices of candles that intersect the window [from,to]. A candle covers
 * [time, time + interval). Returns half-open `[start,end)`; empty when none.
 */
export function visibleRange(
  candles: readonly Candle[],
  from: number,
  to: number,
  interval: number,
): IndexRange {
  if (candles.length === 0 || to <= from) return { start: 0, end: 0 };
  // first candle whose end (time+interval) > from  <=>  time > from - interval
  let start = lowerBound(candles, from - interval);
  if (start < candles.length && (candles[start] as Candle).time + interval <= from) start++;
  // first candle with time > to
  let end = lowerBound(candles, to);
  while (end < candles.length && (candles[end] as Candle).time <= to) end++;
  start = Math.min(start, candles.length);
  return end > start ? { start, end } : { start, end: start };
}

/** Min low / max high over [start,end), padded by `padFraction` of the span. Null if empty. */
export function priceExtent(
  candles: readonly Candle[],
  range: IndexRange,
  padFraction = 0.08,
): PriceRange | null {
  if (range.end <= range.start) return null;
  let min = Infinity;
  let max = -Infinity;
  for (let i = range.start; i < range.end; i++) {
    const c = candles[i] as Candle;
    if (c.low < min) min = c.low;
    if (c.high > max) max = c.high;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (min === max) {
    const d = Math.abs(min) * 0.01 || 1;
    return { min: min - d, max: max + d };
  }
  const pad = (max - min) * padFraction;
  return { min: min - pad, max: max + pad };
}

/** Most common positive gap between consecutive candles (robust to gaps). 0 if unknown. */
export function detectInterval(candles: readonly Candle[]): number {
  if (candles.length < 2) return 0;
  const counts = new Map<number, number>();
  const n = Math.min(candles.length - 1, 500);
  for (let i = candles.length - n; i < candles.length; i++) {
    const d = (candles[i] as Candle).time - (candles[i - 1] as Candle).time;
    if (d > 0) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = 0;
  for (const [d, c] of counts) {
    if (c > bestCount || (c === bestCount && d < best)) {
      best = d;
      bestCount = c;
    }
  }
  return best;
}

/** Nearest candle index to time t (by open time), or -1 if empty. */
export function nearestIndex(candles: readonly Candle[], t: number): number {
  if (candles.length === 0) return -1;
  const i = lowerBound(candles, t);
  if (i === 0) return 0;
  if (i >= candles.length) return candles.length - 1;
  const a = (candles[i - 1] as Candle).time;
  const b = (candles[i] as Candle).time;
  return t - a <= b - t ? i - 1 : i;
}

/** Min/max of finite values in `values[start,end)` (NaN gaps ignored). Null when none. */
export function seriesExtent(
  values: ArrayLike<number>,
  start: number,
  end: number,
): PriceRange | null {
  let min = Infinity;
  let max = -Infinity;
  const e = Math.min(end, values.length);
  for (let i = Math.max(0, start); i < e; i++) {
    const v = values[i] as number;
    if (v < min) min = v; // NaN comparisons are false, so gaps are skipped
    if (v > max) max = v;
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null;
}

/** Merge extents, ignoring nulls. */
export function mergeExtent(a: PriceRange | null, b: PriceRange | null): PriceRange | null {
  if (!a) return b;
  if (!b) return a;
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}

/** Pad an extent by a fraction of its span (or of its magnitude when flat). */
export function padExtent(r: PriceRange, top: number, bottom = top): PriceRange {
  if (r.max === r.min) {
    const d = Math.abs(r.min) * 0.01 || 1;
    return { min: r.min - d, max: r.max + d };
  }
  const span = r.max - r.min;
  return { min: r.min - span * bottom, max: r.max + span * top };
}

/** Min low / max high over [start,end) without padding. Null if empty. */
export function candleExtent(
  candles: readonly Candle[],
  range: IndexRange,
  closeOnly = false,
): PriceRange | null {
  let min = Infinity;
  let max = -Infinity;
  for (let i = range.start; i < range.end; i++) {
    const c = candles[i] as Candle;
    const lo = closeOnly ? c.close : c.low;
    const hi = closeOnly ? c.close : c.high;
    if (lo < min) min = lo;
    if (hi > max) max = hi;
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null;
}

/** Index of the candle whose [time, time+interval) contains t, or -1. */
export function indexAtTime(candles: readonly Candle[], t: number, interval: number): number {
  const i = lowerBound(candles, t + 1) - 1;
  if (i < 0) return -1;
  const c = candles[i] as Candle;
  return t < c.time + interval ? i : -1;
}
