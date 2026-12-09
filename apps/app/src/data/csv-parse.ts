import type { Candle } from '@openwick/chart';
import { TIMEFRAMES, TIMEFRAME_MS, type Timeframe } from './types';

/** Everything below is pure and runs in the browser only: files never leave the machine. */

export const DELIMITERS = [',', ';', '\t', '|'] as const;
export type Delimiter = (typeof DELIMITERS)[number];

export type TimeUnit = 'auto' | 's' | 'ms';
export type TimeZoneSpec =
  { kind: 'utc' } | { kind: 'local' } | { kind: 'offset'; minutes: number };
export type DateOrder = 'dmy' | 'mdy';

export const FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume'] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Record<Field, number | null>;

export const stripBom = (t: string): string => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

/** RFC 4180-ish: quoted fields, doubled quotes, delimiters/newlines inside quotes, CRLF/CR/LF. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const src = stripBom(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let touched = false;
  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0]!.trim() === '')) rows.push(row);
    row = [];
    touched = false;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQuotes = true;
      touched = true;
    } else if (ch === delimiter) {
      endField();
      touched = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRow();
    } else {
      field += ch;
      touched = true;
    }
  }
  if (touched || field !== '' || row.length) endRow();
  return rows.map((r) => r.map((c) => c.trim()));
}

/** Pick the delimiter that gives the most consistent (and > 1) column count over the first lines. */
export function detectDelimiter(text: string): Delimiter {
  const lines = stripBom(text)
    .split(/\r\n|\n|\r/)
    .filter((l) => l.trim() !== '')
    .slice(0, 30);
  let best: Delimiter = ',';
  let bestScore = -1;
  for (const d of DELIMITERS) {
    const counts = lines.map((l) => {
      let n = 0;
      let q = false;
      for (const ch of l) {
        if (ch === '"') q = !q;
        else if (ch === d && !q) n++;
      }
      return n;
    });
    if (counts.length === 0) continue;
    const first = counts[0]!;
    if (first === 0) continue;
    const consistent = counts.filter((c) => c === first).length / counts.length;
    const score = consistent * 100 + Math.min(first, 10);
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

// ---------------------------------------------------------------- numbers

export type DecimalMark = '.' | ',';

/** Parse a number in the given decimal convention. Handles thousands separators, spaces, NBSP, %. */
export function parseNumber(raw: string, decimal: DecimalMark = '.'): number {
  let t = raw.trim().replace(/[\s\u00a0\u202f']/g, '');
  if (t === '') return NaN;
  if (decimal === ',') {
    if (/^[+-]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
    t = t.replace(',', '.');
  } else if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) {
    t = t.replace(/,/g, '');
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return NaN;
  return Number(t);
}

/** `,` when numeric-looking cells use a comma as decimal mark (and no dot), otherwise `.`. */
export function detectDecimal(cells: string[]): DecimalMark {
  let comma = 0;
  let dot = 0;
  for (const c of cells) {
    const t = c.trim().replace(/[\s\u00a0]/g, '');
    if (/^[+-]?\d+,\d+$/.test(t) || /^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(t)) comma++;
    else if (/^[+-]?\d*\.\d+$/.test(t)) dot++;
  }
  return comma > dot ? ',' : '.';
}

// ---------------------------------------------------------------- time

const ISO_RE =
  /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|UTC|[+-]\d{2}(?::?\d{2})?)?$/i;
const DMY_RE =
  /^(\d{1,2})[.-](\d{1,2})[.-](\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|UTC|[+-]\d{2}(?::?\d{2})?)?$/i;
const SLASH_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

export interface TimeOptions {
  unit: TimeUnit;
  zone: TimeZoneSpec;
  dateOrder: DateOrder;
}

export const DEFAULT_TIME_OPTIONS: TimeOptions = {
  unit: 'auto',
  zone: { kind: 'utc' },
  dateOrder: 'dmy',
};

function zoneOffsetMinutes(z: string): number {
  if (/^(Z|UTC)$/i.test(z)) return 0;
  const m = /^([+-])(\d{2}):?(\d{2})?$/.exec(z)!;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

function build(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
  ms: number,
  explicit: string | undefined,
  zone: TimeZoneSpec,
): number {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59 || s > 60) return NaN;
  if (explicit) return Date.UTC(y, mo - 1, d, h, mi, s, ms) - zoneOffsetMinutes(explicit) * 60_000;
  if (zone.kind === 'local') return new Date(y, mo - 1, d, h, mi, s, ms).getTime();
  const off = zone.kind === 'offset' ? zone.minutes : 0;
  return Date.UTC(y, mo - 1, d, h, mi, s, ms) - off * 60_000;
}

const fracMs = (f?: string): number => (f ? Math.floor(Number(`0.${f}`) * 1000) : 0);

/** Epoch seconds / milliseconds / microseconds / nanoseconds, or a date string. Returns ms or NaN. */
export function parseTime(raw: string, o: TimeOptions = DEFAULT_TIME_OPTIONS): number {
  const t = raw.trim().replace(/^"|"$/g, '');
  if (t === '') return NaN;
  if (/^[+-]?\d+(\.\d+)?$/.test(t)) {
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) return NaN;
    // 8-digit values are yyyymmdd dates, not epochs.
    if (/^\d{8}$/.test(t) && n > 19000101 && n < 21001231)
      return build(+t.slice(0, 4), +t.slice(4, 6), +t.slice(6, 8), 0, 0, 0, 0, undefined, o.zone);
    if (o.unit === 's') return Math.round(n * 1000);
    if (o.unit === 'ms') return Math.round(n);
    if (n < 1e11) return Math.round(n * 1000); // seconds (until year 5138)
    if (n < 1e14) return Math.round(n); // milliseconds
    if (n < 1e17) return Math.round(n / 1000); // microseconds
    return Math.round(n / 1e6); // nanoseconds
  }
  let m = ISO_RE.exec(t);
  if (m)
    return build(
      +m[1]!,
      +m[2]!,
      +m[3]!,
      +(m[4] ?? 0),
      +(m[5] ?? 0),
      +(m[6] ?? 0),
      fracMs(m[7]),
      m[8],
      o.zone,
    );
  m = DMY_RE.exec(t);
  if (m)
    return build(
      +m[3]!,
      +m[2]!,
      +m[1]!,
      +(m[4] ?? 0),
      +(m[5] ?? 0),
      +(m[6] ?? 0),
      fracMs(m[7]),
      m[8],
      o.zone,
    );
  m = SLASH_RE.exec(t);
  if (m) {
    const a = +m[1]!;
    const b = +m[2]!;
    const [d, mo] = o.dateOrder === 'dmy' ? [a, b] : [b, a];
    return build(+m[3]!, mo, d, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), 0, undefined, o.zone);
  }
  return NaN;
}

/** `a/b/yyyy`: dmy when some first part exceeds 12, mdy when some second part does, else mdy. */
export function detectDateOrder(cells: string[]): DateOrder {
  let dmy = false;
  let mdy = false;
  for (const c of cells) {
    const m = SLASH_RE.exec(c.trim());
    if (!m) continue;
    if (+m[1]! > 12) dmy = true;
    if (+m[2]! > 12) mdy = true;
  }
  return dmy && !mdy ? 'dmy' : 'mdy';
}

// ---------------------------------------------------------------- header + mapping

const looksNumeric = (c: string) => Number.isFinite(parseNumber(c, detectDecimal([c])));
const looksTime = (c: string) => Number.isFinite(parseTime(c));

/** A first row counts as header when it has text cells that are neither numbers nor dates. */
export function detectHeader(rows: string[][]): boolean {
  const first = rows[0];
  if (!first || rows.length < 2) return false;
  const textual = first.filter((c) => c !== '' && !looksNumeric(c) && !looksTime(c)).length;
  return textual > 0;
}

const HEADER_PATTERNS: Record<Field, RegExp> = {
  time: /^(time|timestamp|date|datetime|date[ _/-]?time|open[ _-]?time|candle[ _-]?time|unix|epoch|t|ts|zeit|datum|fecha)\b/i,
  open: /^(open|o|opening|eroeffnung|er[oö]ffnung|apertura|open[ _-]?price)\b/i,
  high: /^(high|h|hoch|max|maximum|alto|high[ _-]?price)\b/i,
  low: /^(low|l|tief|min|minimum|bajo|low[ _-]?price)\b/i,
  close: /^(close|c|last|price|schluss|schlusskurs|cierre|adj[ _.]?close|close[ _-]?price)\b/i,
  volume: /^(volume|vol|v|volumen|qty|quantity|base[ _-]?volume|volume[ _(].*|tick[ _-]?volume)\b/i,
};

/** Map columns by header names; without a header fall back to `time,open,high,low,close[,volume]`. */
export function guessMapping(header: string[] | null, columnCount: number): Mapping {
  const m: Mapping = { time: null, open: null, high: null, low: null, close: null, volume: null };
  if (header) {
    const used = new Set<number>();
    for (const f of FIELDS) {
      const i = header.findIndex((h, idx) => !used.has(idx) && HEADER_PATTERNS[f].test(h.trim()));
      if (i >= 0) {
        m[f] = i;
        used.add(i);
      }
    }
    // Exact-name wins over loose matches such as "Adj Close" vs "Close": prefer exact `close`.
    const exact = header.findIndex((h) => /^close$/i.test(h.trim()));
    if (exact >= 0 && m.close !== exact && !Object.values(m).includes(exact)) m.close = exact;
    // Two-column date + time files: time stays on the first match.
    return m;
  }
  const order: Field[] = ['time', 'open', 'high', 'low', 'close', 'volume'];
  order.forEach((f, i) => {
    if (i < columnCount) m[f] = i;
  });
  return m;
}

export function mappingComplete(m: Mapping): boolean {
  return (
    m.time !== null && m.open !== null && m.high !== null && m.low !== null && m.close !== null
  );
}

// ---------------------------------------------------------------- build candles

export interface ImportOptions {
  mapping: Mapping;
  hasHeader: boolean;
  decimal: DecimalMark;
  time: TimeOptions;
  /** Combine the first two columns as date + time when `mapping.time` points at a date-only column. */
  joinDateTime?: boolean;
}

export interface ImportIssue {
  line: number;
  reason: string;
}

export interface ImportResult {
  candles: Candle[];
  total: number;
  skipped: number;
  duplicates: number;
  repaired: number;
  unsorted: boolean;
  issues: ImportIssue[];
  hasVolume: boolean;
}

/** Validate every row; sort ascending; dedupe identical open times (last one wins). */
export function buildCandles(rows: string[][], o: ImportOptions): ImportResult {
  const { mapping: m } = o;
  const start = o.hasHeader ? 1 : 0;
  const out: Candle[] = [];
  const issues: ImportIssue[] = [];
  let skipped = 0;
  let repaired = 0;
  const bad = (i: number, reason: string) => {
    skipped++;
    if (issues.length < 8) issues.push({ line: i + 1, reason });
  };
  if (!mappingComplete(m))
    return {
      candles: [],
      total: 0,
      skipped: 0,
      duplicates: 0,
      repaired: 0,
      unsorted: false,
      issues,
      hasVolume: false,
    };
  for (let i = start; i < rows.length; i++) {
    const r = rows[i]!;
    let timeCell = r[m.time!] ?? '';
    if (o.joinDateTime && r[m.time! + 1] !== undefined && /^\d{1,2}:\d{2}/.test(r[m.time! + 1]!))
      timeCell = `${timeCell} ${r[m.time! + 1]}`;
    const time = parseTime(timeCell, o.time);
    if (!Number.isFinite(time)) {
      bad(i, `unreadable time "${timeCell.slice(0, 30)}"`);
      continue;
    }
    const num = (c: number | null) => (c === null ? NaN : parseNumber(r[c] ?? '', o.decimal));
    const open = num(m.open);
    const high = num(m.high);
    const low = num(m.low);
    const close = num(m.close);
    if (![open, high, low, close].every((v) => Number.isFinite(v) && v > 0)) {
      bad(i, 'open/high/low/close must be positive numbers');
      continue;
    }
    let volume = 0;
    if (m.volume !== null) {
      const v = num(m.volume);
      volume = Number.isFinite(v) && v >= 0 ? v : 0;
    }
    const hi = Math.max(open, high, low, close);
    const lo = Math.min(open, high, low, close);
    if (hi !== high || lo !== low) repaired++;
    out.push({ time, open, high: hi, low: lo, close, volume });
  }
  let unsorted = false;
  for (let i = 1; i < out.length; i++)
    if (out[i]!.time < out[i - 1]!.time) {
      unsorted = true;
      break;
    }
  const byTime = new Map<number, Candle>();
  for (const c of out) byTime.set(c.time, c);
  const candles = [...byTime.values()].sort((a, b) => a.time - b.time);
  return {
    candles,
    total: Math.max(0, rows.length - start),
    skipped,
    duplicates: out.length - candles.length,
    repaired,
    unsorted,
    issues,
    hasVolume: m.volume !== null && candles.some((c) => c.volume > 0),
  };
}

// ---------------------------------------------------------------- timeframe

export interface DetectedTimeframe {
  intervalMs: number;
  /** Closest app timeframe. */
  timeframe: Timeframe;
  /** True when the file's bar size matches a timeframe exactly (within 1 %). */
  exact: boolean;
}

/** Most common spacing between bars (robust against weekend/overnight gaps). */
export function detectTimeframe(candles: Candle[]): DetectedTimeframe | null {
  if (candles.length < 2) return null;
  const counts = new Map<number, number>();
  for (let i = 1; i < candles.length; i++) {
    const d = candles[i]!.time - candles[i - 1]!.time;
    if (d > 0) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let mode = 0;
  let best = 0;
  for (const [d, n] of counts) {
    if (n > best || (n === best && d < mode)) {
      mode = d;
      best = n;
    }
  }
  if (!mode) return null;
  // Monthly bars are 28..31 days apart.
  if (mode >= 28 * 86_400_000 && mode <= 31 * 86_400_000)
    return { intervalMs: TIMEFRAME_MS['1M'], timeframe: '1M', exact: true };
  let tf: Timeframe = TIMEFRAMES[0]!;
  let dist = Infinity;
  for (const t of TIMEFRAMES) {
    const dd = Math.abs(Math.log(TIMEFRAME_MS[t] / mode));
    if (dd < dist) {
      dist = dd;
      tf = t;
    }
  }
  return {
    intervalMs: mode,
    timeframe: tf,
    exact: Math.abs(TIMEFRAME_MS[tf] - mode) / mode < 0.01,
  };
}

const DAY = 86_400_000;
/** Bucket start for `t`; weeks start on Monday (UTC), like the exchanges. */
export function bucketStart(t: number, toMs: number): number {
  if (toMs === 7 * DAY) return Math.floor((t - 4 * DAY) / toMs) * toMs + 4 * DAY;
  return Math.floor(t / toMs) * toMs;
}

/** Aggregate finer bars into bigger ones (open of first, max high, min low, close of last, sum volume). */
export function resample(candles: Candle[], toMs: number): Candle[] {
  const out: Candle[] = [];
  let cur: Candle | null = null;
  for (const c of candles) {
    const t = bucketStart(c.time, toMs);
    if (cur && cur.time === t) {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume;
    } else {
      cur = { time: t, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
      out.push(cur);
    }
  }
  return out;
}

/** File name → dataset name usable inside a `csv:<name>` id. */
export function sanitizeDatasetName(fileName: string): string {
  const base = fileName.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const cleaned = base
    .replace(/[^A-Za-z0-9._ -]+/g, '_')
    .replace(/^[^A-Za-z0-9]+/, '')
    .trim()
    .slice(0, 40);
  return cleaned || 'dataset';
}

// ---------------------------------------------------------------- JSON

/**
 * JSON import: an array of rows or objects, or `{data|candles|result|rows: [...]}`. Rows become the
 * same string table the CSV path uses, so mapping, units and validation are shared.
 */
export function jsonToTable(text: string): string[][] | null {
  let v: unknown;
  try {
    v = JSON.parse(stripBom(text));
  } catch {
    return null;
  }
  if (!Array.isArray(v) && v && typeof v === 'object') {
    for (const k of ['data', 'candles', 'klines', 'result', 'rows', 'ohlc', 'bars']) {
      const inner = (v as Record<string, unknown>)[k];
      if (Array.isArray(inner)) {
        v = inner;
        break;
      }
    }
  }
  if (!Array.isArray(v) || v.length === 0) return null;
  const first = v[0];
  if (Array.isArray(first)) return (v as unknown[][]).map((r) => r.map((c) => String(c ?? '')));
  if (first && typeof first === 'object') {
    const keys: string[] = [];
    for (const row of v.slice(0, 50))
      if (row && typeof row === 'object')
        for (const k of Object.keys(row)) if (!keys.includes(k)) keys.push(k);
    return [
      keys,
      ...v.map((row) =>
        keys.map((k) => {
          const c = (row as Record<string, unknown>)?.[k];
          return c === null || c === undefined ? '' : String(c);
        }),
      ),
    ];
  }
  return null;
}
