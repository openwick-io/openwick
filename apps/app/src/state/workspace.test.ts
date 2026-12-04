import { describe, expect, it } from 'vitest';
import { applyUrlParams, defaultWorkspace, sanitizeWorkspace } from './workspace';

describe('sanitizeWorkspace', () => {
  it('returns defaults for junk', () => {
    expect(sanitizeWorkspace(null).symbol).toBe('BTCUSDT');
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
    expect(ws.symbol).toBe('ETHUSDT');
    expect(ws.timeframe).toBe('15m');
    expect(ws.chartType).toBe('candles');
    expect(ws.theme).toBe('light');
    expect(ws.studies).toHaveLength(1);
    expect(ws.studies[0]!.params.length).toBeLessThanOrEqual(500);
    expect(ws.studies[0]!.colors).toEqual({});
    expect(ws.paneWeights).toEqual({ a: 2 });
    expect(ws.watchlist).toEqual(['BTCUSDT']);
    expect(ws.sidebarTab).toBeNull();
  });
  it('round-trips the default workspace', () => {
    const d = defaultWorkspace();
    expect(sanitizeWorkspace(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });
});

describe('applyUrlParams', () => {
  it('overrides symbol and timeframe from the URL', () => {
    const ws = applyUrlParams(defaultWorkspace(), '?symbol=solusdt&tf=4h');
    expect(ws.symbol).toBe('SOLUSDT');
    expect(ws.timeframe).toBe('4h');
  });
  it('ignores invalid values', () => {
    const ws = applyUrlParams(defaultWorkspace(), '?symbol=%3Cx%3E&tf=7m');
    expect(ws.symbol).toBe('BTCUSDT');
    expect(ws.timeframe).toBe('1h');
  });
});
