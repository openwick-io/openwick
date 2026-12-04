import { describe, expect, it } from 'vitest';
import { decimalsForStep, niceStep, niceTicks, priceTicks } from './ticks';

describe('niceStep', () => {
  it('returns 1/2/5 x 10^n', () => {
    expect(niceStep(100, 5)).toBe(20);
    expect(niceStep(10, 5)).toBe(2);
    expect(niceStep(1, 5)).toBeCloseTo(0.2);
    expect(niceStep(1000, 4)).toBe(200); // raw 250 -> norm 2.5 -> 2
  });
  it('is safe on degenerate input', () => {
    expect(niceStep(0, 5)).toBe(1);
    expect(niceStep(-3, 5)).toBe(1);
  });
});

describe('niceTicks', () => {
  it('produces ticks inside the range on multiples of the step', () => {
    const { values, step } = niceTicks(97, 203, 5);
    expect(step).toBe(20);
    expect(values).toEqual([100, 120, 140, 160, 180, 200]);
  });
  it('avoids floating point noise', () => {
    const { values } = niceTicks(0.05, 0.65, 6);
    expect(values).toEqual([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
  });
  it('handles negative ranges', () => {
    expect(niceTicks(-50, 50, 4).values).toEqual([-40, -20, 0, 20, 40]);
  });
  it('returns nothing for empty ranges', () => {
    expect(niceTicks(5, 5).values).toEqual([]);
  });
});

describe('decimalsForStep / priceTicks', () => {
  it('derives decimals', () => {
    expect(decimalsForStep(100)).toBe(0);
    expect(decimalsForStep(0.5)).toBe(1);
    expect(decimalsForStep(0.01)).toBe(2);
    expect(decimalsForStep(0.0002)).toBe(4);
  });
  it('formats labels consistently', () => {
    const t = priceTicks(60000, 61000, 5);
    expect(t.map((x) => x.label)).toEqual([
      '60,000',
      '60,200',
      '60,400',
      '60,600',
      '60,800',
      '61,000',
    ]);
    expect(priceTicks(1.0, 1.4, 4).map((x) => x.label)[0]).toBe('1.0');
  });
});
