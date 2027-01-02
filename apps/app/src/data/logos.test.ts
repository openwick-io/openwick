import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COIN_LOGOS, logoOf } from './logos';
import { NICKNAMES } from './nicknames';

const DIR = new URL('../../public/logos/', import.meta.url);
const files = (id: string, title?: string | null) => {
  const l = logoOf(id, title);
  return l && ('files' in l ? l.files.join(' ') : l.text);
};

describe('logos', () => {
  it('are all there, and none is left over', () => {
    const coins = readdirSync(DIR).filter((f) => !/^(m-|flag-|LICENSES)/.test(f));
    expect([...COIN_LOGOS.values()].sort()).toEqual(coins.sort());
    for (const id of NICKNAMES.flatMap((n) => n.ids)) {
      const l = logoOf(id, null);
      if (l && 'files' in l)
        for (const f of l.files) expect(existsSync(new URL(f, DIR)), `${id}: ${f}`).toBe(true);
    }
  });
  it('are only drawings, without code or addresses', () => {
    for (const f of readdirSync(DIR).filter((x) => x.endsWith('.svg')))
      expect(readFileSync(new URL(f, DIR), 'utf8'), f).not.toMatch(
        /<(script|foreignObject|image|iframe)|\son\w+=|javascript:|href="(?!#)|url\((?!#)/i,
      );
  });
  it('fit the coin, also in packs and under the old names of Kraken', () => {
    expect(files('binance:BTCUSDT')).toBe('btc.svg');
    expect(files('kraken:XBTUSD')).toBe('btc.svg');
    expect(files('coinbase:ETH-EUR')).toBe('eth.svg');
    expect(files('binance:1000PEPEUSDT.P')).toBe('pepe.webp');
    expect(files('bybit:SHIB1000USDT.P')).toBe('shib.svg');
    expect(files('binance:NOSUCHCOINUSDT')).toBeNull();
    expect(files('csv:BTC')).toBeNull();
  });
  it('are not those of a coin when it is a stock, or when that is not known', () => {
    expect(files('bybit:EWTUSDT.P', 'iShares MSCI Taiwan ETF')).toBeNull();
    expect(files('bybit:EWTUSDT.P')).toBeNull();
    expect(files('kraken:EWTUSD', null)).toBe('ewt.svg');
    expect(files('bitget:RAYUSDT')).toBeNull();
    expect(files('bitget:RAYUSDT', null)).toBe('ray.svg');
    expect(files('binance:PAXGUSDT.P', 'PAX Gold')).toBe('paxg.svg');
  });
  it('are metals, numbers and flags for the rest', () => {
    expect(files('binance:XAUUSDT.P', 'Gold')).toBe('m-gold.svg');
    expect(files('bitget:NDX100USDT.P')).toBe('100');
    expect(files('kraken:EURUSD')).toBe('flag-eu.svg flag-us.svg');
    expect(files('binance:USDJPYUSDC.P')).toBe('flag-us.svg flag-jp.svg');
    expect(files('binance:EURUSDT')).toBe('flag-eu.svg');
  });
});
