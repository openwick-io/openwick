import { describe, expect, it, vi } from 'vitest';
import type { Candle } from '@openwick/chart';
import { loadOlder, type OlderOpts, type OlderState } from './older';

const bar = (time: number): Candle => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1 });
const bars = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => bar(from + i));
const settle = () => new Promise((r) => setTimeout(r, 5));

/** A market with bars from 0 on, of which 9000 to 10000 are on the chart. */
function setup(over: Partial<OlderOpts> = {}, market = 0) {
  let list = bars(9000, 10_000);
  let view = { from: 9850, to: 10_000 };
  let onView = () => {};
  const states: OlderState[] = [];
  const more: boolean[] = [];
  const fetch = vi.fn((limit: number, before: number, _s: AbortSignal) =>
    Promise.resolve(bars(Math.max(market, before - limit), Math.max(market, before))),
  );
  const o: OlderOpts = {
    chart: {
      getVisibleTimeRange: () => view,
      setMoreHistory: (m) => void more.push(m),
      on: ((_e: string, f: () => void) => {
        onView = f;
        return () => (onView = () => {});
      }) as unknown as OlderOpts['chart']['on'],
    },
    interval: 1,
    candles: () => list,
    size: 6000,
    fetch,
    apply: (older) => (list = older.concat(list)),
    paused: () => false,
    onState: (s) => void states.push(s),
    retryMs: 5,
    ...over,
  };
  const stop = loadOlder(o);
  const look = (from: number, to: number) => {
    view = { from, to };
    onView();
  };
  return { fetch: o.fetch as typeof fetch, look, stop, states, more, list: () => list };
}

describe('older bars', () => {
  it('are loaded before they are needed, and not without need', async () => {
    const t = setup();
    await settle();
    expect(t.fetch).not.toHaveBeenCalled();
    t.look(9300, 9900); // half a screen is left
    await settle();
    expect(t.fetch.mock.calls.map((c) => c.slice(0, 2))).toEqual([[1000, 9000]]);
    expect(t.list()[0]?.time).toBe(8000);
    expect(t.list()).toHaveLength(2000);
    // Far out it takes more at once, and goes on until there is a screen in reserve.
    t.look(4000, 10_000);
    await settle();
    expect(t.fetch.mock.calls.slice(1).map((c) => c.slice(0, 2))).toEqual([
      [6000, 8000],
      [4000, 2000],
      [2000, 0],
    ]);
    expect(new Set(t.list().map((c) => c.time)).size).toBe(10_000);
    expect(t.states.at(-1)).toEqual({ loading: false, end: 'start' });
    expect(t.more).toEqual([true, false]);
    t.look(-5000, 10_000);
    await settle();
    expect(t.fetch).toHaveBeenCalledTimes(4); // nothing older is there
  });

  it('stop at the most one chart holds', async () => {
    const t = setup({ max: 2500 });
    t.look(0, 10_000);
    await settle();
    expect(t.list()).toHaveLength(2500);
    expect(t.states.at(-1)?.end).toBe('full');
  });

  it('are not added twice, after a stop, or during replay', async () => {
    const late: ((c: Candle[]) => void)[] = [];
    let paused = false;
    const t = setup({
      fetch: () => new Promise((r) => late.push(r)),
      paused: () => paused,
    });
    t.look(9000, 9500);
    t.look(9000, 9400); // one at a time
    expect(late).toHaveLength(1);
    paused = true;
    late[0]!(bars(8000, 9000));
    await settle();
    expect(t.list()).toHaveLength(1000);
    paused = false;
    t.look(9000, 9500);
    late[1]!(bars(8500, 9100)); // overlaps
    await settle();
    expect(t.list()).toHaveLength(1500);
    t.look(8500, 9500);
    t.stop(); // another symbol
    late.at(-1)!(bars(7000, 8500));
    await settle();
    expect(t.list()).toHaveLength(1500);
  });

  it('are asked for again after an error, slower every time', async () => {
    let calls = 0;
    const t = setup({
      fetch: (n, before) => {
        calls++;
        return calls < 3
          ? Promise.reject(new Error('down'))
          : Promise.resolve(bars(before - n, before));
      },
    });
    t.look(9300, 9900);
    for (let i = 0; i < 20; i++) t.look(9300 - i, 9900); // moving about does not ask more often
    await settle();
    expect(calls).toBeLessThan(3);
    await new Promise((r) => setTimeout(r, 60));
    expect(calls).toBe(3);
    expect(t.list()).toHaveLength(2000);
    expect(t.states.at(-1)?.end).toBeNull();
  });
});
