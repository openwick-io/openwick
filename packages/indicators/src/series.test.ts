import { describe, expect, it } from 'vitest';
import {
  atr,
  bollinger,
  ema,
  macd,
  obv,
  rma,
  rsi,
  sma,
  stdev,
  stochastic,
  trueRange,
  vwap,
  wma,
} from './series';
import { source, type BarLike } from './source';

const arr = (a: Float64Array) => Array.from(a);
const close = (a: Float64Array, b: number[], digits = 9) => {
  expect(a.length).toBe(b.length);
  b.forEach((v, i) => {
    if (Number.isNaN(v)) expect(a[i]).toBeNaN();
    else expect(a[i]).toBeCloseTo(v, digits);
  });
};
const N = NaN;

describe('moving averages', () => {
  it('sma', () => {
    close(sma([1, 2, 3, 4, 5], 3), [N, N, 2, 3, 4]);
  });
  it('ema seeds with SMA', () => {
    close(ema([1, 2, 3, 4, 5], 3), [N, N, 2, 3, 4]);
    close(ema([2, 4, 6, 8], 1), [2, 4, 6, 8]);
  });
  it('ema skips leading NaN', () => {
    close(ema([N, N, 1, 2, 3, 4, 5], 3), [N, N, N, N, 2, 3, 4]);
  });
  it('wma', () => {
    close(wma([1, 2, 3, 4], 3), [N, N, 14 / 6, 20 / 6]);
  });
  it('rma (Wilder)', () => {
    close(rma([1, 2, 3, 4, 5], 2), [N, 1.5, 2.25, 3.125, 4.0625]);
  });
  it('length longer than input yields all NaN', () => {
    for (const f of [sma, ema, wma, rma, stdev]) {
      expect(arr(f([1, 2, 3], 10)).every(Number.isNaN)).toBe(true);
    }
  });
  it('warm-up length is len - 1', () => {
    const x = Array.from({ length: 50 }, (_, i) => i + 1);
    for (const f of [sma, ema, wma, rma]) {
      const out = f(x, 10);
      expect(out.length).toBe(50);
      expect(Number.isNaN(out[8])).toBe(true);
      expect(Number.isFinite(out[9])).toBe(true);
    }
  });
});

describe('stdev & bollinger', () => {
  it('population stdev', () => {
    const s = stdev([2, 4, 4, 4, 5, 5, 7, 9], 8);
    expect(s[7]).toBeCloseTo(2, 12);
    expect(s[6]).toBeNaN();
  });
  it('bands = middle ± mult * stdev', () => {
    const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
    expect(b.middle[7]).toBeCloseTo(5);
    expect(b.upper[7]).toBeCloseTo(9);
    expect(b.lower[7]).toBeCloseTo(1);
    expect(b.upper[0]).toBeNaN();
  });
});

describe('oscillators', () => {
  it('rsi with Wilder smoothing', () => {
    close(rsi([1, 2, 3, 2, 3, 4], 2), [N, N, 100, 50, 75, 87.5]);
  });
  it('rsi stays in 0..100', () => {
    const x = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 3) * 10 + i * 0.01);
    for (const v of rsi(x, 14)) if (!Number.isNaN(v)) expect(v >= 0 && v <= 100).toBe(true);
  });
  it('macd = ema(fast) - ema(slow); hist = macd - signal', () => {
    const x = Array.from({ length: 80 }, (_, i) => 50 + Math.sin(i / 5) * 5);
    const m = macd(x, 12, 26, 9);
    const f = ema(x, 12);
    const s = ema(x, 26);
    expect(m.macd[24]).toBeNaN();
    expect(m.macd[25]).toBeCloseTo((f[25] as number) - (s[25] as number));
    expect(m.signal[32]).toBeNaN();
    expect(Number.isFinite(m.signal[33])).toBe(true);
    for (let i = 33; i < 80; i++)
      expect(m.hist[i]).toBeCloseTo((m.macd[i] as number) - (m.signal[i] as number));
  });
  it('stochastic', () => {
    const s = stochastic([10, 11, 12], [8, 9, 9], [9, 10, 11], 2, 1, 2);
    close(s.k, [N, 200 / 3, 200 / 3]);
    close(s.d, [N, N, 200 / 3]);
  });
});

describe('volatility & volume', () => {
  const h = [10, 11, 12];
  const l = [8, 9, 9];
  const c = [9, 10, 11];
  it('true range and atr', () => {
    close(trueRange(h, l, c), [2, 2, 3]);
    close(atr(h, l, c, 2), [N, 2, 2.5]);
  });
  it('obv', () => {
    close(obv([1, 2, 2, 1], [5, 6, 7, 8]), [0, 6, 6, -2]);
  });
  it('vwap resets each UTC day', () => {
    const day = 86_400_000;
    const t = [0, 3_600_000, day];
    const out = vwap(t, [3, 6, 9], [3, 6, 9], [3, 6, 9], [1, 2, 5]);
    close(out, [3, (3 + 12) / 3, 9]);
  });
});

describe('source', () => {
  const bars: BarLike[] = [{ time: 0, open: 1, high: 4, low: 0, close: 3, volume: 7 }];
  it('derived sources', () => {
    expect(source(bars, 'hl2')[0]).toBe(2);
    expect(source(bars, 'hlc3')[0]).toBeCloseTo(7 / 3);
    expect(source(bars, 'ohlc4')[0]).toBe(2);
    expect(source(bars, 'volume')[0]).toBe(7);
  });
});
