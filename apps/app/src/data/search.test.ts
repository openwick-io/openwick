import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBinancePerps, parseBinanceSpot } from './binance';
import { parseBitgetSymbols } from './bitget';
import { parseBitunixSymbols } from './bitunix';
import { parseBybitSymbols } from './bybit';
import { parseKrakenPerps } from './kraken';
import { sourceSymbol, type SourceSymbol } from './exchange-common';
import { NICKNAMES } from './nicknames';
import { searchMarkets } from './search';
import { normalizeSymbolId } from './sources';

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

describe('nicknames', () => {
  const perp = (source: string, base: string, title?: string) =>
    sourceSymbol(source, `${base}USDT`, base, 'USDT', true, undefined, title);
  const gold = [
    perp('bitget', 'XAU', 'Gold'),
    perp('bybit', 'XAU', 'Gold'),
    perp('binance', 'PAXG', 'PAX Gold'),
    perp('binance', 'XAU', 'Gold'),
  ];
  const ids = (list: SourceSymbol[], q: string) => searchMarkets(list, q).map((s) => s.id);
  const top = (list: SourceSymbol[], q: string) => {
    const s = searchMarkets(list, q)[0];
    return s && [s.id, s.nick?.ticker];
  };

  it('opens one real market and lists the same on other exchanges, then what is only close', () => {
    for (const q of ['gold', 'XAUUSD', 'xau'])
      expect(ids(gold, q)).toEqual([
        'binance:XAUUSDT.P',
        'bybit:XAUUSDT.P',
        'bitget:XAUUSDT.P',
        'binance:PAXGUSDT.P',
      ]);
    expect(searchMarkets(gold, 'gold').map((s) => s.nick?.ticker)).toEqual([
      'GOLD',
      undefined,
      undefined,
      undefined,
    ]);
    expect(top(gold, 'gol')).toEqual(['binance:XAUUSDT.P', 'GOLD']);
  });
  it('uses the next exchange when one has it not, never another price', () => {
    expect(top(gold.slice(0, 2), 'gold')).toEqual(['bybit:XAUUSDT.P', 'GOLD']);
    expect(top([perp('binance', 'PAXG', 'PAX Gold')], 'gold')).toEqual([
      'binance:PAXGUSDT.P',
      undefined,
    ]);
  });
  it('waits for a better exchange that has not answered', () => {
    const some = gold.slice(0, 2);
    expect(searchMarkets(some, 'gold', (s) => s === 'binance').some((s) => s.nick)).toBe(false);
    expect(searchMarkets(some, 'gold', (s) => s === 'kraken')[0]?.nick?.ticker).toBe('GOLD');
  });
  it('knows indexes by their usual names', () => {
    for (const q of ['nas100', 'US100', 'ndx', 'nasdaq 100'])
      expect(top(all, q)).toEqual(['bitget:NDX100USDT.P', 'NAS100']);
    for (const q of ['us500', 'spx500', 's&p']) expect(top(all, q)?.[1]).toBe('SPX500');
    // SPX is a coin too, and still found.
    expect(top(all, 'spx')?.[1]).toBe('SPX500');
    expect(find('spx')).toContain('binance:SPXUSDT');
  });
  it('puts Bitcoin before the funds with its name', () => {
    const list = [perp('binance', 'BITO', 'ProShares Bitcoin ETF'), ...all];
    expect(top(list, 'bitcoin')).toEqual(['binance:BTCUSDT', 'BTC']);
    expect(top(all, 'btcusd')).toEqual(['binance:BTCUSDT', 'BTC']);
  });
  it('gives a stock its ticker, but not the place of a coin', () => {
    expect(top(all, 'tesla')).toEqual(['binance:TSLAUSDT.P', 'TSLA']);
    const t = [...all, perp('bitget', 'TSTOCK', 'AT&T')];
    expect(ids(t, 't').slice(0, 1)).toEqual(['binance:TUSDT']);
    expect(top(t, 'at&t')).toEqual(['bitget:TSTOCKUSDT.P', 'T']);
  });
  it('has every name once and only ids the app accepts', () => {
    const tickers = NICKNAMES.map((n) => n.ticker);
    expect(new Set(tickers).size).toBe(tickers.length);
    for (const id of NICKNAMES.flatMap((n) => n.ids)) expect(normalizeSymbolId(id)).toBe(id);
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
