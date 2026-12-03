import { describe, expect, it } from 'vitest';
import { LinearScale, clampRange, panRange, zoomRange } from './scale';

describe('LinearScale', () => {
  it('maps forward and back', () => {
    const s = new LinearScale(0, 100, 0, 500);
    expect(s.toPx(50)).toBe(250);
    expect(s.fromPx(s.toPx(37))).toBeCloseTo(37);
  });
  it('supports inverted ranges (y axis)', () => {
    const y = new LinearScale(200, 100, 0, 400); // high price at the top
    expect(y.toPx(200)).toBe(0);
    expect(y.toPx(100)).toBe(400);
    expect(y.fromPx(100)).toBe(175);
  });
  it('handles zero spans without NaN', () => {
    expect(new LinearScale(5, 5, 0, 10).toPx(5)).toBe(5);
  });
});

describe('zoomRange / panRange', () => {
  it('keeps the anchor fixed while zooming', () => {
    const [f, t] = zoomRange(0, 100, 25, 2);
    expect(t - f).toBe(50);
    // anchor at 25% of the window before and after
    expect((25 - f) / (t - f)).toBeCloseTo(0.25);
  });
  it('zooms out with factor < 1', () => {
    const [f, t] = zoomRange(0, 100, 50, 0.5);
    expect([f, t]).toEqual([-50, 150]);
  });
  it('pans', () => {
    expect(panRange(10, 20, 5)).toEqual([15, 25]);
  });
});

describe('clampRange', () => {
  const o = { minSpan: 10, maxSpan: 1000, dataStart: 0, dataEnd: 500 };
  it('enforces span limits', () => {
    const [a, b] = clampRange(100, 101, o);
    expect(b - a).toBe(10);
    const [c, d] = clampRange(-5000, 5000, o);
    expect(d - c).toBe(1000);
  });
  it('keeps some data in view', () => {
    const [a] = clampRange(10_000, 10_100, o);
    expect(a).toBeLessThan(500);
    const [, b] = clampRange(-10_000, -9_900, o);
    expect(b).toBeGreaterThan(0);
  });
  it('leaves valid windows untouched', () => {
    expect(clampRange(100, 300, o)).toEqual([100, 300]);
  });
});
