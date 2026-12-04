import { describe, expect, it } from 'vitest';
import type { Candle } from '../types';
import { detectInterval, lowerBound, nearestIndex, priceExtent, visibleRange } from './range';

const IV = 60_000;
const mk = (n: number, start = 0): Candle[] =>
  Array.from({ length: n }, (_, i) => ({
    time: start + i * IV,
    open: 100 + i,
    high: 110 + i,
    low: 90 + i,
    close: 105 + i,
    volume: 1,
  }));

describe('visibleRange', () => {
  const c = mk(10); // times 0..9*IV
  it('selects candles intersecting the window', () => {
    expect(visibleRange(c, 3 * IV, 6 * IV, IV)).toEqual({ start: 3, end: 7 });
  });
  it('includes a candle partially visible on the left', () => {
    // candle 2 covers [2IV,3IV) which overlaps [2.5IV, 5IV]
    expect(visibleRange(c, 2.5 * IV, 5 * IV, IV)).toEqual({ start: 2, end: 6 });
  });
  it('excludes a candle that ends exactly at the left edge', () => {
    expect(visibleRange(c, 3 * IV, 4 * IV, IV).start).toBe(3);
  });
  it('clamps beyond data and returns empty outside', () => {
    expect(visibleRange(c, -100 * IV, 100 * IV, IV)).toEqual({ start: 0, end: 10 });
    const r = visibleRange(c, 50 * IV, 60 * IV, IV);
    expect(r.end - r.start).toBe(0);
    const l = visibleRange(c, -20 * IV, -10 * IV, IV);
    expect(l.end - l.start).toBe(0);
  });
  it('handles empty data / inverted window', () => {
    expect(visibleRange([], 0, 10, IV)).toEqual({ start: 0, end: 0 });
    expect(visibleRange(c, 10, 5, IV)).toEqual({ start: 0, end: 0 });
  });
});

describe('priceExtent', () => {
  it('computes padded min/max over the slice only', () => {
    const c = mk(10);
    const e = priceExtent(c, { start: 0, end: 2 }, 0);
    expect(e).toEqual({ min: 90, max: 111 });
    const p = priceExtent(c, { start: 0, end: 2 }, 0.1);
    expect(p?.min).toBeCloseTo(90 - 2.1);
    expect(p?.max).toBeCloseTo(111 + 2.1);
  });
  it('widens flat data and returns null when empty', () => {
    const flat: Candle[] = [{ time: 0, open: 5, high: 5, low: 5, close: 5, volume: 0 }];
    const e = priceExtent(flat, { start: 0, end: 1 });
    expect(e && e.max > e.min).toBe(true);
    expect(priceExtent(flat, { start: 0, end: 0 })).toBeNull();
  });
});

describe('detectInterval / nearestIndex / lowerBound', () => {
  it('detects the dominant interval despite gaps', () => {
    const c = mk(20);
    c.splice(10, 3); // gap
    expect(detectInterval(c)).toBe(IV);
    expect(detectInterval(mk(1))).toBe(0);
  });
  it('finds the nearest candle', () => {
    const c = mk(5);
    expect(nearestIndex(c, 2.4 * IV)).toBe(2);
    expect(nearestIndex(c, 2.6 * IV)).toBe(3);
    expect(nearestIndex(c, -5)).toBe(0);
    expect(nearestIndex(c, 99 * IV)).toBe(4);
    expect(nearestIndex([], 1)).toBe(-1);
  });
  it('lowerBound', () => {
    const c = mk(5);
    expect(lowerBound(c, 0)).toBe(0);
    expect(lowerBound(c, 1)).toBe(1);
    expect(lowerBound(c, 100 * IV)).toBe(5);
  });
});

describe('series helpers', () => {
  it('seriesExtent skips NaN and respects bounds', async () => {
    const { seriesExtent, mergeExtent, padExtent, indexAtTime } = await import('./range');
    const v = new Float64Array([NaN, 3, 1, NaN, 7, 100]);
    expect(seriesExtent(v, 0, 5)).toEqual({ min: 1, max: 7 });
    expect(seriesExtent(v, 0, 1)).toBeNull();
    expect(mergeExtent(null, { min: 1, max: 2 })).toEqual({ min: 1, max: 2 });
    expect(mergeExtent({ min: 0, max: 1 }, { min: 1, max: 2 })).toEqual({ min: 0, max: 2 });
    expect(padExtent({ min: 0, max: 10 }, 0.1)).toEqual({ min: -1, max: 11 });
    const cs = [0, 10, 20].map((time) => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1 }));
    expect(indexAtTime(cs, 15, 10)).toBe(1);
    expect(indexAtTime(cs, 20, 10)).toBe(2);
    expect(indexAtTime(cs, 35, 10)).toBe(-1);
    expect(indexAtTime(cs, -1, 10)).toBe(-1);
  });
});
