import type { Candle } from '@openwick/chart';
import { describe, expect, it, vi } from 'vitest';
import type { DataProvider, KlineHandlers, StreamingProvider } from '../data';
import { CompareFeed, addCompare, alignCloses } from './compare';

const H = 3_600_000;
const bar = (hour: number, close = hour): Candle => ({
  time: hour * H,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
});

describe('alignCloses', () => {
  it('takes the newest bar that is not later, and keeps the price over quiet ones', () => {
    const chart = [0, 1, 2, 3, 4].map((h) => bar(h));
    expect([...alignCloses(chart, [bar(1, 10), bar(3, 30), bar(9, 90)])]).toEqual([
      NaN,
      10,
      10,
      30,
      30,
    ]);
    expect([...alignCloses(chart.slice(0, 2), [])]).toEqual([NaN, NaN]);
  });
});

it('gives every market its own colour', () => {
  let list = addCompare(addCompare(addCompare([], 'a'), 'b'), 'c');
  const b = list[1]!.color;
  list = addCompare(
    list.filter((c) => c.symbol !== 'b'),
    'd',
  );
  expect(list.at(-1)).toEqual({ symbol: 'd', color: b, visible: true });
});

describe('CompareFeed', () => {
  const setup = (bars: number) => {
    let all = Array.from({ length: bars }, (_, i) => bar(i));
    let feed!: KlineHandlers;
    const getKlines = vi.fn(async (r: { limit?: number; before?: number }) => ({
      candles: all.filter((c) => c.time < (r.before ?? Infinity)).slice(-(r.limit ?? 500)),
      source: 's',
      synthetic: false,
    }));
    const stop = vi.fn();
    const provider = { id: 'p', label: 'p', getKlines } as unknown as DataProvider;
    const stream = {
      subscribeKlines: (_s: string, _t: string, h: KlineHandlers) => ((feed = h), stop),
    } as unknown as StreamingProvider;
    const f = new CompareFeed('X', '1h', provider, stream, () => {});
    return { f, getKlines, stop, live: () => feed, set: (l: Candle[]) => (all = l) };
  };
  it('loads back to the first bar of the chart, and no further', async () => {
    const s = setup(5000);
    s.f.need(2500 * H);
    await vi.waitFor(() => expect(s.f.candles[0]!.time).toBeLessThanOrEqual(2500 * H));
    expect(s.getKlines).toHaveBeenCalledTimes(2);
    s.f.need(2600 * H);
    expect(s.getKlines).toHaveBeenCalledTimes(2);
    s.f.need(0);
    await vi.waitFor(() => expect(s.f.candles).toHaveLength(5000));
    s.f.stop();
    expect(s.stop).toHaveBeenCalled();
  });
  it('stops asking at the first bar of the market', async () => {
    const s = setup(50);
    s.f.need(-100 * H);
    await vi.waitFor(() => expect(s.getKlines).toHaveBeenCalledTimes(2));
    s.f.need(-200 * H);
    await Promise.resolve();
    expect(s.getKlines).toHaveBeenCalledTimes(2);
  });
  it('follows live, and reads what it missed while the connection was gone', async () => {
    const s = setup(10);
    s.f.need(0);
    await vi.waitFor(() => expect(s.live()).toBeDefined());
    s.live().onStatus?.('live');
    s.live().onBar(bar(9, 99), false);
    expect(s.f.candles.at(-1)!.close).toBe(99);
    s.set(Array.from({ length: 14 }, (_, i) => bar(i, i + 100)));
    s.live().onStatus?.('reconnecting');
    s.live().onStatus?.('live');
    await vi.waitFor(() => expect(s.f.candles).toHaveLength(14));
    expect(s.f.candles[9]!.close).toBe(109);
  });
});
