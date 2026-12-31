import { describe, expect, it } from 'vitest';
import {
  clipLine,
  distToRay,
  distToRectBorder,
  distToSegment,
  extendRay,
  fibLevels,
  formatDuration,
  measure,
  pointInRect,
} from './geometry';

describe('distances', () => {
  it('segment', () => {
    expect(distToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(distToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
    expect(distToSegment({ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(Math.SQRT2);
  });
  it('ray extends beyond b but not behind a', () => {
    expect(distToRay({ x: 100, y: 2 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(2);
    expect(distToRay({ x: -3, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
  });
  it('rect border and inside test', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 10, y: 10 };
    expect(distToRectBorder({ x: 5, y: 5 }, a, b)).toBe(5);
    expect(distToRectBorder({ x: 10, y: 5 }, a, b)).toBe(0);
    expect(pointInRect({ x: 5, y: 5 }, b, a)).toBe(true);
    expect(pointInRect({ x: 11, y: 5 }, a, b)).toBe(false);
  });
  it('extendRay reaches the bounds', () => {
    const end = extendRay({ x: 0, y: 50 }, { x: 10, y: 50 }, { x0: 0, y0: 0, x1: 200, y1: 100 });
    expect(end).toEqual({ x: 200, y: 50 });
    const diag = extendRay({ x: 0, y: 0 }, { x: 1, y: 1 }, { x0: 0, y0: 0, x1: 200, y1: 100 });
    expect(diag).toEqual({ x: 100, y: 100 });
  });
});

describe('fibLevels', () => {
  it('level 0 at the second anchor, 1 at the first', () => {
    const lv = fibLevels(100, 200);
    expect(lv[0]).toEqual({ level: 0, price: 200 });
    expect(lv[lv.length - 1]).toEqual({ level: 1, price: 100 });
    expect(lv.find((l) => l.level === 0.5)?.price).toBe(150);
    expect(lv.find((l) => l.level === 0.618)?.price).toBeCloseTo(138.2);
  });
});

describe('measure', () => {
  it('reports price, percent, bars and time', () => {
    const r = measure({ time: 0, price: 100 }, { time: 3_600_000 * 5, price: 110 }, 3_600_000);
    expect(r).toEqual({ priceDiff: 10, pct: 10, bars: 5, timeMs: 18_000_000 });
  });
  it('formats durations', () => {
    expect(formatDuration(45 * 60_000)).toBe('45m');
    expect(formatDuration(2.5 * 3_600_000)).toBe('2h 30m');
    expect(formatDuration(3 * 86_400_000 + 4 * 3_600_000)).toBe('3d 4h');
    expect(formatDuration(-60_000)).toBe('-1m');
  });
});

describe('clipLine', () => {
  const r = { x: 0, y: 0, w: 100, h: 50 };
  it('keeps what is inside', () => {
    expect(clipLine({ x: 10, y: 10 }, { x: 90, y: 40 }, r)).toEqual({
      a: { x: 10, y: 10 },
      b: { x: 90, y: 40 },
      skipped: 0,
    });
  });
  it('cuts a very long line to what can be seen', () => {
    const c = clipLine({ x: -1e6, y: 25 }, { x: 1e6, y: 25 }, r)!;
    expect([c.a.x, c.b.x, c.skipped]).toEqual([0, 100, 1e6]);
  });
  it('knows lines that pass by', () => {
    expect(clipLine({ x: -10, y: 60 }, { x: 110, y: 60 }, r)).toBeNull();
    expect(clipLine({ x: -100, y: 0 }, { x: 0, y: 100 }, r)).toBeNull();
  });
});
