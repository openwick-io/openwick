import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bybitError,
  bybitInstruments,
  bybitKlineMsg,
  bybitKlines,
  bybitSubscribeAck,
  bybitTickerMsg,
  coinbaseCandles,
  coinbaseProducts,
  coinbaseTicker,
  krakenError,
  krakenOhlc,
  krakenOhlcMsg,
  krakenPairs,
  krakenTickerMsg,
} from './__fixtures__/exchanges';
import {
  BybitProvider,
  BybitStream,
  parseBybitKlineMessage,
  parseBybitKlines,
  parseBybitSymbols,
  parseBybitTicker,
} from './bybit';
import {
  CoinbaseProvider,
  CoinbaseStream,
  parseCoinbaseCandles,
  parseCoinbaseProducts,
  parseCoinbaseTick,
} from './coinbase';
import { CandleBuilder } from './exchange-common';
import {
  KrakenProvider,
  KrakenStream,
  krakenFromWsSymbol,
  krakenWsSymbol,
  parseKrakenOhlc,
  parseKrakenOhlcMessage,
  parseKrakenPairs,
  parseKrakenTickerMessage,
} from './kraken';
import { fetchJson } from './http';
import { DataError } from './types';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const noSleep = async () => {};

class FakeWS {
  static instances: FakeWS[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  sent: unknown[] = [];
  constructor(readonly url: string) {
    FakeWS.instances.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {}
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
const WS = FakeWS as unknown as typeof WebSocket;

describe('Bybit', () => {
  it('parses klines newest-first into ascending candles', () => {
    const c = parseBybitKlines(bybitKlines);
    expect(c).toHaveLength(2);
    expect(c[0]).toEqual({
      time: 1796500800000,
      open: 43198.1,
      high: 43573,
      low: 43074.9,
      close: 43229.9,
      volume: 499.150596,
    });
    expect(c[1]!.time).toBeGreaterThan(c[0]!.time);
  });
  it('surfaces API errors and malformed rows', () => {
    expect(() => parseBybitKlines(bybitError)).toThrow(/Invalid symbol/);
    expect(() => parseBybitKlines({ retCode: 0, result: { list: [[1, 2]] } })).toThrow(DataError);
    expect(() => parseBybitKlines('x')).toThrow(DataError);
  });
  it('lists only trading symbols', () => {
    const s = parseBybitSymbols(bybitInstruments);
    expect(s.map((x) => x.id)).toEqual(['bybit:BTCUSDT', 'bybit:ETHUSDT']);
    expect(s[0]).toMatchObject({ base: 'BTC', quote: 'USDT' });
  });
  it('paginates backwards with `end` until the limit is met', async () => {
    const urls: string[] = [];
    const row = (t: number) => [String(t), '1', '2', '0.5', '1.5', '10', '0'];
    const fetchImpl = vi.fn(async (u: string | URL | Request) => {
      urls.push(String(u));
      const end = Number(/end=(\d+)/.exec(String(u))?.[1] ?? 9000);
      const page = Array.from({ length: 1000 }, (_, i) => row(end - i * 60_000)).filter(
        (r) => Number(r[0]) > 0,
      );
      return json({ retCode: 0, retMsg: 'OK', result: { list: page } });
    });
    const p = new BybitProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
      minGapMs: 0,
    });
    const r = await p.getKlines({
      symbol: 'BTCUSDT',
      timeframe: '1m',
      limit: 2500,
      before: 10_000_000_000_000,
    });
    expect(r.candles).toHaveLength(2500);
    expect(urls).toHaveLength(3);
    expect(urls[0]).toContain('interval=1&limit=1000&end=9999999999999');
    expect(urls[1]).toMatch(/limit=1000&end=\d+/);
    expect(urls[2]).toMatch(/limit=1000&end=\d+/); // asked for at the same time, so with some overlap
    for (let i = 1; i < r.candles.length; i++)
      expect(r.candles[i]!.time).toBeGreaterThan(r.candles[i - 1]!.time);
  });
  it('rejects timeframes Bybit lacks', async () => {
    const p = new BybitProvider({ fetchImpl: vi.fn() as unknown as typeof fetch });
    await expect(p.getKlines({ symbol: 'BTCUSDT', timeframe: '8h' })).rejects.toThrow(/no 8h/);
    await expect(p.getKlines({ symbol: 'BTCUSDT', timeframe: '1s' })).rejects.toThrow(/no 1s/);
  });
  it('parses stream messages and ignores acks', () => {
    expect(parseBybitKlineMessage(bybitSubscribeAck)).toEqual([]);
    const [k] = parseBybitKlineMessage(bybitKlineMsg);
    expect(k).toMatchObject({ symbol: 'BTCUSDT', closed: false });
    expect(k!.candle.time).toBe(1796504400000);
    const t = parseBybitTicker(bybitTickerMsg)!;
    expect(t.changePct).toBeCloseTo(-9.16);
    expect(t.last).toBe(43849);
    expect(parseBybitTicker({ topic: 'tickers.X', data: { symbol: 'X' } })).toBeNull();
  });

  describe('stream', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      FakeWS.instances = [];
    });
    afterEach(() => vi.useRealTimers());

    it('subscribes on open, resubscribes after a drop and keeps pinging', () => {
      const bars: number[] = [];
      const stop = new BybitStream({ WebSocketImpl: WS, url: 'wss://b/' }).subscribeKlines(
        'btcusdt',
        '1h',
        {
          onBar: (c) => bars.push(c.close),
        },
      );
      const a = FakeWS.instances[0]!;
      a.open();
      expect(a.sent[0]).toEqual({ op: 'subscribe', args: ['kline.60.BTCUSDT'] });
      a.msg(bybitKlineMsg);
      expect(bars).toEqual([43848.9]);
      vi.advanceTimersByTime(20_000);
      expect(a.sent[1]).toEqual({ op: 'ping' });
      a.drop();
      vi.advanceTimersByTime(30_000);
      expect(FakeWS.instances).toHaveLength(2);
      const b = FakeWS.instances[1]!;
      b.open();
      expect(b.sent[0]).toEqual({ op: 'subscribe', args: ['kline.60.BTCUSDT'] });
      stop();
      b.drop();
      vi.advanceTimersByTime(60_000);
      expect(FakeWS.instances).toHaveLength(2);
    });
    it('chunks ticker subscriptions by 10 topics', () => {
      const syms = Array.from({ length: 23 }, (_, i) => `AB${i}USDT`);
      new BybitStream({ WebSocketImpl: WS }).subscribeTickers(syms, () => {});
      const ws = FakeWS.instances[0]!;
      ws.open();
      expect(ws.sent.map((m) => (m as { args: string[] }).args.length)).toEqual([10, 10, 3]);
    });
    it('goes offline for unsupported timeframes without opening a socket', () => {
      const st: string[] = [];
      new BybitStream({ WebSocketImpl: WS }).subscribeKlines('BTCUSDT', '8h', {
        onBar() {},
        onStatus: (s) => st.push(s),
      });
      expect(FakeWS.instances).toHaveLength(0);
      expect(st).toEqual(['offline']);
    });
  });
});

describe('Coinbase Exchange', () => {
  it('parses [time, low, high, open, close, volume] newest-first', () => {
    const c = parseCoinbaseCandles(coinbaseCandles);
    expect(c.map((x) => x.time)).toEqual([1796497200000, 1796500800000, 1796504400000]);
    expect(c[2]).toEqual({
      time: 1796504400000,
      open: 43165.47,
      high: 43628.97,
      low: 43094.01,
      close: 43570.42,
      volume: 684.88986688,
    });
  });
  it('turns an API error object into a DataError', () => {
    expect(() => parseCoinbaseCandles({ message: 'NotFound' })).toThrow(/NotFound/);
    expect(() => parseCoinbaseCandles([[1, 2]])).toThrow(DataError);
  });
  it('lists online, tradable products only', () => {
    expect(parseCoinbaseProducts(coinbaseProducts).map((s) => s.id)).toEqual([
      'coinbase:BTC-USD',
      'coinbase:ETH-USD',
    ]);
  });
  it('walks 300-bar windows backwards and stops after two empty windows', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (u: string | URL | Request) => {
      calls.push(String(u));
      const start = Date.parse(/start=([^&]+)/.exec(String(u))![1]!);
      const rows =
        calls.length <= 2
          ? Array.from({ length: 300 }, (_, i) => [
              Math.floor(start / 1000) + i * 60,
              1,
              2,
              1.5,
              1.6,
              3,
            ]).reverse()
          : [];
      return json(rows);
    });
    const p = new CoinbaseProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
      minGapMs: 0,
    });
    const r = await p.getKlines({
      symbol: 'BTC-USD',
      timeframe: '1m',
      limit: 1000,
      before: Date.UTC(2026, 0, 1),
    });
    expect(r.candles).toHaveLength(600);
    expect(calls).toHaveLength(4);
    expect(calls[0]).toContain('granularity=60');
  });
  it('rejects timeframes Coinbase lacks', async () => {
    const p = new CoinbaseProvider({ fetchImpl: vi.fn() as unknown as typeof fetch });
    await expect(p.getKlines({ symbol: 'BTC-USD', timeframe: '4h' })).rejects.toThrow(/no 4h/);
  });
  it('parses ticker messages', () => {
    const t = parseCoinbaseTick(coinbaseTicker)!;
    expect(t.product).toBe('BTC-USD');
    expect(t.ticker.changePct).toBeCloseTo(((43796.56 - 47966.71) / 47966.71) * 100);
    expect(parseCoinbaseTick({ type: 'subscriptions' })).toBeNull();
  });

  describe('CandleBuilder', () => {
    const H = 3_600_000;
    it('continues the seed bar, then rolls to a new one and reports the closed bar', () => {
      const seed = { time: 10 * H, open: 100, high: 105, low: 99, close: 102, volume: 5 };
      const b = new CandleBuilder(H, seed);
      const r1 = b.push(110, 2, 10 * H + 5000)!;
      expect(r1.bar).toEqual({
        time: 10 * H,
        open: 100,
        high: 110,
        low: 99,
        close: 110,
        volume: 7,
      });
      expect(r1.closed).toBeUndefined();
      const r2 = b.push(108, 1, 11 * H + 1)!;
      expect(r2.closed).toMatchObject({ time: 10 * H, close: 110 });
      expect(r2.bar).toEqual({
        time: 11 * H,
        open: 108,
        high: 108,
        low: 108,
        close: 108,
        volume: 1,
      });
      expect(b.push(1, 1, 10 * H + 9)).toBeNull(); // late trade for an old bar
      expect(b.push(NaN, 1, 1)).toBeNull();
    });
  });

  describe('stream', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      FakeWS.instances = [];
    });
    afterEach(() => vi.useRealTimers());
    it('builds bars from ticker messages', () => {
      const bars: { c: number; closed: boolean }[] = [];
      new CoinbaseStream({ WebSocketImpl: WS }).subscribeKlines('BTC-USD', '1h', {
        onBar: (c, closed) => bars.push({ c: c.close, closed }),
      });
      const ws = FakeWS.instances[0]!;
      ws.open();
      expect(ws.sent[0]).toEqual({
        type: 'subscribe',
        product_ids: ['BTC-USD'],
        channels: ['ticker'],
      });
      ws.msg({ type: 'subscriptions' });
      ws.msg(coinbaseTicker);
      expect(bars).toEqual([{ c: 43796.56, closed: false }]);
    });
  });
});

describe('Kraken', () => {
  it('parses OHLC (oldest first, pair key is not the altname)', () => {
    const c = parseKrakenOhlc(krakenOhlc);
    expect(c).toHaveLength(2);
    expect(c[0]).toEqual({
      time: 1793912400000,
      open: 76104.2,
      high: 76104.2,
      low: 75620.2,
      close: 75725.9,
      volume: 119.15129115,
    });
  });
  it('surfaces errors', () => {
    expect(() => parseKrakenOhlc(krakenError)).toThrow(/Unknown asset pair/);
    expect(() => parseKrakenOhlc({ error: [], result: { last: 1 } })).toThrow(DataError);
  });
  it('lists online pairs by altname', () => {
    const s = parseKrakenPairs(krakenPairs);
    expect(s.map((x) => x.id)).toEqual(['kraken:ETHUSD', 'kraken:XBTUSD', 'kraken:XDGUSD']);
    expect(s.find((x) => x.symbol === 'XBTUSD')).toMatchObject({ base: 'BTC', quote: 'USD' });
    expect(s.find((x) => x.symbol === 'XDGUSD')).toMatchObject({ base: 'DOGE' });
  });
  it('maps REST names to WebSocket v2 names and back', () => {
    expect(krakenWsSymbol('XBTUSD', 'XBT/USD')).toBe('BTC/USD');
    expect(krakenWsSymbol('XDGUSD')).toBe('DOGE/USD');
    expect(krakenWsSymbol('ETHUSDT')).toBe('ETH/USDT');
    expect(krakenFromWsSymbol('BTC/USD')).toBe('XBTUSD');
    expect(krakenFromWsSymbol('SOL/EUR')).toBe('SOLEUR');
  });
  it('requests one page and trims to the limit (history is capped at 720 bars)', async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (u: string | URL | Request) => {
      urls.push(String(u));
      return json(krakenOhlc);
    });
    const p = new KrakenProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: noSleep,
      minGapMs: 0,
    });
    const r = await p.getKlines({ symbol: 'XBTUSD', timeframe: '4h', limit: 1 });
    expect(r.candles).toHaveLength(1);
    expect(urls).toEqual(['https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=240']);
    const older = await p.getKlines({ symbol: 'XBTUSD', timeframe: '1h', before: 1793916000000 });
    expect(older.candles).toHaveLength(1);
    await expect(p.getKlines({ symbol: 'XBTUSD', timeframe: '1M' })).rejects.toThrow(/no 1M/);
  });
  it('parses ohlc and ticker channel messages', () => {
    const [k] = parseKrakenOhlcMessage(krakenOhlcMsg);
    expect(k!.symbol).toBe('BTC/USD');
    expect(k!.candle.time).toBe(Date.UTC(2026, 11, 5, 12));
    const [t] = parseKrakenTickerMessage(krakenTickerMsg);
    expect(t).toMatchObject({ symbol: 'XBTUSD', last: 43789.1, changePct: -9.1 });
    expect(parseKrakenOhlcMessage({ channel: 'heartbeat' })).toEqual([]);
  });
  describe('stream', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      FakeWS.instances = [];
    });
    afterEach(() => vi.useRealTimers());
    it('subscribes with the v2 symbol and interval', () => {
      const bars: number[] = [];
      new KrakenStream({ WebSocketImpl: WS }).subscribeKlines('XBTUSD', '1h', {
        onBar: (c) => bars.push(c.close),
      });
      const ws = FakeWS.instances[0]!;
      ws.open();
      expect(ws.sent[0]).toEqual({
        method: 'subscribe',
        params: { channel: 'ohlc', symbol: ['BTC/USD'], interval: 60 },
      });
      ws.msg(krakenOhlcMsg);
      expect(bars).toEqual([41273]);
    });
  });
});

describe('fetchJson', () => {
  it('retries 429 honouring Retry-After, then succeeds', async () => {
    const waits: number[] = [];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({}, 429, { 'retry-after': '2' }))
      .mockResolvedValueOnce(json({ ok: 1 }));
    const r = await fetchJson('https://rl.test/x', {
      label: 'X',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: async (ms) => void waits.push(ms),
      minGapMs: 0,
    });
    expect(r).toEqual({ ok: 1 });
    expect(waits).toContain(2000);
  });
  it('gives up after the retries with a readable error', async () => {
    const fetchImpl = vi.fn(async () => json({}, 503));
    await expect(
      fetchJson('https://down.test/x', {
        label: 'Down',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleepImpl: noSleep,
        minGapMs: 0,
        retries: 1,
      }),
    ).rejects.toThrow('Down returned HTTP 503');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it('reports network/CORS failures by name', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      fetchJson('https://cors.test/x', {
        label: 'Kraken',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleepImpl: noSleep,
        minGapMs: 0,
        retries: 0,
      }),
    ).rejects.toThrow(/Could not reach Kraken/);
  });
  it('spaces requests to the same host', async () => {
    const waits: number[] = [];
    const fetchImpl = vi.fn(async () => json({}));
    const o = {
      label: 'S',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleepImpl: async (ms: number) => void waits.push(ms),
      minGapMs: 500,
    };
    await fetchJson('https://space.test/a', o);
    await fetchJson('https://space.test/b', o);
    expect(waits.some((w) => w > 0 && w <= 500)).toBe(true);
  });
});
