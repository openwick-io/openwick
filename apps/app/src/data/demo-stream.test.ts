import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoStream } from './demo-stream';

describe('DemoStream', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('continues the seed candle and rolls bars', () => {
    const seed = { time: 3_600_000, open: 100, high: 101, low: 99, close: 100, volume: 1 };
    const events: { time: number; closed: boolean; high: number; low: number; close: number }[] =
      [];
    const stop = new DemoStream().subscribeKlines(
      'BTCUSDT',
      '1h',
      { onBar: (c, closed) => events.push({ ...c, closed }) },
      seed,
    );
    vi.advanceTimersByTime(350 * 45);
    stop();
    const n = events.length;
    vi.advanceTimersByTime(5000);
    expect(events.length).toBe(n);
    expect(events[0]!.time).toBe(3_600_000);
    const closed = events.filter((e) => e.closed);
    expect(closed).toHaveLength(1);
    expect(events.at(-1)!.time).toBe(7_200_000);
    for (const e of events) {
      expect(e.high).toBeGreaterThanOrEqual(e.close);
      expect(e.low).toBeLessThanOrEqual(e.close);
    }
  });

  it('emits tickers for every symbol', () => {
    const seen = new Set<string>();
    const stop = new DemoStream().subscribeTickers(['AUSDT', 'BUSDT'], (t) => seen.add(t.symbol));
    vi.advanceTimersByTime(1000);
    stop();
    expect([...seen].sort()).toEqual(['AUSDT', 'BUSDT']);
  });
});
