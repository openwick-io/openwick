import { describe, expect, it } from 'vitest';
import { alignPoints, buildIndicatorStudy, buildMarketStudies } from './build';
import { makeStudy } from '../state/workspace';

const candles = Array.from({ length: 60 }, (_, i) => ({
  time: i * 1000,
  open: 100 + i,
  high: 102 + i,
  low: 99 + i,
  close: 101 + i,
  volume: 10,
}));

describe('alignPoints', () => {
  it('maps by exact time and leaves gaps as NaN', () => {
    const v = alignPoints(candles, [
      [1000, 5],
      [3000, null],
      [2500, 9],
      [59000, 7],
    ]);
    expect(v[1]).toBe(5);
    expect(Number.isNaN(v[3]!)).toBe(true);
    expect(v[59]).toBe(7);
    expect(v.filter((x) => !Number.isNaN(x))).toHaveLength(2);
  });
});

describe('buildIndicatorStudy', () => {
  it('builds a price overlay for SMA and a pane for RSI', () => {
    const sma = buildIndicatorStudy(makeStudy('sma', { length: 5, source: 'close' }), candles)!;
    expect(sma.pane).toBe('price');
    expect(sma.outputs[0]!.values).toHaveLength(60);
    const rsi = buildIndicatorStudy(makeStudy('rsi'), candles)!;
    expect(rsi.pane).toBe('own');
    expect(rsi.spec.range).toEqual({ min: 0, max: 100 });
    expect(rsi.spec.fill).toBeDefined();
  });
  it('applies colour overrides', () => {
    const cfg = { ...makeStudy('ema'), colors: { ema: '#123456' } };
    const s = buildIndicatorStudy(cfg, candles)!;
    expect(s.outputs.some((o) => o.color === '#123456')).toBe(true);
  });
});

describe('buildMarketStudies', () => {
  it('splits plots by pane', () => {
    const out = buildMarketStudies(
      { id: 'L1', title: 'Ribbon' },
      {
        bars: 2,
        duration_ms: 1,
        logs: [],
        signals: [],
        plots: [
          { name: 'a', pane: 'price', color: '#fff', points: [[0, 1]] },
          { name: 'b', pane: 'new', color: '#000', points: [[1000, 2]] },
        ],
        hlines: [{ name: 'OB', value: 80, pane: 'new', color: '#f00' }],
      },
      candles,
    );
    expect(out.map((s) => s.pane)).toEqual(['price', 'own']);
    expect(out[1]!.spec.hlines).toHaveLength(1);
  });
});
