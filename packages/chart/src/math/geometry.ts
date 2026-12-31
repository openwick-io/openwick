/** Pure 2D helpers for drawing tools (CSS px space). */
export interface Pt {
  x: number;
  y: number;
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Distance from p to the segment ab. */
export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

/** Distance from p to the ray starting at a through b. */
export function distToRay(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2);
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

/**
 * Extend the ray a→b until it leaves the rectangle [0,w]x[0,h] (or x ∈ [x0,x1] for clipping).
 * Returns the far end point.
 */
export function extendRay(
  a: Pt,
  b: Pt,
  bounds: { x0: number; y0: number; x1: number; y1: number },
): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return b;
  let tMax = Infinity;
  if (dx > 0) tMax = Math.min(tMax, (bounds.x1 - a.x) / dx);
  if (dx < 0) tMax = Math.min(tMax, (bounds.x0 - a.x) / dx);
  if (dy > 0) tMax = Math.min(tMax, (bounds.y1 - a.y) / dy);
  if (dy < 0) tMax = Math.min(tMax, (bounds.y0 - a.y) / dy);
  if (!Number.isFinite(tMax) || tMax < 1) tMax = 1;
  return { x: a.x + dx * tMax, y: a.y + dy * tMax };
}

/** Distance from p to the outline of the rectangle spanned by a and b (0 on the border). */
export function distToRectBorder(p: Pt, a: Pt, b: Pt): number {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  return Math.min(
    distToSegment(p, { x: x0, y: y0 }, { x: x1, y: y0 }),
    distToSegment(p, { x: x1, y: y0 }, { x: x1, y: y1 }),
    distToSegment(p, { x: x1, y: y1 }, { x: x0, y: y1 }),
    distToSegment(p, { x: x0, y: y1 }, { x: x0, y: y0 }),
  );
}

export function pointInRect(p: Pt, a: Pt, b: Pt): boolean {
  return (
    p.x >= Math.min(a.x, b.x) &&
    p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) &&
    p.y <= Math.max(a.y, b.y)
  );
}

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/**
 * Fibonacci retracement prices. Level 0 sits at the second anchor (`to`), level 1 at the first
 * (`from`), so a swing drawn low → high retraces downward from the high.
 */
export function fibLevels(
  fromPrice: number,
  toPrice: number,
  levels: readonly number[] = FIB_LEVELS,
): { level: number; price: number }[] {
  return levels.map((level) => ({ level, price: toPrice + (fromPrice - toPrice) * level }));
}

export interface MeasureResult {
  priceDiff: number;
  pct: number;
  bars: number;
  timeMs: number;
}

/** Price/time range between two anchors. `bars` is signed, rounded to whole intervals. */
export function measure(
  a: { time: number; price: number },
  b: { time: number; price: number },
  interval: number,
): MeasureResult {
  const priceDiff = b.price - a.price;
  return {
    priceDiff,
    pct: a.price !== 0 ? (priceDiff / a.price) * 100 : 0,
    bars: interval > 0 ? Math.round((b.time - a.time) / interval) : 0,
    timeMs: b.time - a.time,
  };
}

/** Human duration like `3d 4h`, `45m`, `2h 30m`. */
export function formatDuration(ms: number): string {
  const sign = ms < 0 ? '-' : '';
  let s = Math.round(Math.abs(ms) / 1000);
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m && d === 0) parts.push(`${m}m`);
  return sign + (parts.length ? parts.join(' ') : '0m');
}

/**
 * The part of the line a→b inside a rectangle, and how far from `a` it starts (so that dashes stay where they are).
 * `null`: all of it is outside.
 */
export function clipLine(
  a: Pt,
  b: Pt,
  r: { x: number; y: number; w: number; h: number },
): { a: Pt; b: Pt; skipped: number } | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  // For each side: how fast the line moves out over it, and how far away the side is.
  for (const [out, room] of [
    [-dx, a.x - r.x],
    [dx, r.x + r.w - a.x],
    [-dy, a.y - r.y],
    [dy, r.y + r.h - a.y],
  ] as const) {
    if (out === 0) {
      if (room < 0) return null;
    } else if (out < 0) t0 = Math.max(t0, room / out);
    else t1 = Math.min(t1, room / out);
  }
  if (!(t0 <= t1)) return null;
  const at = (t: number): Pt => ({ x: a.x + dx * t, y: a.y + dy * t });
  return {
    a: t0 === 0 ? a : at(t0),
    b: t1 === 1 ? b : at(t1),
    skipped: t0 * Math.hypot(dx, dy),
  };
}
