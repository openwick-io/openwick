import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BinanceStream } from './binance-ws';
import type { StreamStatus } from './stream';

class FakeWS {
  static instances: FakeWS[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeWS.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.(new Event('open'));
  }
  msg(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
  }
  drop() {
    this.onclose?.({} as CloseEvent);
  }
}

const kline = (c: string, x = false) => ({
  e: 'kline',
  s: 'BTCUSDT',
  k: { t: 1, o: '1', h: '2', l: '0.5', c, v: '3', x },
});

describe('BinanceStream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWS.instances = [];
  });
  afterEach(() => vi.useRealTimers());

  const make = () =>
    new BinanceStream({ WebSocketImpl: FakeWS as unknown as typeof WebSocket, url: 'wss://x/' });

  it('connects to the kline stream and delivers bars', () => {
    const bars: number[] = [];
    const st: StreamStatus[] = [];
    const stop = make().subscribeKlines('BTCUSDT', '1h', {
      onBar: (c) => bars.push(c.close),
      onStatus: (s) => st.push(s),
    });
    const ws = FakeWS.instances[0]!;
    expect(ws.url).toBe('wss://x/ws/btcusdt@kline_1h');
    ws.open();
    ws.msg(kline('1.5'));
    ws.msg({ e: 'kline', s: 'ETHUSDT', k: kline('9').k }); // other symbol ignored
    ws.msg('garbage');
    expect(bars).toEqual([1.5]);
    expect(st).toEqual(['connecting', 'live']);
    stop();
  });

  it('reconnects with backoff after close', () => {
    const st: StreamStatus[] = [];
    const stop = make().subscribeKlines('BTCUSDT', '1m', {
      onBar: () => {},
      onStatus: (s) => st.push(s),
    });
    FakeWS.instances[0]!.open();
    FakeWS.instances[0]!.drop();
    expect(st.at(-1)).toBe('reconnecting');
    vi.advanceTimersByTime(600);
    expect(FakeWS.instances).toHaveLength(2);
    FakeWS.instances[1]!.open();
    expect(st.at(-1)).toBe('live');
    stop();
  });

  it('does not reconnect after unsubscribe', () => {
    const stop = make().subscribeKlines('BTCUSDT', '1m', { onBar: () => {} });
    const ws = FakeWS.instances[0]!;
    ws.open();
    stop();
    expect(ws.closed).toBe(true);
    ws.drop();
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it('reconnects when the stream goes stale', () => {
    const stop = make().subscribeKlines('BTCUSDT', '1m', { onBar: () => {} });
    FakeWS.instances[0]!.open();
    vi.advanceTimersByTime(61_000);
    expect(FakeWS.instances[0]!.closed).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(FakeWS.instances.length).toBeGreaterThanOrEqual(2);
    stop();
  });

  it('subscribes tickers via the combined stream', () => {
    const got: string[] = [];
    const stop = make().subscribeTickers(['BTCUSDT', 'ethusdt', 'BTCUSDT'], (t) =>
      got.push(t.symbol),
    );
    const ws = FakeWS.instances[0]!;
    expect(ws.url).toBe('wss://x/stream?streams=btcusdt@miniTicker/ethusdt@miniTicker');
    ws.open();
    ws.msg({
      stream: 'ethusdt@miniTicker',
      data: { e: '24hrMiniTicker', s: 'ETHUSDT', c: '2', o: '1', h: '2', l: '1', q: '5' },
    });
    expect(got).toEqual(['ETHUSDT']);
    stop();
  });
});
