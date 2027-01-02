import { beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryCsvBackend,
  CSV_MAX_BARS_PER_DATASET,
  CsvProvider,
  checkCsvCaps,
  deleteCsv,
  getCsvMeta,
  listCsvMeta,
  packCandles,
  resetCsvIndexCache,
  saveCsv,
  setCsvBackend,
  unpackCandles,
} from './csv-store';
import { candlesToCsv } from './csv-export';
import { createFallbackProvider, createPrimaryProvider, createStreamingProvider } from './registry';
import {
  coerceTimeframe,
  completeSymbolInput,
  displaySymbol,
  migrateSymbolList,
  normalizeSymbolId,
  parseSymbolId,
  symbolParts,
  baseTimeframe,
  hasTimeframe,
  timeframesFor,
  unsupportedReason,
} from './sources';
import { parseDelimited, buildCandles, DEFAULT_TIME_OPTIONS } from './csv-parse';
import {
  applyUrlParams,
  defaultWorkspace,
  drawingsKey,
  sanitizeWorkspace,
} from '../state/workspace';
import { TIMEFRAMES, parseTimeframe } from './types';

const bar = (i: number, ms = 3_600_000) => ({
  time: i * ms,
  open: 1 + i,
  high: 3 + i,
  low: 0.5,
  close: 2 + i,
  volume: 1,
});

describe('symbol ids', () => {
  it('migrates plain symbols to binance and normalizes case', () => {
    expect(normalizeSymbolId('btcusdt')).toBe('binance:BTCUSDT');
    expect(normalizeSymbolId('Bybit:ethusdt')).toBe('bybit:ETHUSDT');
    expect(normalizeSymbolId('coinbase:btc-usd')).toBe('coinbase:BTC-USD');
    expect(normalizeSymbolId('kraken:XBTUSD')).toBe('kraken:XBTUSD');
    expect(normalizeSymbolId('binance:BTCUSDT')).toBe('binance:BTCUSDT');
  });
  it('keeps the case of imported dataset names', () => {
    expect(normalizeSymbolId('csv:My Data')).toBe('csv:My Data');
  });
  it('rejects junk and unknown prefixes instead of silently switching exchange', () => {
    for (const bad of [
      '',
      ' ',
      '<x>',
      'foo:BTCUSDT',
      'bybit:',
      'a b',
      42,
      null,
      undefined,
      'x'.repeat(40),
    ])
      expect(normalizeSymbolId(bad)).toBeNull();
  });
  it('parses ids and displays the plain symbol', () => {
    expect(parseSymbolId('bybit:ETHUSDT')).toEqual({ source: 'bybit', symbol: 'ETHUSDT' });
    expect(parseSymbolId('BTCUSDT')).toEqual({ source: 'binance', symbol: 'BTCUSDT' });
    expect(displaySymbol('coinbase:BTC-USD')).toBe('BTC-USD');
  });
  it('completes typed input with the source quote', () => {
    expect(completeSymbolInput('sol', 'binance')).toBe('binance:SOLUSDT');
    expect(completeSymbolInput('sol', 'coinbase')).toBe('coinbase:SOL-USD');
    expect(completeSymbolInput('btc', 'kraken')).toBe('kraken:BTCUSD');
    expect(completeSymbolInput('bybit:eth', 'binance')).toBe('bybit:ETHUSDT');
    expect(completeSymbolInput('PEPEUSDT', 'binance')).toBe('binance:PEPEUSDT');
    expect(completeSymbolInput('', 'binance')).toBeNull();
  });
  it('splits ids for compact lists', () => {
    expect(symbolParts('binance:BTCUSDT')).toMatchObject({ base: 'BTC', quote: 'USDT' });
    expect(symbolParts('coinbase:BTC-USD')).toMatchObject({ base: 'BTC', quote: 'USD' });
    expect(symbolParts('kraken:XBTUSD')).toMatchObject({ base: 'XBT', quote: 'USD' });
  });
});

describe('timeframes per source', () => {
  it('exposes only what each exchange supports', () => {
    expect(timeframesFor('binance:BTCUSDT')).toEqual(TIMEFRAMES);
    expect(timeframesFor('bybit:BTCUSDT')).not.toContain('1s');
    expect(timeframesFor('coinbase:BTC-USD')).not.toContain('1w');
    expect(timeframesFor('kraken:XBTUSD')).toContain('4h');
    expect(timeframesFor('kraken:XBTUSD')).not.toContain('1M');
  });
  it('puts the others together from smaller bars', () => {
    const tf = (t: string) => parseTimeframe(t)!;
    expect(baseTimeframe('coinbase:BTC-USD', '4h')).toBe('1h');
    expect(baseTimeframe('coinbase:BTC-USD', '30m')).toBe('15m');
    expect(baseTimeframe('coinbase:BTC-USD', '6h')).toBeNull();
    expect(baseTimeframe('binance:BTCUSDT', tf('45m'))).toBe('15m');
    expect(baseTimeframe('binance:BTCUSDT', tf('7m'))).toBe('1m');
    expect(baseTimeframe('binance:BTCUSDT', tf('10h'))).toBe('2h');
    expect(baseTimeframe('binance:BTCUSDT', tf('6d'))).toBe('1d');
    expect(hasTimeframe('coinbase:BTC-USD', '1M')).toBe(false);
  });
  it('moves to the closest supported timeframe', () => {
    expect(coerceTimeframe('coinbase:BTC-USD', '1w')).toBe('3d');
    expect(coerceTimeframe('coinbase:BTC-USD', '4h')).toBe('4h');
    expect(coerceTimeframe('binance:BTCUSDT', '4h')).toBe('4h');
    expect(coerceTimeframe('bybit:BTCUSDT', '1s')).toBe('1m');
  });
  it('explains why a timeframe is unavailable', () => {
    expect(unsupportedReason('coinbase:BTC-USD', '1M')).toMatch(/Coinbase/);
  });
});

describe('workspace migration', () => {
  it('migrates a pre-sources workspace silently', () => {
    const ws = sanitizeWorkspace({
      symbol: 'ethusdt',
      timeframe: '15m',
      watchlist: ['BTCUSDT', 'solusdt', 'bybit:ETHUSDT', 'bad symbol!', 3, 'BTCUSDT'],
    });
    expect(ws.symbol).toBe('binance:ETHUSDT');
    expect(ws.watchlist).toEqual(['binance:BTCUSDT', 'binance:SOLUSDT', 'bybit:ETHUSDT']);
    expect(ws.timeframe).toBe('15m');
  });
  it('is idempotent', () => {
    const once = sanitizeWorkspace({ symbol: 'ETHUSDT', watchlist: ['SOLUSDT'] });
    const twice = sanitizeWorkspace(JSON.parse(JSON.stringify(once)));
    expect(twice.symbol).toBe(once.symbol);
    expect(twice.watchlist).toEqual(once.watchlist);
  });
  it('keeps mixed-source symbols and coerces an unsupported timeframe', () => {
    const ws = sanitizeWorkspace({ symbol: 'coinbase:BTC-USD', timeframe: '1s' });
    expect(ws.symbol).toBe('coinbase:BTC-USD');
    expect(ws.timeframe).toBe('1m');
  });
  it('defaults are prefixed', () => {
    const d = defaultWorkspace();
    expect(d.symbol).toBe('binance:BTCUSDT');
    expect(d.watchlist.every((s) => s.startsWith('binance:'))).toBe(true);
  });
  it('reads ?symbol= with or without source', () => {
    expect(applyUrlParams(defaultWorkspace(), '?symbol=solusdt').symbol).toBe('binance:SOLUSDT');
    const w = applyUrlParams(defaultWorkspace(), '?symbol=kraken:XBTUSD&tf=4h');
    expect(w.symbol).toBe('kraken:XBTUSD');
    expect(w.timeframe).toBe('4h');
    expect(applyUrlParams(defaultWorkspace(), '?symbol=coinbase:BTC-USD&tf=4h').timeframe).toBe(
      '4h',
    );
  });
  it('saves drawings per exchange and market', () => {
    expect(drawingsKey('binance:BTCUSDT')).toBe('openwick.drawings.binance:BTCUSDT');
    expect(drawingsKey('BTCUSDT')).toBe('openwick.drawings.binance:BTCUSDT');
    expect(drawingsKey('bybit:BTCUSDT')).toBe('openwick.drawings.bybit:BTCUSDT');
    expect(drawingsKey('csv:x')).toBe('openwick.drawings.csv:x');
  });
  it('migrateSymbolList caps and dedupes', () => {
    expect(migrateSymbolList(Array.from({ length: 300 }, (_, i) => `A${i}USDT`))).toHaveLength(100);
    expect(migrateSymbolList('nope')).toEqual([]);
  });
});

describe('imported datasets', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    setCsvBackend(new MemoryCsvBackend());
    resetCsvIndexCache();
  });

  const save = (name: string, n = 100, ms = 3_600_000, tf: '1h' | '5m' = '1h') =>
    saveCsv({
      name,
      candles: Array.from({ length: n }, (_, i) => bar(i, ms)),
      intervalMs: ms,
      timeframe: tf,
      hasVolume: true,
    });

  it('round-trips packed candles', () => {
    const c = [bar(1), bar(2)];
    expect(unpackCandles(packCandles(c))).toEqual(c);
  });
  it('stores, lists, serves resampled bars and deletes', async () => {
    const meta = await save('btc-h1', 100);
    expect(meta).toMatchObject({ bars: 100, timeframe: '1h' });
    expect(listCsvMeta().map((m) => m.name)).toEqual(['btc-h1']);
    expect(getCsvMeta('btc-h1')?.bars).toBe(100);
    const p = new CsvProvider();
    const r = await p.getKlines({ symbol: 'btc-h1', timeframe: '1h' });
    expect(r.candles).toHaveLength(100);
    expect(r.synthetic).toBe(false);
    expect(r.source).toBe('Imported: btc-h1');
    const four = await p.getKlines({ symbol: 'btc-h1', timeframe: '4h' });
    expect(four.candles).toHaveLength(25);
    expect(four.candles[0]!.volume).toBe(4);
    const older = await p.getKlines({
      symbol: 'btc-h1',
      timeframe: '1h',
      limit: 10,
      before: 50 * 3_600_000,
    });
    expect(older.candles).toHaveLength(10);
    expect(older.candles[9]!.time).toBe(49 * 3_600_000);
    await deleteCsv('btc-h1');
    expect(listCsvMeta()).toEqual([]);
    await expect(p.getKlines({ symbol: 'btc-h1', timeframe: '1h' })).rejects.toThrow(/not found/);
  });
  it('does not let the chart mutate the stored dataset', async () => {
    await save('mut', 5);
    const p = new CsvProvider();
    const a = await p.getKlines({ symbol: 'mut', timeframe: '1h' });
    a.candles[4]!.close = 999;
    const b = await p.getKlines({ symbol: 'mut', timeframe: '1h' });
    expect(b.candles[4]!.close).not.toBe(999);
  });
  it('offers only multiples of the file bar size and survives a reload', async () => {
    await save('five', 50, 300_000, '5m');
    resetCsvIndexCache();
    const tfs = timeframesFor('csv:five');
    expect(tfs).toContain('5m');
    expect(tfs).toContain('1h');
    expect(tfs).not.toContain('1m');
    expect(tfs).not.toContain('3m');
    expect(tfs).not.toContain('1s');
    expect(coerceTimeframe('csv:five', '1m')).toBe('5m');
  });
  it('enforces size caps with a clear message', async () => {
    expect(checkCsvCaps('big', CSV_MAX_BARS_PER_DATASET + 1)).toMatch(
      /limit is 1,000,000 bars per dataset/,
    );
    await expect(
      saveCsv({
        name: 'big',
        candles: new Array(CSV_MAX_BARS_PER_DATASET + 1).fill(bar(1)),
        intervalMs: 1,
        timeframe: '1m',
        hasVolume: true,
      }),
    ).rejects.toThrow(/per dataset/);
    await expect(
      saveCsv({ name: 'empty', candles: [], intervalMs: 1, timeframe: '1m', hasVolume: false }),
    ).rejects.toThrow(/no valid rows/);
  });
  it('routes csv ids through the primary and the demo provider, never to the network', async () => {
    await save('local', 10);
    for (const provider of [createPrimaryProvider(), createFallbackProvider()]) {
      const r = await provider.getKlines({ symbol: 'csv:local', timeframe: '1h' });
      expect(r.candles).toHaveLength(10);
      expect(r.source).toBe('Imported: local');
    }
    const demo = await createFallbackProvider().getKlines({
      symbol: 'bybit:ETHUSDT',
      timeframe: '1h',
      limit: 5,
    });
    expect(demo.synthetic).toBe(true);
    const st: string[] = [];
    createStreamingProvider(false).subscribeKlines('csv:local', '1h', {
      onBar() {},
      onStatus: (s) => st.push(s),
    });
    expect(st).toEqual(['offline']);
  });
  it('exports visible bars as CSV that the importer reads back', () => {
    const c = Array.from({ length: 5 }, (_, i) => bar(i));
    const csv = candlesToCsv(c, { from: 1 * 3_600_000, to: 3 * 3_600_000 });
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('time,open,high,low,close,volume');
    expect(lines).toHaveLength(4);
    expect(lines[1]!.startsWith('1970-01-01T01:00:00.000Z,')).toBe(true);
    const back = buildCandles(parseDelimited(csv, ','), {
      mapping: { time: 0, open: 1, high: 2, low: 3, close: 4, volume: 5 },
      hasHeader: true,
      decimal: '.',
      time: DEFAULT_TIME_OPTIONS,
    });
    expect(back.candles).toEqual(c.slice(1, 4));
  });
});
