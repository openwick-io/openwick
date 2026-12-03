/** Linear mapping between a data domain and a pixel range. Range may be inverted (y axes). */
export class LinearScale {
  constructor(
    readonly d0: number,
    readonly d1: number,
    readonly r0: number,
    readonly r1: number,
  ) {}

  toPx(v: number): number {
    const span = this.d1 - this.d0;
    if (span === 0) return (this.r0 + this.r1) / 2;
    return this.r0 + ((v - this.d0) / span) * (this.r1 - this.r0);
  }

  fromPx(px: number): number {
    const span = this.r1 - this.r0;
    if (span === 0) return this.d0;
    return this.d0 + ((px - this.r0) / span) * (this.d1 - this.d0);
  }
}

/** Zoom a [from,to] window by `factor` (>1 zooms in) keeping `anchor` at the same screen position. */
export function zoomRange(
  from: number,
  to: number,
  anchor: number,
  factor: number,
): [number, number] {
  const span = to - from;
  const newSpan = span / factor;
  const t = span === 0 ? 0.5 : (anchor - from) / span;
  const newFrom = anchor - t * newSpan;
  return [newFrom, newFrom + newSpan];
}

/** Shift a [from,to] window by `delta`. */
export function panRange(from: number, to: number, delta: number): [number, number] {
  return [from + delta, to + delta];
}

/**
 * Clamp a time window: span within [minSpan,maxSpan], and the window must keep overlapping the
 * data extent [dataStart,dataEnd] by at least `minOverlap` of the span so the user cannot scroll
 * away into emptiness.
 */
export function clampRange(
  from: number,
  to: number,
  opts: {
    minSpan: number;
    maxSpan: number;
    dataStart: number;
    dataEnd: number;
    minOverlap?: number;
  },
): [number, number] {
  const mid = (from + to) / 2;
  let span = Math.min(Math.max(to - from, opts.minSpan), opts.maxSpan);
  let f = mid - span / 2;
  span = Math.max(span, 1e-9);
  const keep = span * (opts.minOverlap ?? 0.2);
  // window right edge must stay beyond dataStart+keep; left edge before dataEnd-keep
  if (f + span < opts.dataStart + keep) f = opts.dataStart + keep - span;
  if (f > opts.dataEnd - keep) f = opts.dataEnd - keep;
  return [f, f + span];
}
