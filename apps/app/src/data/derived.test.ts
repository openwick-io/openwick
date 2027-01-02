import type { Candle } from '@openwick/chart';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseOf, derivedKlines, derivedStream } from './derived';
import { baseTimeframe, hasTimeframe } from './sources';
import { loadHistory } from '../agent/history';
import type { KlineHandlers, StreamingProvider } from './stream';
import { parseTimeframe, tfLabel, tfLong, tfMs, type DataProvider } from './types';

const MIN = 60_000;
const tf = (t: string) => parseTimeframe(t)!;
const bar = (minute: number, close: number, volume = 1): Candle => ({
  time: minute * MIN,
  open: close - 1,
  high: close + 2,
  low: close - 2,
  close,
  volume,
});

describe('bar sizes of the user', () => {
  it('reads what people type', () => {
    const r = ['45', '45m', '45 min', '60m', '90m', '120m', '10H', '24h', '2D', '7d', '1M', '1w'];
    expect(r.map((t) => parseTimeframe(t))).toEqual([
      '45m',
      '45m',
      '45m',
      '1h',
      '90m',
      '2h',
      '10h',
      '1d',
      '2d',
      '1w',
      '1M',
      '1w',
    ]);
    for (const t of ['', '0m', '2M', '2w', '31d', '-5m', '1.5h', 'abc', '5s'])
      expect(parseTimeframe(t)).toBeNull();
  });
  it('knows length and names', () => {
    expect(tfMs(tf('45m'))).toBe(45 * MIN);
    expect(tfMs(tf('10h'))).toBe(600 * MIN);
    expect([tfLabel(tf('45m')), tfLabel(tf('2d')), tfLong(tf('10h'))]).toEqual([
      '45m',
      '2D',
      '10 hours',
    ]);
  });
  it('builds on the largest bar that fits', () => {
    expect(baseOf(['1m', '5m', '15m', '1h'], tf('45m'))).toBe('15m');
    expect(baseOf(['1m', '5m', '15m', '1h'], tf('7m'))).toBe('1m');
    expect(baseOf(['5m', '1h'], tf('7m'))).toBeNull();
  });
});

describe('long intervals', () => {
  it('needs several whole bars in one request', () => {
    expect(hasTimeframe('binance:BTCUSDT', tf('1441m'))).toBe(false);
    expect(hasTimeframe('binance:BTCUSDT', tf('45m'))).toBe(true);
  });
  // Every minute, without the quiet ones: as exchanges do that leave out bars without trades.
  const now = 400_000 * MIN;
  const ask = (quiet: (minute: number) => boolean): DataProvider => ({
    id: 'p',
    label: 'p',
    getKlines: async (r) => {
      const derived = baseTimeframe(r.symbol, r.timeframe);
      // Few small bars at once, so that pages of large bars are short.
      if (derived) return derivedKlines(provider, r, derived, 1500);
      const step = tfMs(r.timeframe);
      const candles: Candle[] = [];
      let t = Math.ceil(Math.min(r.before ?? now, now) / step) * step - step;
      for (; t > 0 && candles.length < Math.min(r.limit!, 1000); t -= step)
        if (!quiet(t / MIN)) candles.unshift(bar(t / MIN, 100));
      return { candles, source: 'p', synthetic: false };
    },
  });
  let provider: DataProvider;
  it('history has no holes and no half bars, also with quiet minutes at the page edges', async () => {
    for (const quiet of [() => false, (m: number) => m % 7 === 0 || m % 11 === 3]) {
      provider = ask(quiet);
      const seven = tf('7m');
      const r = await loadHistory(provider, 'binance:BTCUSDT', seven, 3000, undefined, now);
      expect(r.candles).toHaveLength(3000);
      r.candles.forEach((c, i) => {
        const from = c.time / MIN;
        const loud = Array.from({ length: 7 }, (_, k) => from + k).filter((m) => !quiet(m));
        expect(c.volume).toBe(loud.length);
        if (i) expect(c.time - r.candles[i - 1]!.time).toBe(7 * MIN);
      });
    }
  });
});

describe('history', () => {
  const all = Array.from({ length: 100 }, (_, i) => bar(i, i)).filter((c) => c.time !== 50 * MIN);
  const ask = vi.fn();
  const p: DataProvider = {
    id: 'p',
    label: 'p',
    getKlines: async (r) => {
      ask(r);
      const list = all.filter((c) => c.time < (r.before ?? Infinity));
      return { candles: list.slice(-r.limit!), source: 'p', synthetic: false };
    },
  };
  it('groups by time, also over missing bars, and never shows half a bar at the left edge', async () => {
    const r = await derivedKlines(p, { symbol: 'X', timeframe: tf('7m'), limit: 3 }, '1m', 1000);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ timeframe: '1m', limit: 28 }));
    expect(r.candles.map((c) => c.time / MIN)).toEqual([84, 91, 98]);
    expect(r.candles[1]).toMatchObject({ open: 90, close: 97, high: 99, low: 89, volume: 7 });
    const older = await derivedKlines(
      p,
      { symbol: 'X', timeframe: tf('7m'), limit: 9, before: 84 * MIN },
      '1m',
      30,
    );
    expect(older.candles.map((c) => c.time / MIN)).toEqual([56, 63, 70, 77]);
  });
});

describe('live', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const start = (load: () => Promise<Candle[]>) => {
    let feed!: KlineHandlers;
    const stream = {
      subscribeKlines: (_s: string, _t: string, h: KlineHandlers) => {
        feed = h;
        return () => {};
      },
    } as unknown as StreamingProvider;
    const bars: [number, number, number, boolean][] = [];
    const stop = derivedStream(stream, load, 'X', tf('7m'), '1m', {
      onBar: (c, closed) => bars.push([c.time / MIN, c.close, c.volume, closed]),
    });
    return { feed: () => feed, bars, stop };
  };
  it('adds the small bars of the open bar, each with its newest volume', async () => {
    const s = start(async () => [bar(6, 5, 9), bar(7, 10, 2), bar(8, 11, 3)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.bars).toEqual([[7, 11, 5, false]]);
    const f = s.feed();
    expect(f.current?.()?.time).toBe(8 * MIN);
    f.onBar(bar(8, 12, 4), false);
    f.onBar(bar(8, 13, 6), true);
    f.onBar(bar(13, 20, 1), true);
    f.onBar(bar(14, 30, 1), false);
    expect(s.bars.slice(1)).toEqual([
      [7, 12, 6, false],
      [7, 13, 8, false],
      [7, 20, 9, true],
      [14, 30, 1, false],
    ]);
    s.stop();
  });
  it('reads the bars again after a break', async () => {
    let now = [bar(7, 10, 2)];
    const s = start(async () => now);
    await vi.advanceTimersByTimeAsync(0);
    const f = s.feed();
    f.onStatus?.('live');
    f.onStatus?.('reconnecting');
    now = [bar(7, 10, 5), bar(8, 11, 5), bar(9, 12, 5)];
    f.onStatus?.('live');
    f.onBar(bar(10, 13, 1), false);
    expect(s.bars).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.bars.at(-1)).toEqual([7, 13, 16, false]);
    s.stop();
  });
});
