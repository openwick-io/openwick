import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBinancePerps, parseBinanceSpot } from './binance';
import { parseBitgetSymbols } from './bitget';
import { parseBitunixSymbols } from './bitunix';
import { parseBybitSymbols } from './bybit';
import { parseKrakenPerps } from './kraken';
import { searchMarkets } from './search';

const bn = (symbol: string, contractType?: string, status = 'TRADING') => ({
  symbol,
  baseAsset: symbol.replace(/USDT$/, ''),
  quoteAsset: 'USDT',
  status,
  contractType,
});
const spot = { symbols: [bn('BTCUSDT'), bn('SPXUSDT'), bn('TUSDT'), bn('OLDUSDT', '', 'BREAK')] };
const futures = {
  symbols: [
    bn('BTCUSDT', 'PERPETUAL'),
    bn('SPXUSDT', 'PERPETUAL'),
    bn('TUSDT', 'PERPETUAL'),
    bn('SPYUSDT', 'TRADIFI_PERPETUAL'),
    bn('TQQQUSDT', 'TRADIFI_PERPETUAL'),
    bn('QQQUSDT', 'TRADIFI_PERPETUAL'),
    bn('TSLAUSDT', 'TRADIFI_PERPETUAL'),
    bn('NEWUSDT', 'TRADIFI_PERPETUAL'),
    bn('BTCUSDT_260327', 'CURRENT_QUARTER'),
  ],
};
const bg = (baseCoin: string, instrumentType: string, fullName: string) => ({
  symbol: `${baseCoin.toUpperCase()}USDT`,
  baseCoin,
  quoteCoin: 'USDT',
  status: 'online',
  type: 'perpetual',
  instrumentType,
  fullName,
});
const bitget = (perp: boolean, ...data: unknown[]) =>
  parseBitgetSymbols({ code: '00000', data }, perp);

const all = [
  ...parseBinanceSpot(spot),
  ...parseBinancePerps(futures),
  ...bitget(false, bg('rTSLA', 'stock', 'Tesla'), bg('rNDAQ', 'stock', 'Nasdaq')),
  ...bitget(true, bg('NDX100', 'index', 'Nasdaq-100 Index '), bg('SP500', 'index', 'S&P 500')),
];
const find = (q: string) => searchMarkets(all, q).map((s) => s.id);

describe('market names', () => {
  it('are given only to what the exchange calls no coin', () => {
    const name = (l: { symbol: string; title?: string }[]) => l.map((s) => [s.symbol, s.title]);
    expect(name(parseBinancePerps(futures)).filter(([, t]) => t)).toEqual([
      ['SPYUSDT.P', 'SPDR S&P 500 ETF'],
      ['TQQQUSDT.P', 'ProShares UltraPro QQQ (Nasdaq-100, 3x)'],
      ['QQQUSDT.P', 'Invesco QQQ (Nasdaq-100)'],
      ['TSLAUSDT.P', 'Tesla'],
    ]);
    // T is AT&T and a coin.
    expect(
      name(bitget(true, bg('T', 'crypto', 'Threshold'), bg('TSTOCK', 'stock', 'AT&T'))),
    ).toEqual([
      ['TUSDT.P', undefined],
      ['TSTOCKUSDT.P', 'AT&T'],
    ]);
    const by = (baseCoin: string, symbolType: string) => ({
      symbol: `${baseCoin}USDT`,
      baseCoin,
      quoteCoin: 'USDT',
      status: 'Trading',
      contractType: 'LinearPerpetual',
      symbolType,
    });
    const list = [by('NOKSTOCK', 'stock'), by('CAT', ''), by('NVDAX', 'xstocks')];
    expect(name(parseBybitSymbols({ retCode: 0, result: { list } }))).toEqual([
      ['NOKSTOCKUSDT', 'Nokia'],
      ['CATUSDT', undefined],
      ['NVDAXUSDT', 'Nvidia'],
    ]);
    const bu = (b: string) => ({ symbol: `${b}USDT`, quote: 'USDT', symbolStatus: 'OPEN' });
    expect(
      name(parseBitunixSymbols({ code: 0, data: ['TSLA', 'CRWD', 'C', 'DASH'].map(bu) })),
    ).toEqual([
      ['TSLAUSDT.P', 'Tesla'],
      ['CRWDUSDT.P', undefined],
      ['CUSDT.P', undefined],
      ['DASHUSDT.P', undefined],
    ]);
    const kr = (base: string, category: string) => ({
      symbol: `PF_${base.toUpperCase()}USD`,
      base,
      quote: 'USD',
      tradeable: true,
      category,
    });
    expect(
      name(
        parseKrakenPerps({
          instruments: [kr('QQQx', 'xStocks'), kr('US100', 'Indices'), kr('SPX', 'Meme')],
        }),
      ),
    ).toEqual([
      ['QQQXUSD.P', 'Invesco QQQ (Nasdaq-100)'],
      ['US100USD.P', 'Nasdaq-100'],
      ['SPXUSD.P', undefined],
    ]);
  });
});

describe('the symbol search', () => {
  it('finds stocks and indexes by name', () => {
    expect(find('nasdaq')).toEqual([
      'bitget:NDX100USDT.P',
      'binance:QQQUSDT.P',
      'bitget:RNDAQUSDT',
      'binance:TQQQUSDT.P',
    ]);
    expect(find('Tesla')).toEqual(['binance:TSLAUSDT.P', 'bitget:RTSLAUSDT']);
    // Not SPX, which is a coin.
    for (const q of ['S&P 500', 's&p', 'S&P500'])
      expect(find(q)).toEqual(['bitget:SP500USDT.P', 'binance:SPYUSDT.P']);
    expect(find('sp500')[0]).toBe('bitget:SP500USDT.P');
  });
  it('still puts the ticker first and invents nothing', () => {
    expect(find('btc')).toEqual(['binance:BTCUSDT', 'binance:BTCUSDT.P']);
    expect(find('qqq')[0]).toBe('binance:QQQUSDT.P');
    expect(find('nasdaqusdt')).toEqual([]);
    expect(find('OLD')).toEqual([]);
    expect(find('')).toHaveLength(all.length);
  });
});

describe('a market that does not exist', () => {
  let down: RegExp;
  const saved = new Map<string, string>();
  beforeEach(() => {
    vi.resetModules();
    saved.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => void saved.set(k, v),
      removeItem: (k: string) => void saved.delete(k),
    });
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        down.test(url)
          ? new Response('', { status: 451 })
          : new Response(JSON.stringify(url.includes('fapi') ? futures : spot)),
      ),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is known from the complete list', async () => {
    down = /never/;
    let r = await import('./registry');
    expect(await r.marketMissing('NASDAQUSDT')).toBe(true);
    expect(await r.marketMissing('BTCUSDT')).toBe(false);
    expect(await r.marketMissing('csv:mine')).toBe(false);
    const list = await r.listSourceSymbols('binance');
    expect(list[0]?.name).toBe('Bitcoin');
    vi.resetModules();
    r = await import('./registry');
    expect(await r.listSourceSymbols('binance')).toEqual(list); // from the storage, names too
  });
  it.each([/api\.binance/, /fapi/, /./])('is not claimed when %s does not answer', async (d) => {
    down = d;
    const r = await import('./registry');
    expect(await r.marketMissing('NASDAQUSDT')).toBe(false);
    expect(saved.size).toBe(0);
  });
});
