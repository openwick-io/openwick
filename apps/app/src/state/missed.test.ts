import { describe, expect, it, vi } from 'vitest';
import type { Candle } from '@openwick/chart';
import { fillMissed, mergeMissed, type MissedOpts } from './missed';

const bar = (time: number, close = time): Candle => ({
  time,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
});
const bars = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => bar(a + i));
const settle = () => new Promise((r) => setTimeout(r, 5));
const times = (l: readonly Candle[]) => l.map((c) => c.time);

function setup(over: Partial<MissedOpts> = {}) {
  let list = bars(0, 10);
  const reload = vi.fn();
  const fetch = vi.fn((n: number, _s: AbortSignal) => Promise.resolve(bars(71 - n, 71)));
  const o: MissedOpts = {
    interval: 1,
    candles: () => list,
    fetch,
    apply: (l) => (list = l),
    reload,
    paused: () => false,
    retryMs: 5,
    now: () => 70,
    ...over,
  };
  const m = fillMissed(o);
  return { m, fetch, reload, list: () => list, push: (c: Candle) => (list = [...list, c]) };
}

describe('candles missed in the background', () => {
  it('are filled in, and the live price stays', async () => {
    const t = setup();
    t.push(bar(70, 99)); // the first live bar after the hole
    t.m.since(9);
    t.m.since(9);
    await settle();
    expect(t.fetch).toHaveBeenCalledOnce();
    expect(times(t.list())).toEqual(times(bars(0, 71)));
    expect(t.list()[70]).toMatchObject({ open: 70, high: 99, low: 70, close: 99 });
  });

  it('correct the bar that was open when the app went away', () => {
    const got = [bar(9, 50), bar(10)];
    expect(mergeMissed(bars(0, 10), got, 9).slice(8)).toEqual([bar(8), bar(9, 50), bar(10)]);
    // Bars that came meanwhile and are not in the answer yet are kept.
    expect(times(mergeMissed([...bars(0, 10), bar(12)], bars(9, 12), 9)).slice(9)).toEqual([
      9, 10, 11, 12,
    ]);
  });

  it('are asked for again when the network is not back yet', async () => {
    let n = 0;
    const t = setup({
      fetch: () => (n++ < 2 ? Promise.reject(new Error('offline')) : Promise.resolve(bars(8, 71))),
    });
    t.m.since(9);
    await new Promise((r) => setTimeout(r, 50));
    expect(n).toBe(3);
    expect(t.list()).toHaveLength(71);
  });

  it('wait for the end of a replay', async () => {
    let paused = true;
    const t = setup({ paused: () => paused });
    t.m.since(9);
    await settle();
    expect(t.list()).toHaveLength(10);
    paused = false;
    t.m.resume();
    await settle();
    expect(t.list()).toHaveLength(71);
  });

  it('load the chart anew when too many are missing', async () => {
    const far = setup({ now: () => 9000 });
    far.m.since(9);
    expect(far.reload).toHaveBeenCalledOnce();
    expect(far.fetch).not.toHaveBeenCalled();
    const short = setup({ fetch: () => Promise.resolve(bars(40, 71)) }); // no further back
    short.m.since(9);
    await settle();
    expect(short.reload).toHaveBeenCalledOnce();
    expect(short.list()).toHaveLength(10);
  });

  it('are dropped for another symbol', async () => {
    const t = setup();
    t.m.since(9);
    t.m.stop();
    await settle();
    expect(t.list()).toHaveLength(10);
  });
});
