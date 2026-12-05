import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIME_OPTIONS,
  buildCandles,
  detectDateOrder,
  detectDecimal,
  detectDelimiter,
  detectHeader,
  detectTimeframe,
  guessMapping,
  jsonToTable,
  parseDelimited,
  parseNumber,
  parseTime,
  resample,
  sanitizeDatasetName,
  type ImportOptions,
  type Mapping,
} from './csv-parse';

const M6: Mapping = { time: 0, open: 1, high: 2, low: 3, close: 4, volume: 5 };
const opts = (over: Partial<ImportOptions> = {}): ImportOptions => ({
  mapping: M6,
  hasHeader: true,
  decimal: '.',
  time: DEFAULT_TIME_OPTIONS,
  ...over,
});
const run = (text: string, over: Partial<ImportOptions> = {}) => {
  const d = detectDelimiter(text);
  const rows = parseDelimited(text, d);
  return buildCandles(rows, opts({ hasHeader: detectHeader(rows), ...over }));
};

describe('parseDelimited', () => {
  it('handles quoted fields, escaped quotes, delimiters and newlines inside quotes', () => {
    const rows = parseDelimited('a,b\n"x,1","he said ""hi"""\n"multi\nline",3\n', ',');
    expect(rows).toEqual([
      ['a', 'b'],
      ['x,1', 'he said "hi"'],
      ['multi\nline', '3'],
    ]);
  });
  it('strips a BOM and handles CRLF, CR and a missing trailing newline', () => {
    expect(parseDelimited('﻿time,close\r\n1,2\r3,4', ',')).toEqual([
      ['time', 'close'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });
  it('skips blank lines and keeps empty fields', () => {
    expect(parseDelimited('a,,c\n\n1,2,\n', ',')).toEqual([
      ['a', '', 'c'],
      ['1', '2', ''],
    ]);
  });
});

describe('detectDelimiter', () => {
  it('detects comma, semicolon, tab and pipe', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n1,5;2,5;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    expect(detectDelimiter('a|b|c\n1|2|3')).toBe('|');
  });
  it('ignores delimiters inside quotes', () => {
    expect(detectDelimiter('"a,b";c\n"1,2";3\n"4,5";6')).toBe(';');
  });
});

describe('numbers', () => {
  it('parses dot and comma decimals and thousands separators', () => {
    expect(parseNumber('1234.5')).toBe(1234.5);
    expect(parseNumber('1,234.5')).toBe(1234.5);
    expect(parseNumber('1234,5', ',')).toBe(1234.5);
    expect(parseNumber('1.234,5', ',')).toBe(1234.5);
    expect(parseNumber('1 234,5', ',')).toBe(1234.5);
    expect(parseNumber('1e-7')).toBe(1e-7);
    expect(parseNumber('abc')).toBeNaN();
    expect(parseNumber('')).toBeNaN();
  });
  it('detects the decimal mark', () => {
    expect(detectDecimal(['1,5', '2,25', '3,0'])).toBe(',');
    expect(detectDecimal(['1.5', '2.25'])).toBe('.');
    expect(detectDecimal(['1', '2', '3'])).toBe('.');
  });
});

describe('parseTime', () => {
  const t0 = Date.UTC(2024, 0, 15, 12, 30);
  it('reads epoch seconds, milliseconds, microseconds, nanoseconds', () => {
    expect(parseTime(String(t0 / 1000))).toBe(t0);
    expect(parseTime(String(t0))).toBe(t0);
    expect(parseTime(String(t0 * 1000))).toBe(t0);
    expect(parseTime(String(t0 * 1_000_000))).toBe(t0);
  });
  it('lets the user force the unit', () => {
    expect(parseTime('1705321800', { ...DEFAULT_TIME_OPTIONS, unit: 's' })).toBe(1705321800000);
    expect(parseTime('1705321800', { ...DEFAULT_TIME_OPTIONS, unit: 'ms' })).toBe(1705321800);
  });
  it('reads ISO strings with and without zone', () => {
    expect(parseTime('2024-01-15T12:30:00Z')).toBe(t0);
    expect(parseTime('2024-01-15T13:30:00+01:00')).toBe(t0);
    expect(parseTime('2024-01-15 12:30:00')).toBe(t0);
    expect(parseTime('2024-01-15 12:30')).toBe(t0);
    expect(parseTime('2024-01-15T12:30:00.250Z')).toBe(t0 + 250);
    expect(parseTime('2024-01-15')).toBe(Date.UTC(2024, 0, 15));
  });
  it('applies the chosen time zone to naive dates only', () => {
    const o = { ...DEFAULT_TIME_OPTIONS, zone: { kind: 'offset', minutes: 120 } as const };
    expect(parseTime('2024-01-15 14:30:00', o)).toBe(t0);
    expect(parseTime('2024-01-15T12:30:00Z', o)).toBe(t0);
    const local = parseTime('2024-01-15 12:30:00', {
      ...DEFAULT_TIME_OPTIONS,
      zone: { kind: 'local' },
    });
    expect(local).toBe(new Date(2024, 0, 15, 12, 30).getTime());
  });
  it('reads European dd.mm.yyyy and ambiguous slash dates by order', () => {
    expect(parseTime('15.01.2024 12:30')).toBe(t0);
    expect(parseTime('03/04/2024', { ...DEFAULT_TIME_OPTIONS, dateOrder: 'dmy' })).toBe(
      Date.UTC(2024, 3, 3),
    );
    expect(parseTime('03/04/2024', { ...DEFAULT_TIME_OPTIONS, dateOrder: 'mdy' })).toBe(
      Date.UTC(2024, 2, 4),
    );
    expect(detectDateOrder(['13/04/2024', '01/02/2024'])).toBe('dmy');
    expect(detectDateOrder(['04/13/2024'])).toBe('mdy');
  });
  it('reads yyyymmdd and rejects junk', () => {
    expect(parseTime('20240115')).toBe(Date.UTC(2024, 0, 15));
    expect(parseTime('hello')).toBeNaN();
    expect(parseTime('2024-13-45')).toBeNaN();
    expect(parseTime('')).toBeNaN();
  });
});

describe('header and mapping', () => {
  it('detects a header and maps common names (also German)', () => {
    const rows = parseDelimited('Date,Open,High,Low,Close,Volume\n2024-01-01,1,2,0.5,1.5,10', ',');
    expect(detectHeader(rows)).toBe(true);
    expect(guessMapping(rows[0]!, 6)).toEqual(M6);
    expect(guessMapping(['Datum', 'Eröffnung', 'Hoch', 'Tief', 'Schluss', 'Volumen'], 6)).toEqual(
      M6,
    );
  });
  it('maps Binance-style headers without grabbing "close time"', () => {
    const h = ['open_time', 'open', 'high', 'low', 'close', 'volume', 'close_time'];
    expect(guessMapping(h, 7)).toMatchObject({ time: 0, open: 1, close: 4, volume: 5 });
  });
  it('falls back to positional mapping without a header and without volume', () => {
    const rows = parseDelimited('1700000000,1,2,0.5,1.5\n1700000060,1,2,0.5,1.6', ',');
    expect(detectHeader(rows)).toBe(false);
    expect(guessMapping(null, 5)).toEqual({
      time: 0,
      open: 1,
      high: 2,
      low: 3,
      close: 4,
      volume: null,
    });
  });
});

describe('buildCandles', () => {
  it('sorts unsorted rows and removes duplicates (last wins)', () => {
    const r = run(
      [
        'time,open,high,low,close,volume',
        '3000,3,4,2,3.5,3',
        '1000,1,2,0.5,1.5,1',
        '2000,2,3,1,2.5,2',
        '2000,9,9,9,9,9',
      ].join('\n'),
    );
    expect(r.unsorted).toBe(true);
    expect(r.duplicates).toBe(1);
    expect(r.candles.map((c) => c.time)).toEqual([1_000_000, 2_000_000, 3_000_000]);
    expect(r.candles[1]!.close).toBe(9);
  });
  it('treats missing volume column and empty volume cells as 0', () => {
    const a = buildCandles(
      parseDelimited('1700000000,1,2,0.5,1.5\n1700000060,1,2,0.5,1.6', ','),
      opts({ hasHeader: false, mapping: { ...M6, volume: null } }),
    );
    expect(a.candles.every((c) => c.volume === 0)).toBe(true);
    expect(a.hasVolume).toBe(false);
    const b = run(
      'time,open,high,low,close,volume\n1700000000,1,2,0.5,1.5,\n1700000060,1,2,0.5,1.6,',
    );
    expect(b.candles).toHaveLength(2);
    expect(b.candles[0]!.volume).toBe(0);
  });
  it('imports European files: semicolons, decimal commas, dd.mm.yyyy', () => {
    const text =
      'Datum;Open;High;Low;Close;Volumen\n15.01.2024 10:00;1.234,5;1.240,0;1.230,0;1.236,25;12,5\n15.01.2024 11:00;1.236,25;1.250,0;1.235,0;1.249,0;7';
    const rows = parseDelimited(text, ';');
    const dec = detectDecimal(rows.slice(1).flatMap((r) => r.slice(1, 5)));
    expect(dec).toBe(',');
    const r = buildCandles(rows, opts({ decimal: dec }));
    expect(r.candles).toHaveLength(2);
    expect(r.candles[0]).toEqual({
      time: Date.UTC(2024, 0, 15, 10),
      open: 1234.5,
      high: 1240,
      low: 1230,
      close: 1236.25,
      volume: 12.5,
    });
  });
  it('skips bad rows with line numbers and repairs inconsistent high/low', () => {
    const r = run(
      'time,open,high,low,close,volume\n1000,1,2,0.5,1.5,1\nbad,1,2,0.5,1.5,1\n2000,1,x,0.5,1.5,1\n3000,2,1,3,2.5,1',
    );
    expect(r.skipped).toBe(2);
    expect(r.issues.map((i) => i.line)).toEqual([3, 4]);
    expect(r.repaired).toBe(1);
    const last = r.candles[r.candles.length - 1]!;
    expect(last.high).toBe(3);
    expect(last.low).toBe(1);
  });
  it('rejects non-positive prices (log scale would break)', () => {
    expect(run('time,open,high,low,close\n1000,0,1,0,1\n2000,1,2,1,2').candles).toHaveLength(1);
  });
  it('joins separate date and time columns', () => {
    const rows = parseDelimited(
      'Date,Time,Open,High,Low,Close,Vol\n2024-01-15,10:00,1,2,0.5,1.5,5\n2024-01-15,11:00,1.5,2,1,1.8,6',
      ',',
    );
    const r = buildCandles(
      rows,
      opts({
        mapping: { time: 0, open: 2, high: 3, low: 4, close: 5, volume: 6 },
        joinDateTime: true,
      }),
    );
    expect(r.candles.map((c) => c.time)).toEqual([
      Date.UTC(2024, 0, 15, 10),
      Date.UTC(2024, 0, 15, 11),
    ]);
  });
  it('returns nothing for an incomplete mapping', () => {
    expect(buildCandles([['a'], ['1']], opts({ mapping: { ...M6, close: null } })).candles).toEqual(
      [],
    );
  });
});

describe('timeframe detection and resampling', () => {
  const bars = (ms: number, n: number, skip: number[] = []) =>
    Array.from({ length: n }, (_, i) => ({
      time: i * ms,
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.5,
      volume: 1,
    })).filter((_, i) => !skip.includes(i));
  it('finds the modal spacing despite gaps', () => {
    expect(detectTimeframe(bars(3_600_000, 50, [10, 11, 12]))).toMatchObject({
      timeframe: '1h',
      exact: true,
    });
    expect(detectTimeframe(bars(60_000, 30))).toMatchObject({ timeframe: '1m' });
    expect(detectTimeframe(bars(86_400_000 * 7, 10))).toMatchObject({ timeframe: '1w' });
    expect(detectTimeframe(bars(86_400_000 * 31, 5))).toMatchObject({ timeframe: '1M' });
  });
  it('marks irregular spacing as not exact', () => {
    expect(detectTimeframe(bars(7 * 60_000, 20))).toMatchObject({ exact: false });
    expect(detectTimeframe([])).toBeNull();
  });
  it('aggregates OHLCV into bigger bars', () => {
    const src = [
      { time: 0, open: 1, high: 3, low: 1, close: 2, volume: 1 },
      { time: 60_000, open: 2, high: 5, low: 2, close: 4, volume: 2 },
      { time: 120_000, open: 4, high: 4, low: 0.5, close: 1, volume: 3 },
      { time: 300_000, open: 1, high: 2, low: 1, close: 2, volume: 4 },
    ];
    expect(resample(src, 300_000)).toEqual([
      { time: 0, open: 1, high: 5, low: 0.5, close: 1, volume: 6 },
      { time: 300_000, open: 1, high: 2, low: 1, close: 2, volume: 4 },
    ]);
  });
  it('starts weekly bars on Monday', () => {
    const monday = Date.UTC(2024, 0, 15);
    const out = resample(
      [2, 3, 9, 10].map((d) => ({
        time: monday + (d - 1) * 86_400_000 + 3_600_000,
        open: 1,
        high: 1,
        low: 1,
        close: 1,
        volume: 1,
      })),
      7 * 86_400_000,
    );
    expect(out.map((c) => new Date(c.time).getUTCDay())).toEqual([1, 1]);
  });
});

describe('json and names', () => {
  it('turns arrays of objects, arrays of arrays and wrapped payloads into tables', () => {
    expect(
      jsonToTable('[{"t":1,"o":2,"h":3,"l":1,"c":2},{"t":2,"o":2,"h":3,"l":1,"c":2.5}]'),
    ).toEqual([
      ['t', 'o', 'h', 'l', 'c'],
      ['1', '2', '3', '1', '2'],
      ['2', '2', '3', '1', '2.5'],
    ]);
    expect(jsonToTable('[[1,2,3,1,2]]')).toEqual([['1', '2', '3', '1', '2']]);
    expect(jsonToTable('{"data":[[1,2]]}')).toEqual([['1', '2']]);
    expect(jsonToTable('nope')).toBeNull();
    expect(jsonToTable('{"a":1}')).toBeNull();
  });
  it('sanitizes file names into dataset names', () => {
    expect(sanitizeDatasetName('BTC 1h (2024).csv')).toBe('BTC 1h _2024_');
    expect(sanitizeDatasetName('../../etc/passwd.csv')).toBe('etc_passwd');
    expect(sanitizeDatasetName('.csv')).toBe('dataset');
  });
});
