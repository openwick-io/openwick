import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FAVOURITE_TIMEFRAMES,
  TF_LABEL,
  TF_LONG,
  TIMEFRAMES,
  TIMEFRAME_GROUPS,
  TIMEFRAME_MS,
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
    const ms = TIMEFRAMES.map((t) => TIMEFRAME_MS[t]);
    expect(ms).toEqual([...ms].sort((a, b) => a - b));
    expect(new Set(ms).size).toBe(ms.length);
  });
  it('maps to the expected milliseconds', () => {
    expect(TIMEFRAME_MS['1s']).toBe(1000);
    expect(TIMEFRAME_MS['30m']).toBe(1_800_000);
    expect(TIMEFRAME_MS['12h']).toBe(43_200_000);
    expect(TIMEFRAME_MS['1w']).toBe(604_800_000);
    expect(TIMEFRAME_MS['1M']).toBe(30 * 86_400_000);
  });
  it('has labels for all and groups covering each exactly once', () => {
    for (const t of TIMEFRAMES) {
      expect(TF_LABEL[t]).toBeTruthy();
      expect(TF_LONG[t]).toBeTruthy();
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
