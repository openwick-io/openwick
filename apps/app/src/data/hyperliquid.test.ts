import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HyperliquidProvider,
  HyperliquidStream,
  coinOfSymbol,
  fetchHyperliquidSymbols,
  hyperliquidTick,
  parseHyperliquidKlines,
  parseHyperliquidSymbols,
  symbolOfCoin,
} from './hyperliquid';
import { logoOf } from './logos';
import { searchMarkets } from './search';
import { displaySymbol, normalizeSymbolId, symbolParts, timeframesFor } from './sources';
import type { StreamStatus } from './stream';

const market = (name: string, szDecimals: number, markPx: string, more = {}) => ({
  m: { name, szDecimals, ...more },
  c: { markPx, prevDayPx: '100', dayNtlVlm: '5' },
});
const answer = (...l: ReturnType<typeof market>[]) => [
  { universe: l.map((x) => x.m) },
  l.map((x) => x.c),
];
const main = answer(
  market('BTC', 5, '47154.0'),
  market('MATIC', 1, '0.3', { isDelisted: true }),
  market('kPEPE', 0, '0.003435'),
  market('STX', 1, '0.5'),
  market('NVDAX', 1, '5'),
);
const xyz = answer(
  market('xyz:SP500', 3, '7184.3'),
  market('xyz:XYZ100', 4, '26941.0'),
  market('xyz:STX', 3, '300.5'),
  market('xyz:JPY', 2, '162.98'),
  market('xyz:GOLD', 4, '3557.7'),
  market('xyz:TSLA', 3, '400'),
  market('xyz:BRANDNEW', 3, '4'),
);
const bar = (t: number, c = '1.5') => ({
  t,
  T: t + 1,
  s: 'BTC',
  i: '1h',
  o: '1',
  h: '2',
  l: '0.5',
  c,
  v: '3',
  n: 1,
});

const answers = (reply: (body: Record<string, unknown>) => unknown) =>
  vi.fn(async (_url: unknown, init?: RequestInit) => {
    const r = reply(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(JSON.stringify(r ?? null), { status: r === undefined ? 500 : 200 });
  });
const opts = (f: ReturnType<typeof answers>) => ({
  fetchImpl: f as unknown as typeof fetch,
  sleepImpl: async () => {},
  minGapMs: 0,
});

describe('Hyperliquid markets', () => {
  it('have a name here that leads back to theirs', () => {
    for (const [coin, symbol] of [
      ['BTC', 'BTCUSDC'],
      ['kPEPE', '1000PEPEUSDC'],
      ['STX', 'STXUSDC'],
      ['xyz:STX', 'XYZ_STXUSDC'],
      ['xyz:XYZ100', 'XYZ_XYZ100USDC'],
    ] as const) {
      expect(symbolOfCoin(coin)).toBe(symbol);
      expect(coinOfSymbol(symbol)).toBe(coin);
      const id = `hyperliquid:${symbol}.P`;
      expect(normalizeSymbolId(id)).toBe(id);
    }
    expect(symbolOfCoin('other:GOLD')).toBeNull();
    expect(symbolParts('hyperliquid:XYZ_STXUSDC.P')).toMatchObject({ base: 'STX', quote: 'USDC' });
    expect(displaySymbol('hyperliquid:XYZ_STXUSDC.P')).toBe('STXUSDC.P');
  });
  it('are listed with what they are and their price step', () => {
    const show = (raw: unknown) =>
      parseHyperliquidSymbols(raw).map((s) => [s.symbol, s.title, s.tick]);
    expect(show(main)).toEqual([
      ['BTCUSDC.P', undefined, '1'],
      ['1000PEPEUSDC.P', undefined, '0.000001'],
      ['STXUSDC.P', undefined, '0.00001'],
      ['NVDAXUSDC.P', undefined, '0.0001'],
    ]);
    expect(show(xyz)).toEqual([
      ['XYZ_SP500USDC.P', 'S&P 500', '0.1'],
      ['XYZ_XYZ100USDC.P', 'Nasdaq-100', '1'],
      ['XYZ_STXUSDC.P', 'Seagate', '0.01'],
      ['XYZ_JPYUSDC.P', 'US dollar / Japanese yen', '0.01'],
      ['XYZ_GOLDUSDC.P', 'Gold', '0.1'],
      ['XYZ_TSLAUSDC.P', 'Tesla', '0.01'],
      ['XYZ_BRANDNEWUSDC.P', 'BRANDNEW', '0.001'],
    ]);
    expect(hyperliquidTick(250_000, 5)).toBe('1');
    expect(hyperliquidTick(NaN, 5)).toBeUndefined();
    expect(() => parseHyperliquidSymbols(null)).toThrow('Unexpected response');
  });
  it('have the logo of what they are, never of a coin with the same ticker', () => {
    const logo = (s: string) => {
      const l = logoOf(`hyperliquid:${s}USDC.P`);
      return l && ('files' in l ? l.files.join(' ') : l.text);
    };
    expect(logo('BTC')).toBe('btc.svg');
    expect(logo('1000PEPE')).toBe('pepe.webp');
    expect(logo('XYZ_STX')).toBeNull();
    expect(logo('XYZ_PERP')).toBeNull();
    expect(logo('XYZ_GOLD')).toBe('m-gold.svg');
    expect(logo('XYZ_XYZ100')).toBe('100');
    expect(logo('XYZ_SP500')).toBe('500');
    expect(logo('XYZ_JPY')).toBe('flag-us.svg flag-jp.svg');
    expect(logo('XYZ_EUR')).toBe('flag-eu.svg flag-us.svg');
  });
  it('are what nasdaq and s&p 500 open, and stocks are found by name', () => {
    const list = [...parseHyperliquidSymbols(main), ...parseHyperliquidSymbols(xyz)];
    const top = (q: string) => searchMarkets(list, q)[0];
    for (const q of ['nasdaq', 'nas100']) expect(top(q)?.id).toBe('hyperliquid:XYZ_XYZ100USDC.P');
    for (const q of ['s&p 500', 'spx']) expect(top(q)?.id).toBe('hyperliquid:XYZ_SP500USDC.P');
    expect(top('tesla')).toMatchObject({
      id: 'hyperliquid:XYZ_TSLAUSDC.P',
      nick: { ticker: 'TSLA' },
    });
    expect(top('usdjpy')?.id).toBe('hyperliquid:XYZ_JPYUSDC.P');
    expect(top('bitcoin')?.id).toBe('hyperliquid:BTCUSDC.P');
  });
});

describe('Hyperliquid bars', () => {
  it('are asked for in one request, older ones up to the first bar', async () => {
    const f = answers(() => [bar(3_600_000), bar(0), bar(7_200_000)]);
    const p = new HyperliquidProvider(opts(f));
    const r = await p.getKlines({
      symbol: 'XYZ_SP500USDC',
      timeframe: '1h',
      limit: 9000,
      before: 7_200_000,
    });
    expect(r.candles.map((c) => c.time)).toEqual([0, 3_600_000]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({
      type: 'candleSnapshot',
      req: { coin: 'xyz:SP500', interval: '1h', startTime: 0, endTime: 7_199_999 },
    });
  });
  it('do not exist for every size, and a wrong market is an error soon', async () => {
    const f = answers(() => undefined);
    const p = new HyperliquidProvider(opts(f));
    await expect(p.getKlines({ symbol: 'BTCUSDC', timeframe: '1M' })).rejects.toThrow('no 1M');
    expect(timeframesFor('hyperliquid:BTCUSDC.P')).not.toContain('1M');
    await expect(p.getKlines({ symbol: 'NOPEUSDC', timeframe: '1h' })).rejects.toThrow('HTTP 500');
    expect(f).toHaveBeenCalledTimes(2);
    expect(() => parseHyperliquidKlines([{ t: 1 }])).toThrow('Non-numeric');
  });
});

class FakeWS {
  static all: FakeWS[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;
  constructor(readonly url: string) {
    FakeWS.all.push(this);
  }
  send(m: string) {
    const { method, subscription: s } = JSON.parse(m) as {
      method: string;
      subscription?: { type: string; coin: string; interval?: string };
    };
    this.sent.push([method, s?.type, s?.coin, s?.interval].filter(Boolean).join(' '));
  }
  close() {
    this.closed = true;
  }
  msg(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }
}

describe('the live feed of Hyperliquid', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWS.all = [];
  });
  afterEach(() => vi.useRealTimers());
  const make = (f = answers((b) => (b.dex === 'xyz' ? xyz : main))) =>
    new HyperliquidStream({ ...opts(f), WebSocketImpl: FakeWS as unknown as typeof WebSocket });

  it('is one connection for all charts and the watchlist', async () => {
    await fetchHyperliquidSymbols('', opts(answers(() => main)));
    const s = make();
    const got: string[] = [];
    const a = s.subscribeKlines('BTCUSDC', '1h', { onBar: (c) => got.push(`a${c.close}`) });
    const ws = FakeWS.all[0]!;
    ws.onopen?.();
    const status: StreamStatus[] = [];
    const b = s.subscribeKlines('BTCUSDC', '1h', {
      onBar: (c) => got.push(`b${c.close}`),
      onStatus: (x) => status.push(x),
    });
    const t = s.subscribeTickers(['XYZ_STXUSDC', 'STXUSDC'], (x) =>
      got.push(`${x.symbol} ${x.last} ${x.changePct}%`),
    );
    expect(status).toEqual(['live']);
    expect(FakeWS.all).toHaveLength(1);
    expect(ws.sent).toEqual([
      'subscribe candle BTC 1h',
      'subscribe activeAssetCtx xyz:STX',
      'subscribe activeAssetCtx STX',
    ]);
    ws.msg('candle', bar(0));
    ws.msg('candle', { ...bar(0), i: '1m' });
    ws.msg('activeAssetCtx', {
      coin: 'xyz:STX',
      ctx: { markPx: '110', prevDayPx: '100', dayNtlVlm: '1' },
    });
    expect(got).toEqual(['a1.5', 'b1.5', 'XYZ_STXUSDC 110 10%']);

    a();
    expect(ws.sent).toHaveLength(3);
    b();
    b();
    expect(ws.sent.slice(3)).toEqual(['unsubscribe candle BTC 1h']);

    // Everything is asked for again after a break.
    ws.onclose?.();
    vi.advanceTimersByTime(1000);
    FakeWS.all[1]!.onopen?.();
    expect(FakeWS.all[1]!.sent).toEqual([
      'subscribe activeAssetCtx xyz:STX',
      'subscribe activeAssetCtx STX',
    ]);
    t();
    expect(FakeWS.all[1]!.closed).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(FakeWS.all[1]!.closed).toBe(true);
  });

  it('fills the time without trades with flat bars, like the history, but not a break', async () => {
    await fetchHyperliquidSymbols('', opts(answers(() => main)));
    const chart: { time: number; close: number; volume: number }[] = [];
    make().subscribeKlines('BTCUSDC', '1h', {
      onBar: ({ time, close, volume }) => {
        if (chart.at(-1)?.time === time) chart.pop();
        chart.push({ time: time / 3_600_000, close, volume });
      },
      current: () => {
        const c = chart.at(-1);
        return c && { ...c, time: c.time * 3_600_000, open: c.close, high: c.close, low: c.close };
      },
    });
    const ws = FakeWS.all[0]!;
    ws.onopen?.();
    ws.msg('candle', bar(0));
    ws.msg('candle', bar(3 * 3_600_000, '1.7'));
    expect(chart).toEqual([
      { time: 0, close: 1.5, volume: 3 },
      { time: 1, close: 1.5, volume: 0 },
      { time: 2, close: 1.5, volume: 0 },
      { time: 3, close: 1.7, volume: 3 },
    ]);
    ws.onclose?.();
    vi.advanceTimersByTime(1000);
    FakeWS.all[1]!.onopen?.();
    FakeWS.all[1]!.msg('candle', bar(6 * 3_600_000));
    expect(chart.map((c) => c.time)).toEqual([0, 1, 2, 3, 6]);
  });

  it('is never asked for a market that does not exist', async () => {
    const s = make();
    const status: StreamStatus[] = [];
    s.subscribeKlines('GONEUSDC', '1h', { onBar: () => {}, onStatus: (x) => status.push(x) });
    await vi.advanceTimersByTimeAsync(100);
    expect(status).toEqual(['connecting', 'offline']);
    expect(FakeWS.all).toHaveLength(0);
    // One it has not heard of yet, but that is there.
    s.subscribeKlines('XYZ_TSLAUSDC', '1h', { onBar: () => {} });
    await vi.advanceTimersByTimeAsync(100);
    expect(FakeWS.all).toHaveLength(1);
  });
  it('asks again when the list did not come, and not after the chart is closed', async () => {
    let ok = false;
    const f = answers(() => (ok ? answer(market('NEWONE', 1, '1')) : undefined));
    const s = make(f);
    const stop = s.subscribeKlines('NEWONEUSDC', '1h', { onBar: () => {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWS.all).toHaveLength(0);
    ok = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeWS.all).toHaveLength(1);
    stop();
  });
});
