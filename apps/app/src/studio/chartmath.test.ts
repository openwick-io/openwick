import { describe, expect, it } from 'vitest';
import { indexAt, niceTicks, tradeMarkers, fmtMoney } from './chartmath';
import type { Trade } from './backtest';

describe('chartmath', () => {
  it('niceTicks', () => {
    expect(niceTicks(0, 100, 4)).toEqual([0, 50, 100]);
    const t = niceTicks(9_500, 10_700, 4);
    expect(t[0]).toBeGreaterThanOrEqual(9_500);
    expect(t[t.length - 1]).toBeLessThanOrEqual(10_700);
    expect(t.length).toBeGreaterThanOrEqual(3);
    expect(niceTicks(5, 5)).toEqual([5]);
    expect(niceTicks(NaN, 5)).toEqual([]);
  });
  it('indexAt clamps', () => {
    expect(indexAt(-1, 10)).toBe(0);
    expect(indexAt(2, 10)).toBe(9);
    expect(indexAt(0.5, 11)).toBe(5);
    expect(indexAt(0.5, 1)).toBe(0);
  });
  it('fmtMoney', () => {
    expect(fmtMoney(12_500)).toBe('12.5k');
    expect(fmtMoney(5)).toBe('5.00');
  });
  it('tradeMarkers produce an entry and an exit per trade', () => {
    const t = {
      n: 3,
      dir: 'short',
      entryTime: 1,
      entryPrice: 10,
      exitTime: 2,
      exitPrice: 8,
      pnl: 2,
      pnlPct: 20,
      reason: 'stop',
    } as Trade;
    const m = tradeMarkers([t]);
    expect(m.map((x) => [x.id, x.side, x.time])).toEqual([
      ['studio-3-in', 'sell', 1],
      ['studio-3-out', 'close', 2],
    ]);
    expect(m[1]?.text).toContain('+20.00%');
  });
});
