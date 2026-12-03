import { describe, expect, it } from 'vitest';
import { nextBackoff, parseKlineMessage, parseMiniTicker } from './stream';

describe('nextBackoff', () => {
  it('grows exponentially within [50%,100%] and caps', () => {
    expect(nextBackoff(0, { random: () => 1 })).toBe(500);
    expect(nextBackoff(0, { random: () => 0 })).toBe(250);
    expect(nextBackoff(3, { random: () => 1 })).toBe(4000);
    expect(nextBackoff(20, { random: () => 1 })).toBe(30_000);
    expect(nextBackoff(1000, { random: () => 0 })).toBe(15_000);
    expect(nextBackoff(2, { base: 100, max: 1000, random: () => 1 })).toBe(400);
  });
  it('never exceeds max with default random', () => {
    for (let i = 0; i < 50; i++) expect(nextBackoff(i)).toBeLessThanOrEqual(30_000);
  });
});

const kline = {
  e: 'kline',
  E: 1,
  s: 'BTCUSDT',
  k: { t: 1700000000000, o: '100', h: '110', l: '95', c: '105', v: '12.5', x: false },
};

describe('parseKlineMessage', () => {
  it('parses a kline event', () => {
    expect(parseKlineMessage(kline)).toEqual({
      symbol: 'BTCUSDT',
      candle: { time: 1700000000000, open: 100, high: 110, low: 95, close: 105, volume: 12.5 },
      closed: false,
    });
  });
  it('unwraps combined streams and reads the closed flag', () => {
    const r = parseKlineMessage({
      stream: 'btcusdt@kline_1m',
      data: { ...kline, k: { ...kline.k, x: true } },
    });
    expect(r?.closed).toBe(true);
  });
  it('rejects junk', () => {
    expect(parseKlineMessage(null)).toBeNull();
    expect(parseKlineMessage({ e: 'trade' })).toBeNull();
    expect(parseKlineMessage({ ...kline, k: { ...kline.k, o: 'x' } })).toBeNull();
    expect(parseKlineMessage([kline])).toBeNull();
  });
});

const mt = {
  e: '24hrMiniTicker',
  s: 'ETHUSDT',
  c: '110',
  o: '100',
  h: '120',
  l: '90',
  v: '5',
  q: '500',
};

describe('parseMiniTicker', () => {
  it('parses single, array and combined forms', () => {
    const t = { symbol: 'ETHUSDT', last: 110, open: 100, high: 120, low: 90, quoteVolume: 500 };
    expect(parseMiniTicker(mt)).toEqual([{ ...t, changePct: 10 }]);
    expect(parseMiniTicker([mt, { ...mt, s: 'BTCUSDT' }])).toHaveLength(2);
    expect(parseMiniTicker({ stream: 'ethusdt@miniTicker', data: mt })[0]?.symbol).toBe('ETHUSDT');
  });
  it('ignores junk entries', () => {
    expect(parseMiniTicker('nope')).toEqual([]);
    expect(parseMiniTicker([mt, { e: 'x' }, { ...mt, c: 'NaNx' }])).toHaveLength(1);
  });
});
