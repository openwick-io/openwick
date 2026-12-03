import type { Tick } from '../types';
import { decimalsForStep, formatPrice, niceStep, niceTicks } from './ticks';

export type ScaleMode = 'linear' | 'log' | 'percent';

/** Anything that maps a value to a y pixel and back. */
export interface YScale {
  toPx(v: number): number;
  fromPx(px: number): number;
}

const LOG_FLOOR = 1e-12;

/** Value → scale space. Log uses ln, percent is relative to `base` (first visible close). */
export function toScaleSpace(v: number, mode: ScaleMode, base: number): number {
  if (mode === 'log') return Math.log(Math.max(v, LOG_FLOOR));
  if (mode === 'percent') return base ? (v / base - 1) * 100 : 0;
  return v;
}

export function fromScaleSpace(t: number, mode: ScaleMode, base: number): number {
  if (mode === 'log') return Math.exp(t);
  if (mode === 'percent') return base * (1 + t / 100);
  return t;
}

/**
 * Vertical price scale supporting linear, logarithmic and percent modes. The domain `[t0,t1]` is
 * stored in scale space (ln(price) for log, % change from `base` for percent) so manual scaling
 * and panning are simple linear operations whatever the mode.
 */
export class PriceScale implements YScale {
  constructor(
    readonly mode: ScaleMode,
    /** Domain bottom/top in scale space. */
    readonly t0: number,
    readonly t1: number,
    /** Pixel y of the domain bottom (t0) and top (t1). */
    readonly pxBottom: number,
    readonly pxTop: number,
    readonly base = 1,
  ) {}

  static fromPrices(
    mode: ScaleMode,
    min: number,
    max: number,
    pxBottom: number,
    pxTop: number,
    base = 1,
  ): PriceScale {
    return new PriceScale(
      mode,
      toScaleSpace(min, mode, base),
      toScaleSpace(max, mode, base),
      pxBottom,
      pxTop,
      base,
    );
  }

  toPx(v: number): number {
    const t = toScaleSpace(v, this.mode, this.base);
    const span = this.t1 - this.t0;
    if (span === 0) return (this.pxBottom + this.pxTop) / 2;
    return this.pxBottom + ((t - this.t0) / span) * (this.pxTop - this.pxBottom);
  }

  fromPx(px: number): number {
    const span = this.pxTop - this.pxBottom;
    const t = span === 0 ? this.t0 : this.t0 + ((px - this.pxBottom) / span) * (this.t1 - this.t0);
    return fromScaleSpace(t, this.mode, this.base);
  }

  get minPrice(): number {
    return fromScaleSpace(this.t0, this.mode, this.base);
  }
  get maxPrice(): number {
    return fromScaleSpace(this.t1, this.mode, this.base);
  }
}

/** Scale a scale-space range around its centre (factor > 1 zooms in, i.e. shrinks the range). */
export function scaleRangeAround(
  t0: number,
  t1: number,
  anchor: number,
  factor: number,
): [number, number] {
  const f = factor > 0 ? factor : 1;
  return [anchor - (anchor - t0) / f, anchor + (t1 - anchor) / f];
}

/** Percent label, e.g. `+12.50%`, `-3.1%`, `0.00%`. */
export function formatPercent(v: number, decimals = 2): string {
  const s = Math.abs(v).toFixed(decimals);
  if (Number(s) === 0) return `${(0).toFixed(decimals)}%`;
  return `${v > 0 ? '+' : '-'}${s}%`;
}

/**
 * Ticks for a price scale. Linear: nice multiples. Percent: nice multiples of the % change.
 * Log: 1-2-5 style candidates per decade merged with linear nice ticks, then thinned greedily
 * so labels are at least `minSpacingPx` apart.
 */
export function priceScaleTicks(scale: PriceScale, minSpacingPx = 34): Tick[] {
  const heightPx = Math.abs(scale.pxBottom - scale.pxTop);
  const target = Math.max(2, Math.floor(heightPx / (minSpacingPx * 1.4)));
  const lo = Math.min(scale.t0, scale.t1);
  const hi = Math.max(scale.t0, scale.t1);
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return [];

  if (scale.mode === 'linear') {
    const { values, step } = niceTicks(lo, hi, target);
    const dec = decimalsForStep(step);
    return values.map((value) => ({ value, label: formatPrice(value, dec) }));
  }
  if (scale.mode === 'percent') {
    const { values, step } = niceTicks(lo, hi, target);
    const dec = Math.min(4, decimalsForStep(step));
    return values.map((pct) => ({
      value: fromScaleSpace(pct, 'percent', scale.base),
      label: formatPercent(pct, dec),
    }));
  }
  // log
  const pMin = Math.exp(lo);
  const pMax = Math.exp(hi);
  const cand = new Set<number>(niceTicks(pMin, pMax, target).values);
  const mantissas = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9];
  for (let e = Math.floor(Math.log10(pMin)); e <= Math.ceil(Math.log10(pMax)); e++) {
    for (const m of mantissas) {
      const v = Number((m * 10 ** e).toPrecision(12));
      if (v >= pMin && v <= pMax) cand.add(v);
    }
  }
  const sorted = [...cand].sort((a, b) => a - b);
  const out: number[] = [];
  let lastPx = Infinity;
  // walk from the bottom up, keeping ticks far enough apart
  for (const v of sorted) {
    const y = scale.toPx(v);
    if (out.length === 0 || Math.abs(lastPx - y) >= minSpacingPx) {
      out.push(v);
      lastPx = y;
    }
  }
  return out.map((value) => {
    const step = niceStep(value, 10);
    return { value, label: formatPrice(value, Math.max(decimalsForStep(step), 0)) };
  });
}
