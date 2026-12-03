import { describe, expect, it } from 'vitest';
import {
  PriceScale,
  formatPercent,
  fromScaleSpace,
  priceScaleTicks,
  scaleRangeAround,
  toScaleSpace,
} from './price-scale';

describe('scale space', () => {
  it('round-trips in every mode', () => {
    for (const mode of ['linear', 'log', 'percent'] as const) {
      for (const v of [0.0001, 1, 123.45, 98000]) {
        expect(fromScaleSpace(toScaleSpace(v, mode, 100), mode, 100)).toBeCloseTo(v, 8);
      }
    }
  });
  it('percent is relative to base', () => {
    expect(toScaleSpace(110, 'percent', 100)).toBeCloseTo(10);
    expect(toScaleSpace(50, 'percent', 100)).toBeCloseTo(-50);
  });
});

describe('PriceScale', () => {
  it('maps linear prices to pixels (inverted y)', () => {
    const s = PriceScale.fromPrices('linear', 100, 200, 500, 0);
    expect(s.toPx(100)).toBe(500);
    expect(s.toPx(200)).toBe(0);
    expect(s.toPx(150)).toBe(250);
    expect(s.fromPx(250)).toBeCloseTo(150);
  });
  it('log scale puts equal ratios at equal distances', () => {
    const s = PriceScale.fromPrices('log', 10, 1000, 400, 0);
    expect(s.toPx(100)).toBeCloseTo(200);
    expect(s.toPx(10) - s.toPx(100)).toBeCloseTo(s.toPx(100) - s.toPx(1000));
    expect(s.fromPx(200)).toBeCloseTo(100);
    expect(s.minPrice).toBeCloseTo(10);
    expect(s.maxPrice).toBeCloseTo(1000);
  });
  it('percent scale passes through base at 0%', () => {
    const s = PriceScale.fromPrices('percent', 90, 110, 200, 0, 100);
    expect(s.toPx(100)).toBeCloseTo(100);
  });
});

describe('priceScaleTicks', () => {
  it('linear ticks are nice and inside the range', () => {
    const ticks = priceScaleTicks(PriceScale.fromPrices('linear', 101, 199, 500, 0));
    expect(ticks.length).toBeGreaterThan(2);
    for (const t of ticks) {
      expect(t.value).toBeGreaterThanOrEqual(101);
      expect(t.value).toBeLessThanOrEqual(199);
    }
  });
  it('percent ticks are labelled with signs', () => {
    const ticks = priceScaleTicks(PriceScale.fromPrices('percent', 80, 120, 500, 0, 100));
    const labels = ticks.map((t) => t.label);
    expect(labels).toContain('0%');
    expect(labels.some((l) => l.startsWith('+'))).toBe(true);
    expect(labels.some((l) => l.startsWith('-'))).toBe(true);
  });
  it('log ticks are spaced at least minSpacing apart', () => {
    const s = PriceScale.fromPrices('log', 1, 100000, 600, 0);
    const ticks = priceScaleTicks(s, 30);
    expect(ticks.length).toBeGreaterThan(3);
    for (let i = 1; i < ticks.length; i++) {
      expect(
        Math.abs(s.toPx(ticks[i]!.value) - s.toPx(ticks[i - 1]!.value)),
      ).toBeGreaterThanOrEqual(30);
    }
  });
  it('returns nothing for a degenerate range', () => {
    expect(priceScaleTicks(new PriceScale('linear', 5, 5, 100, 0))).toEqual([]);
  });
});

describe('helpers', () => {
  it('scaleRangeAround zooms about the anchor', () => {
    expect(scaleRangeAround(0, 100, 50, 2)).toEqual([25, 75]);
    expect(scaleRangeAround(0, 100, 0, 0.5)).toEqual([0, 200]);
  });
  it('formatPercent', () => {
    expect(formatPercent(12.5)).toBe('+12.50%');
    expect(formatPercent(-3.14159, 1)).toBe('-3.1%');
    expect(formatPercent(-0.0001)).toBe('0.00%');
  });
});
