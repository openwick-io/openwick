import { afterEach, expect, it, vi } from 'vitest';
import type { Candle } from '@openwick/chart';
import { CoinbaseStream } from './coinbase';
import { fetchJson } from './http';

afterEach(() => vi.useRealTimers());

it('a request that never answers is given up and tried again', async () => {
  let n = 0;
  const signals: AbortSignal[] = [];
  const fetchImpl = ((_u: string, i: RequestInit) => {
    signals.push(i.signal!);
    return n++ === 0 ? new Promise(() => {}) : Promise.resolve(new Response('[1]'));
  }) as unknown as typeof fetch;
  const o = { label: 'X', fetchImpl, timeoutMs: 10, minGapMs: 0, sleepImpl: async () => {} };
  expect(await fetchJson('https://a.test/', o)).toEqual([1]);
  expect(n).toBe(2);
  expect(signals[0]?.aborted).toBe(true);
});

it('Coinbase: a trade after a break goes on with the candle that was read again', () => {
  const socks: Fake[] = [];
  class Fake {
    onmessage?: (e: { data: string }) => void;
    constructor() {
      socks.push(this);
    }
    send() {}
    close() {}
  }
  const bars: Candle[] = [{ time: 0, open: 1, high: 2, low: 1, close: 2, volume: 5 }];
  const stream = new CoinbaseStream({ WebSocketImpl: Fake as unknown as typeof WebSocket });
  const off = stream.subscribeKlines(
    'BTC-USD',
    '1h',
    {
      onBar: (c) => {
        if (c.time === bars.at(-1)!.time) bars[bars.length - 1] = c;
        else bars.push(c);
      },
      current: () => bars.at(-1),
    },
    bars[0],
  );
  const trade = (hour: number, price: number) =>
    socks[0]!.onmessage!({
      data: JSON.stringify({
        type: 'ticker',
        product_id: 'BTC-USD',
        price: String(price),
        last_size: '1',
        time: new Date(hour * 3600_000).toISOString(),
      }),
    });
  trade(5.5, 50);
  expect(bars.at(-1)).toMatchObject({ open: 50, volume: 1 });
  // The hole is filled, and with it the first half of this hour.
  bars[1] = { time: 5 * 3600_000, open: 40, high: 60, low: 30, close: 50, volume: 100 };
  trade(5.6, 55);
  expect(bars.at(-1)).toMatchObject({ open: 40, high: 60, low: 30, close: 55, volume: 101 });
  off();
});
