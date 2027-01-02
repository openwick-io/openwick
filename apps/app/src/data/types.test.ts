import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FAVOURITE_TIMEFRAMES,
  tfLabel,
  tfLong,
  TIMEFRAMES,
  TIMEFRAME_GROUPS,
  tfMs,
  isTimeframe,
  sanitizeFavourites,
} from './types';

describe('timeframes', () => {
  it('lists every Binance interval in ascending order', () => {
    expect([...TIMEFRAMES]).toEqual([
      '1s',
      '1m',
      '3m',
      '5m',
      '15m',
      '30m',
      '1h',
      '2h',
      '4h',
      '6h',
      '8h',
      '12h',
      '1d',
      '3d',
      '1w',
      '1M',
    ]);
    const ms = TIMEFRAMES.map((t) => tfMs(t));
    expect(ms).toEqual([...ms].sort((a, b) => a - b));
    expect(new Set(ms).size).toBe(ms.length);
  });
  it('maps to the expected milliseconds', () => {
    expect(tfMs('1s')).toBe(1000);
    expect(tfMs('30m')).toBe(1_800_000);
    expect(tfMs('12h')).toBe(43_200_000);
    expect(tfMs('1w')).toBe(604_800_000);
    expect(tfMs('1M')).toBe(30 * 86_400_000);
  });
  it('has labels for all and groups covering each exactly once', () => {
    for (const t of TIMEFRAMES) {
      expect(tfLabel(t)).toBeTruthy();
      expect(tfLong(t)).toBeTruthy();
    }
    expect(TIMEFRAME_GROUPS.flatMap((g) => [...g.items])).toEqual([...TIMEFRAMES]);
  });
  it('validates', () => {
    expect(isTimeframe('1M')).toBe(true);
    expect(isTimeframe('1D')).toBe(false);
    expect(isTimeframe(5)).toBe(false);
    expect(DEFAULT_FAVOURITE_TIMEFRAMES.every(isTimeframe)).toBe(true);
    expect(sanitizeFavourites('x')).toEqual([...DEFAULT_FAVOURITE_TIMEFRAMES]);
  });
});
