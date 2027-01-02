import { describe, expect, it } from 'vitest';
import { applyUrlParams, defaultWorkspace, sanitizeWorkspace } from './workspace';

describe('sanitizeWorkspace', () => {
  it('returns defaults for junk', () => {
    expect(sanitizeWorkspace(null).symbol).toBe('binance:BTCUSDT');
    expect(sanitizeWorkspace('x').timeframe).toBe('1h');
  });
  it('keeps valid fields and drops invalid ones', () => {
    const ws = sanitizeWorkspace({
      symbol: 'ethusdt',
      timeframe: '15m',
      chartType: 'nope',
      theme: 'light',
      studies: [
        { id: 'a', type: 'rsi', params: { length: 9999, source: 'close' }, colors: { rsi: 'red' } },
        { id: 'b', type: 'unknown' },
      ],
      paneWeights: { a: 2, b: -1 },
      watchlist: ['BTCUSDT', 'bad symbol!', 3],
      sidebarTab: null,
    });
    expect(ws.symbol).toBe('binance:ETHUSDT');
    expect(ws.timeframe).toBe('15m');
    expect(ws.chartType).toBe('candles');
    expect(ws.theme).toBe('light');
    expect(ws.studies).toHaveLength(1);
    expect(ws.studies[0]!.params.length).toBeLessThanOrEqual(500);
    expect(ws.studies[0]!.colors).toEqual({});
    expect(ws.paneWeights).toEqual({ a: 2 });
    expect(ws.watchlist).toEqual(['binance:BTCUSDT']);
    expect(ws.sidebarTab).toBeNull();
  });
  it('round-trips the default workspace', () => {
    const d = defaultWorkspace();
    expect(sanitizeWorkspace(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });
});

describe('timeframes in the workspace', () => {
  it('accepts every Binance timeframe and rejects lookalikes', () => {
    for (const tf of ['1s', '3m', '30m', '2h', '12h', '3d', '1w', '1M'])
      expect(sanitizeWorkspace({ timeframe: tf }).timeframe).toBe(tf);
    for (const tf of ['1S', '1D', '60m', '045m', '0m', '31d', '2M', '1mo'])
      expect(sanitizeWorkspace({ timeframe: tf }).timeframe).toBe('1h');
  });
  it('defaults and sanitises favourites', () => {
    expect(defaultWorkspace().favouriteTimeframes).toEqual(['1m', '5m', '15m', '1h', '4h', '1d']);
    expect(sanitizeWorkspace({}).favouriteTimeframes).toEqual([
      '1m',
      '5m',
      '15m',
      '1h',
      '4h',
      '1d',
    ]);
    expect(
      sanitizeWorkspace({ favouriteTimeframes: ['1d', 'bad', '1s', '1d', 5, '1M'] })
        .favouriteTimeframes,
    ).toEqual(['1s', '1d', '1M']);
    expect(sanitizeWorkspace({ favouriteTimeframes: [] }).favouriteTimeframes).toEqual([]);
  });
});

describe('applyUrlParams', () => {
  it('overrides symbol and timeframe from the URL', () => {
    const ws = applyUrlParams(defaultWorkspace(), '?symbol=solusdt&tf=4h');
    expect(ws.symbol).toBe('binance:SOLUSDT');
    expect(ws.timeframe).toBe('4h');
  });
  it('accepts the new timeframes (case sensitive)', () => {
    expect(applyUrlParams(defaultWorkspace(), '?tf=1M').timeframe).toBe('1M');
    expect(applyUrlParams(defaultWorkspace(), '?tf=30m').timeframe).toBe('30m');
    expect(applyUrlParams(defaultWorkspace(), '?tf=1m').timeframe).toBe('1m');
  });
  it('ignores invalid values', () => {
    const ws = applyUrlParams(defaultWorkspace(), '?symbol=%3Cx%3E&tf=7x');
    expect(ws.symbol).toBe('binance:BTCUSDT');
    expect(ws.timeframe).toBe('1h');
  });
});

describe('compared markets', () => {
  const eth = { symbol: 'binance:ETHUSDT', color: '#4f8cff', visible: true };
  const load = (compare: unknown) => sanitizeWorkspace({ compare }).compare;
  it('keeps valid ones, once each, at most four', () => {
    expect(load([eth, eth, { ...eth, symbol: 'csv:x' }, { ...eth, symbol: 'new:X' }, 3])).toEqual([
      eth,
    ]);
    const many = ['A', 'B', 'C', 'D', 'E'].map((s) => ({ ...eth, symbol: `binance:${s}USDT` }));
    expect(load(many)).toHaveLength(4);
  });
  it('leaves nothing behind in a layout that compares nothing', () => {
    expect(load(undefined)).toBeUndefined();
    expect(JSON.stringify(sanitizeWorkspace({ compare: [] }).cells)).not.toContain('compare');
  });
});
