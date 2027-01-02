import { describe, expect, it } from 'vitest';
import { sourceSymbol } from '../data/exchange-common';
import { searchMarkets } from '../data/search';
import {
  cleanTicker,
  nicknameOf,
  nicknamesWith,
  sanitizeSearchPrefs,
  searchOptions,
  searchSources,
  usualMarket,
} from './nicknames';

const perp = (source: string, base: string, title?: string) =>
  sourceSymbol(source, `${base}USDT`, base, 'USDT', true, undefined, title);
const list = [
  sourceSymbol('binance', 'BTCUSDT', 'BTC', 'USDT'),
  sourceSymbol('bybit', 'BTCUSDT', 'BTC', 'USDT'),
  perp('binance', 'XAU', 'Gold'),
  perp('binance', 'QQQ', 'Invesco QQQ (Nasdaq-100)'),
  perp('binance', 'TSLA', 'Tesla'),
  perp('bitget', 'NDX100', 'Nasdaq-100'),
  perp('bybit', 'XAU', 'Gold'),
  perp('bybit', 'TSLA', 'Tesla'),
];
const top = (raw: unknown, q: string, waiting?: (s: string) => boolean) => {
  const s = searchMarkets(list, q, waiting, searchOptions(sanitizeSearchPrefs(raw)))[0];
  return s && [s.id, s.nick?.ticker];
};

describe('the saved search settings', () => {
  it('are the usual ones without any, or with nonsense', () => {
    const usual = sanitizeSearchPrefs(null);
    expect(usual).toEqual({ search: true, show: true, prefer: null, hidden: [], changes: [] });
    expect(
      sanitizeSearchPrefs({
        prefer: 'csv',
        hidden: ['nope', 'csv', 4],
        changes: [
          null,
          { ticker: 'A' }, // opens nothing
          { ticker: '<b>', id: 'binance:BTCUSDT' },
          { ticker: 'B', of: 'NOT THERE', id: 'binance:BTCUSDT' },
          { ticker: 'C', id: 'binance:<script>' },
        ],
      }),
    ).toEqual(usual);
  });
  it('have every name and every change once', () => {
    const { changes } = sanitizeSearchPrefs({
      changes: [
        { ticker: 'x', id: 'binance:BTCUSDT' },
        { ticker: 'X', id: 'bybit:BTCUSDT' },
        { ticker: 'NASDAQ', of: 'NAS100' },
        { ticker: 'NQ', of: 'NAS100' },
      ],
    });
    expect(changes).toEqual([
      { ticker: 'X', id: 'binance:BTCUSDT' },
      { ticker: 'NASDAQ', of: 'NAS100' },
    ]);
  });
  it('take names as people write them', () => {
    expect(cleanTicker('  my  gold ')).toBe('MY GOLD');
    expect(cleanTicker('S&P')).toBe('S&P');
    for (const t of ['', ' ', '&', 'a:b', 'x'.repeat(17), 3]) expect(cleanTicker(t)).toBeNull();
  });
});

describe('changed nicknames', () => {
  it('a new one opens its market, before one of the app that also answers to the name', () => {
    const p = { changes: [{ ticker: 'NASDAQ', id: 'binance:QQQUSDT.P' }] };
    expect(top(p, 'nasdaq')).toEqual(['binance:QQQUSDT.P', 'NASDAQ']);
    expect(top(p, 'nas100')).toEqual(['bitget:NDX100USDT.P', 'NAS100']);
  });
  it('a renamed one still answers to the old name and is shown with the new one', () => {
    const p = { changes: [{ ticker: 'NASDAQ', of: 'NAS100' }] };
    for (const q of ['nasdaq', 'nas100'])
      expect(top(p, q)).toEqual(['bitget:NDX100USDT.P', 'NASDAQ']);
    const prefs = sanitizeSearchPrefs(p);
    expect(nicknameOf(prefs, 'bitget:NDX100USDT.P')?.ticker).toBe('NASDAQ');
    expect(nicknameOf(sanitizeSearchPrefs({ ...p, show: false }), 'bitget:NDX100USDT.P')).toBe(
      undefined,
    );
  });
  it('a picked market is not replaced when it is missing, the usual ones are only listed', () => {
    const p = { changes: [{ ticker: 'GOLD', of: 'GOLD', id: 'kraken:XAUUSD.P' }] };
    expect(top(p, 'gold')).toEqual(['binance:XAUUSDT.P', undefined]);
  });
  it('can be off: one, or all', () => {
    const p = { changes: [{ ticker: 'GOLD', of: 'GOLD', off: true }] };
    expect(top(p, 'xauusd')?.[1]).not.toBe('GOLD');
    expect(nicknameOf(sanitizeSearchPrefs(p), 'binance:XAUUSDT.P')).toBeUndefined();
    for (const q of ['tesla', 'btc', 'gold'])
      expect(top({ search: false }, q)?.[1]).toBeUndefined();
  });
  it('a coin is shown by its nickname only when it was renamed, and only its own market', () => {
    const named = (raw: unknown, id: string) => nicknameOf(sanitizeSearchPrefs(raw), id)?.ticker;
    expect(named({}, 'binance:BTCUSDT')).toBeUndefined();
    const king = { changes: [{ ticker: 'KING', of: 'BTC' }] };
    expect(named(king, 'binance:BTCUSDT')).toBe('KING');
    expect(named(king, 'bybit:BTCUSDT')).toBeUndefined();
  });
});

describe('the preferred exchange', () => {
  it('is used where it has the market, also for stocks', () => {
    const p = { prefer: 'bybit' };
    expect(top(p, 'gold')).toEqual(['bybit:XAUUSDT.P', 'GOLD']);
    expect(top(p, 'tesla')).toEqual(['bybit:TSLAUSDT.P', 'TSLA']);
    expect(top(p, 'nas100')).toEqual(['bitget:NDX100USDT.P', 'NAS100']);
  });
  it('is waited for', () => {
    const early = list.filter((m) => m.source !== 'bybit');
    const options = searchOptions(sanitizeSearchPrefs({ prefer: 'bybit' }));
    const nick = (q: string, waiting: boolean) =>
      searchMarkets(early, q, (s) => waiting && s === 'bybit', options)[0]?.nick?.ticker;
    for (const q of ['gold', 'tesla']) expect(nick(q, true)).toBeUndefined();
    expect(nick('gold', false)).toBe('GOLD');
  });
  it('is what the settings show', () => {
    const gold = nicknamesWith({ changes: [] }).find((n) => n.ticker === 'GOLD')!;
    expect(usualMarket(gold, null)).toBe('binance:XAUUSDT.P');
    expect(usualMarket(gold, 'bybit')).toBe('bybit:XAUUSDT.P');
    expect(usualMarket(gold, 'kraken')).toBe('binance:XAUUSDT.P'); // only in the installed app
  });
});

it('hidden exchanges are not searched, but never all of them', () => {
  const some = searchSources(sanitizeSearchPrefs({ hidden: ['bybit'] }));
  expect(some).not.toContain('bybit');
  expect(some).toContain('binance');
  const none = ['binance', 'bitget', 'bitunix', 'bybit', 'coinbase', 'hyperliquid', 'kraken'];
  expect(searchSources(sanitizeSearchPrefs({ hidden: none }))).toContain('binance');
});
