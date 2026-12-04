import { describe, expect, it } from 'vitest';
import { parseBinanceKlines } from './binance';
import { generateDemoCandles } from './demo';

describe('parseBinanceKlines', () => {
  it('parses string numerics', () => {
    const rows = [
      [1700000000000, '100.5', '101', '99', '100.8', '12.5', 1700000059999, '0', 1, '0', '0', '0'],
    ];
    expect(parseBinanceKlines(rows)).toEqual([
      { time: 1700000000000, open: 100.5, high: 101, low: 99, close: 100.8, volume: 12.5 },
    ]);
  });
  it('rejects malformed payloads', () => {
    expect(() => parseBinanceKlines({ code: -1121 })).toThrow();
    expect(() => parseBinanceKlines([[1, 'x', 1, 1, 1, 1]])).toThrow();
    expect(() => parseBinanceKlines([[1, 2]])).toThrow();
  });
});

describe('generateDemoCandles', () => {
  const end = Date.UTC(2026, 0, 1);
  it('is deterministic and ordered', () => {
    const a = generateDemoCandles('BTCUSDT', '1h', 300, end);
    const b = generateDemoCandles('BTCUSDT', '1h', 300, end);
    expect(a).toEqual(b);
    expect(a).toHaveLength(300);
    for (let i = 1; i < a.length; i++) expect(a[i]!.time - a[i - 1]!.time).toBe(3_600_000);
  });
  it('produces valid OHLC', () => {
    for (const c of generateDemoCandles('ETHUSDT', '5m', 500, end)) {
      expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close));
      expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
      expect(c.low).toBeGreaterThan(0);
    }
  });
  it('differs per symbol', () => {
    expect(generateDemoCandles('AAA', '1h', 5, end)).not.toEqual(
      generateDemoCandles('BBB', '1h', 5, end),
    );
  });
});
