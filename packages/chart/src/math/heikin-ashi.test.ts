import { describe, expect, it } from 'vitest';
import { heikinAshi } from './heikin-ashi';

const c = (time: number, open: number, high: number, low: number, close: number) => ({
  time,
  open,
  high,
  low,
  close,
  volume: 1,
});

describe('heikinAshi', () => {
  it('computes the standard recurrence', () => {
    const ha = heikinAshi([c(0, 10, 12, 9, 11), c(1, 11, 14, 10, 13)]);
    expect(ha[0]).toMatchObject({ open: 10.5, close: 10.5, high: 12, low: 9 });
    // second: close = (11+14+10+13)/4 = 12, open = (10.5+10.5)/2 = 10.5
    expect(ha[1]).toMatchObject({ time: 1, open: 10.5, close: 12, high: 14, low: 10 });
  });
  it('keeps length and times; high/low envelope open and close', () => {
    const src = Array.from({ length: 50 }, (_, i) =>
      c(i, 100 + Math.sin(i), 102 + Math.sin(i), 98 + Math.sin(i), 100 + Math.cos(i)),
    );
    const ha = heikinAshi(src);
    expect(ha).toHaveLength(50);
    for (const b of ha) {
      expect(b.high).toBeGreaterThanOrEqual(Math.max(b.open, b.close));
      expect(b.low).toBeLessThanOrEqual(Math.min(b.open, b.close));
    }
  });
});
