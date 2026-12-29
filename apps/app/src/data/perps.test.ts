import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBinancePerps } from './binance';
import {
  BitgetProvider,
  parseBitgetKlineMessage,
  parseBitgetKlines,
  parseBitgetSymbols,
  parseBitgetTicker,
} from './bitget';
import { barStart, parseBitunixBar, parseBitunixKlines, parseBitunixSymbols } from './bitunix';
import { BybitStream, parseBybitSymbols } from './bybit';
import { sourceSymbol } from './exchange-common';
import { KrakenProvider, parseKrakenPerps } from './kraken';
import { pollBars } from './poll';
import {
  completeSymbolInput,
  normalizeSymbolId,
  sourceLabel,
  symbolParts,
  timeframesFor,
} from './sources';

/** Shapes recorded from the public endpoints on 2026-12-29. */
const bitgetRows = [
  ['1798556400000', '48353.9', '48414.5', '47875.3', '48142.3', '2948.6163', '141850106.1'],
  ['1798552800000', '48240.1', '48619.2', '48136.6', '48353.9', '3272.1281', '158211064.4'],
];
const ok = (data: unknown) => ({ code: '00000', msg: 'success', data });
const json = (b: unknown) => new Response(JSON.stringify(b));
const noSleep = async () => {};

describe('perpetual futures', () => {
  it('are their own market, marked with .P', () => {
    expect(normalizeSymbolId('bitget:btcusdt.p')).toBe('bitget:BTCUSDT.P');
    expect(sourceLabel('bitget:BTCUSDT.P')).toBe('Bitget Perp');
    expect(sourceLabel('bitget:BTCUSDT')).toBe('Bitget');
    expect(symbolParts('bitget:BTCUSDT.P')).toEqual({
      base: 'BTC',
      quote: 'USDT',
      source: 'bitget',
    });
    expect(symbolParts('bybit:BTCPERP.P')).toMatchObject({ base: 'BTC', quote: 'USDC' });
    expect(timeframesFor('binance:BTCUSDT')).toContain('1s');
    expect(timeframesFor('binance:BTCUSDT.P')).not.toContain('1s');
  });

  it('never fall back to spot, or the other way round', () => {
    expect(normalizeSymbolId('coinbase:BTC-USD.P')).toBeNull();
    expect(normalizeSymbolId('bitunix:BTCUSDT')).toBe('bitunix:BTCUSDT.P');
    expect(completeSymbolInput('sol', 'bitunix')).toBe('bitunix:SOLUSDT.P');
    expect(completeSymbolInput('sol.p', 'bybit')).toBe('bybit:SOLUSDT.P');
    expect(completeSymbolInput('sol', 'bitget')).toBe('bitget:SOLUSDT');
  });

  it('reads the market lists', () => {
    const name = (l: { id: string }[]) => l.map((s) => s.id);
    expect(
      name(
        parseBinancePerps({
          symbols: [
            { symbol: 'BTCUSDT', contractType: 'PERPETUAL', status: 'TRADING', baseAsset: 'BTC' },
            { symbol: 'BTCUSDT_270326', contractType: 'CURRENT_QUARTER', status: 'TRADING' },
          ],
        }),
      ),
    ).toEqual(['binance:BTCUSDT.P']);
    expect(
      name(
        parseBybitSymbols(
          {
            retCode: 0,
            result: {
              list: [
                { symbol: 'ETHUSDT', status: 'Trading', contractType: 'LinearPerpetual' },
                { symbol: 'ETH-27MAR27', status: 'Trading', contractType: 'LinearFutures' },
              ],
            },
          },
          true,
        ),
      ),
    ).toEqual(['bybit:ETHUSDT.P']);
    const bitget = ok([
      {
        symbol: 'BTCUSDT',
        status: 'online',
        type: 'perpetual',
        baseCoin: 'BTC',
        quoteCoin: 'USDT',
      },
      { symbol: 'OLDUSDT', status: 'offline', type: 'perpetual' },
    ]);
    expect(parseBitgetSymbols(bitget, true)).toEqual([
      sourceSymbol('bitget', 'BTCUSDT', 'BTC', 'USDT', true),
    ]);
    expect(
      parseBitunixSymbols({
        code: 0,
        data: [{ symbol: '1000PEPEUSDT', base: 'PEPE', quote: 'USDT', symbolStatus: 'OPEN' }],
      })[0],
    ).toMatchObject({ id: 'bitunix:1000PEPEUSDT.P', base: '1000PEPE' });
    expect(
      name(
        parseKrakenPerps({
          instruments: [
            { symbol: 'PF_XBTUSD', base: 'BTC', quote: 'USD', tradeable: true },
            { symbol: 'PI_XBTUSD', base: 'BTC', quote: 'USD', tradeable: true },
          ],
        }),
      ),
    ).toEqual(['kraken:XBTUSD.P']);
  });
});

describe('Bitget', () => {
  it('reads candles oldest first and shows its errors', () => {
    expect(parseBitgetKlines(ok(bitgetRows)).map((c) => [c.time, c.close])).toEqual([
      [1798552800000, 48353.9],
      [1798556400000, 48142.3],
    ]);
    expect(() => parseBitgetKlines({ code: '40034', msg: 'Parameter does not exist' })).toThrow(
      /Bitget: Parameter/,
    );
  });

  it('asks for days that start at midnight UTC, and older bars from the history', async () => {
    const urls: string[] = [];
    const p = new BitgetProvider({
      perp: true,
      sleepImpl: noSleep,
      minGapMs: 0,
      fetchImpl: (async (u: string) => {
        urls.push(u);
        return json(ok(u.includes('/history-candles') ? [] : bitgetRows));
      }) as typeof fetch,
    });
    const r = await p.getKlines({ symbol: 'BTCUSDT', timeframe: '1d', limit: 500 });
    expect(r.candles).toHaveLength(2);
    expect(urls[0]).toContain('/candles?category=USDT-FUTURES&symbol=BTCUSDT&interval=1Dutc');
    expect(urls[1]).toContain('/history-candles?');
    expect(urls[1]).toContain('limit=90&endTime=1798552800000');
    // 498 days in windows of 90, the last one is empty: nothing older is asked for.
    expect(urls).toHaveLength(7);
  });

  it('reads live messages', () => {
    const arg = { instType: 'usdt-futures', topic: 'kline', symbol: 'BTCUSDT', interval: '1m' };
    const bar = { start: '1798558560000', open: '1', close: '2', high: '3', low: '1', volume: '4' };
    expect(parseBitgetKlineMessage({ action: 'update', arg, data: [bar] })).toEqual([
      {
        symbol: 'BTCUSDT',
        candle: { time: 1798558560000, open: 1, close: 2, high: 3, low: 1, volume: 4 },
      },
    ]);
    const t = parseBitgetTicker({
      arg: { ...arg, topic: 'ticker' },
      data: [
        {
          lastPrice: '48184',
          openPrice24h: '48752.5',
          highPrice24h: '49290.4',
          lowPrice24h: '47875.3',
          price24hPcnt: '-0.01166',
          turnover24h: '1913133192.79',
        },
      ],
    });
    expect(t?.changePct).toBeCloseTo(-1.166);
    expect(parseBitgetTicker({ event: 'subscribe', arg })).toBeNull();
  });
});

describe('Bitunix', () => {
  it('reads candles and works out when the live bar began', () => {
    expect(
      parseBitunixKlines({
        code: 0,
        data: [{ open: '1', high: '3', low: '1', close: '2', baseVol: '5', time: '1798552800000' }],
      })[0],
    ).toEqual({ time: 1798552800000, open: 1, high: 3, low: 1, close: 2, volume: 5 });
    const ts = Date.UTC(2026, 11, 29, 15, 36, 49);
    expect(barStart(ts, '1m')).toBe(Date.UTC(2026, 11, 29, 15, 36));
    expect(barStart(ts, '1w')).toBe(Date.UTC(2026, 11, 28)); // a Monday
    expect(barStart(ts, '3d')).toBe(Date.UTC(2026, 11, 27)); // as its own history has it
    expect(barStart(ts, '1M')).toBe(Date.UTC(2026, 11, 1));
    const msg = {
      ch: 'market_kline_60min',
      symbol: 'BTCUSDT',
      ts,
      data: { o: '48147.6', c: '48185.4', h: '48194.8', l: '48135', b: '23.1649', q: '1115603' },
    };
    expect(parseBitunixBar(msg, '1h')).toMatchObject({
      time: Date.UTC(2026, 11, 29, 15),
      close: 48185.4,
      volume: 23.1649,
    });
  });
});

describe('Kraken Futures', () => {
  it('loads from the futures host and drops bars after `before`', async () => {
    const urls: string[] = [];
    const bar = (time: number) => ({
      time,
      open: '1',
      high: '1',
      low: '1',
      close: '1',
      volume: '1',
    });
    const p = new KrakenProvider({
      perp: true,
      fetchImpl: (async (u: string) => {
        urls.push(u);
        return json({ candles: [bar(1767222000000), bar(1767225600000)], more_candles: true });
      }) as typeof fetch,
    });
    const r = await p.getKlines({
      symbol: 'XBTUSD',
      timeframe: '1h',
      limit: 50,
      before: 1767225600000,
    });
    expect(urls).toEqual([
      'https://futures.kraken.com/api/charts/v1/trade/PF_XBTUSD/1h?count=50&to=1767225599',
    ]);
    expect(r.candles.map((c) => c.time)).toEqual([1767222000000]);
  });
});

describe('live updates', () => {
  beforeEach(() => void vi.useRealTimers());

  it('completes Bybit futures tickers from the parts that changed', () => {
    let sock!: { onmessage: (e: { data: string }) => void; url: string };
    class WS {
      onmessage = () => {};
      constructor(readonly url: string) {
        sock = this as never;
      }
      send() {}
      close() {}
    }
    const seen: number[] = [];
    const s = new BybitStream({ perp: true, WebSocketImpl: WS as never });
    const stop = s.subscribeTickers(['BTCUSDT'], (t) => seen.push(t.last, t.high));
    expect(sock.url).toBe('wss://stream.bybit.com/v5/public/linear');
    const send = (type: string, data: object) =>
      sock.onmessage({
        data: JSON.stringify({
          topic: 'tickers.BTCUSDT',
          type,
          data: { symbol: 'BTCUSDT', ...data },
        }),
      });
    send('snapshot', {
      lastPrice: '10',
      prevPrice24h: '9',
      highPrice24h: '12',
      lowPrice24h: '8',
      price24hPcnt: '0.1',
      turnover24h: '5',
    });
    send('delta', { lastPrice: '11' });
    expect(seen).toEqual([10, 12, 11, 12]);
    stop();
  });

  it('keeps bars alive that an exchange does not stream', async () => {
    let price!: (p: number) => void;
    const bars: number[][] = [];
    const stop = pollBars(
      {
        load: async () => [{ time: 1, open: 5, high: 6, low: 4, close: 5, volume: 1 }],
        prices: (on) => {
          price = on;
          return () => {};
        },
      },
      { onBar: (c) => bars.push([c.high, c.low, c.close]) },
    );
    await vi.waitFor(() => expect(bars).toHaveLength(1));
    price(7);
    price(3);
    expect(bars).toEqual([
      [6, 4, 5],
      [7, 4, 7],
      [7, 3, 3],
    ]);
    stop();
  });
});
