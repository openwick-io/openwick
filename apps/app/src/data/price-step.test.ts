import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paperInstrument, onTick } from '../trade/instrument';
import type { Account, Instrument } from '../trade/types';
import { parseBinancePerps } from './binance';
import { parseBitgetSymbols } from './bitget';
import { parseBitunixSymbols } from './bitunix';
import { parseBybitSymbols } from './bybit';
import { parseCoinbaseProducts } from './coinbase';
import { stepOf, stepText } from './exchange-common';
import { parseKrakenPairs, parseKrakenPerps } from './kraken';

const filters = (tickSize: string) => [
  { filterType: 'LOT_SIZE', stepSize: '0.001' },
  { filterType: 'PRICE_FILTER', tickSize },
];
const perps = (...ticks: [string, string][]) => ({
  symbols: ticks.map(([symbol, tick]) => ({
    symbol,
    contractType: 'PERPETUAL',
    status: 'TRADING',
    baseAsset: symbol.replace('USDT', ''),
    quoteAsset: 'USDT',
    pricePrecision: 2,
    filters: filters(tick),
  })),
});

describe('price steps', () => {
  it('are plain decimals', () => {
    expect(['0.10', '0.01000000', 1, '10', 1e-7, '0.5'].map(stepText)).toEqual([
      '0.1',
      '0.01',
      '1',
      '10',
      '0.0000001',
      '0.5',
    ]);
    expect(['', '0', 0, -1, null, undefined, 'x', 1e-20].map(stepText)).toEqual(
      Array(8).fill(undefined),
    );
    expect([0, '1', 5, '', null, undefined, -1, 1.5, 40].map(stepOf).slice(0, 4)).toEqual([
      '1',
      '0.1',
      '0.00001',
      undefined,
    ]);
    expect([undefined, -1, 1.5, 40].map(stepOf)).toEqual(Array(4).fill(undefined));
  });

  it('come with the market list of every exchange', () => {
    const spot = { status: 'online', baseCoin: 'BTC', quoteCoin: 'USDT', symbol: 'BTCUSDT' };
    const ok = (data: unknown[]) => ({ code: '00000', data });
    const kraken = { altname: 'XBTUSD', wsname: 'XBT/USD', status: 'online' };
    const bybit = { symbol: 'BTCUSDT', status: 'Trading', priceFilter: { tickSize: '0.10' } };
    const lists = {
      binance: parseBinancePerps(perps(['BTCUSDT', '0.10'])),
      bybit: parseBybitSymbols({ retCode: 0, result: { list: [bybit] } }),
      bitget: parseBitgetSymbols(ok([{ ...spot, pricePrecision: '2' }]), false),
      bitgetPerp: parseBitgetSymbols(
        ok([{ ...spot, type: 'perpetual', pricePrecision: '1', priceMultiplier: '0.5' }]),
        true,
      ),
      bitunix: parseBitunixSymbols({
        code: 0,
        data: [{ symbol: 'BTCUSDT', quote: 'USDT', symbolStatus: 'OPEN', quotePrecision: 1 }],
      }),
      coinbase: parseCoinbaseProducts([
        { id: 'BTC-USD', status: 'online', quote_increment: '0.01000000' },
      ]),
      kraken: parseKrakenPairs({ result: { a: { ...kraken, tick_size: '0.1' } } }),
      krakenOld: parseKrakenPairs({ result: { a: { ...kraken, pair_decimals: 1 } } }),
      krakenPerp: parseKrakenPerps({
        instruments: [{ symbol: 'PF_XBTUSD', tradeable: true, tickSize: 1 }],
      }),
    };
    expect(Object.fromEntries(Object.entries(lists).map(([k, l]) => [k, l[0]?.tick]))).toEqual({
      binance: '0.1',
      bybit: '0.1',
      bitget: '0.01',
      bitgetPerp: '0.5',
      bitunix: '0.1',
      coinbase: '0.01',
      kraken: '0.1',
      krakenOld: '0.1',
      krakenPerp: '1',
    });
  });
});

describe('priceStep', () => {
  const asked: string[] = [];
  let answer: (url: string) => unknown;
  const saved = new Map<string, string>();
  beforeEach(() => {
    vi.resetModules();
    asked.length = 0;
    saved.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => void saved.set(k, v),
      removeItem: (k: string) => void saved.delete(k),
    });
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      return Promise.resolve(new Response(JSON.stringify(answer(url)), { status: 200 }));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('takes futures from the list, also after a restart, and asks for one spot market', async () => {
    answer = (url) =>
      url.includes('fapi')
        ? perps(['BTCUSDT', '0.10'], ['1000PEPEUSDT', '0.0000001'])
        : {
            symbols: [
              {
                symbol: 'BTCUSDT',
                baseAsset: 'BTC',
                quoteAsset: 'USDT',
                status: 'TRADING',
                filters: filters('0.01000000'),
              },
            ],
          };
    let { priceStep } = await import('./registry');
    expect(await priceStep('BTCUSDT')).toBe('0.01');
    expect(asked).toEqual(['https://api.binance.com/api/v3/exchangeInfo?symbol=BTCUSDT']);
    expect(await priceStep('binance:BTCUSDT.P')).toBe('0.1');
    expect(await priceStep('binance:1000PEPEUSDT.P')).toBe('0.0000001');
    expect(await priceStep('binance:NEWUSDT.P')).toBeNull();
    expect(await priceStep('binance:BTCUSDT')).toBe('0.01');
    expect(asked).toHaveLength(3); // the lists of spot and futures
    expect(await priceStep('csv:mine')).toBeNull();
    vi.resetModules();
    ({ priceStep } = await import('./registry'));
    expect(await priceStep('binance:BTCUSDT.P')).toBe('0.1');
    expect(asked).toHaveLength(3);
  });
});

describe('a paper market', () => {
  it('moves in the steps of the exchange', () => {
    const id = 'binance:BTCUSDT.P';
    const real = paperInstrument(id, 47_653.37, null, '0.1') as Instrument;
    expect(onTick(47_653.37, real)).toBe('47653.4');
    // Not known yet: the step that fits the price.
    expect(paperInstrument(id, 47_653.37, null)?.tick).toBe('0.01');
    // What was bought before keeps its size step.
    const old = { ...real, tick: '0.01', step: '0.001' };
    const account = { positions: { [id]: { instrument: old } }, holdings: {} };
    expect(paperInstrument(id, 50_000, account as unknown as Account, '0.1')).toEqual({
      ...old,
      tick: '0.1',
    });
  });
});
