import { TIMEFRAMES, TIMEFRAME_MS, type Timeframe } from './types';
import { getCsvMeta } from './csv-store';

/** Data sources the app can read candles from. `csv` = datasets imported by the user. */
export const SOURCE_IDS = ['binance', 'bybit', 'coinbase', 'kraken', 'csv'] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export const isSourceId = (v: unknown): v is SourceId =>
  typeof v === 'string' && (SOURCE_IDS as readonly string[]).includes(v);

export interface SourceMeta {
  id: SourceId;
  /** Full name, e.g. `Binance spot`. */
  label: string;
  /** Chip label. */
  short: string;
  /** Bar sizes this source can serve. Others are greyed out in the picker. */
  timeframes: readonly Timeframe[];
  /** Appended when the user types only a base asset (`SOL`). */
  defaultQuote: string;
  /** Separator between base and quote in symbols (`-` for Coinbase). */
  sep: string;
  /** Does the source stream live updates? */
  live: boolean;
}

const tf = (...l: Timeframe[]): readonly Timeframe[] => l;

export const SOURCES: Record<SourceId, SourceMeta> = {
  binance: {
    id: 'binance',
    label: 'Binance spot',
    short: 'Binance',
    timeframes: TIMEFRAMES,
    defaultQuote: 'USDT',
    sep: '',
    live: true,
  },
  bybit: {
    id: 'bybit',
    label: 'Bybit spot',
    short: 'Bybit',
    // No 1s, 8h or 3d on Bybit.
    timeframes: tf('1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M'),
    defaultQuote: 'USDT',
    sep: '',
    live: true,
  },
  coinbase: {
    id: 'coinbase',
    label: 'Coinbase Exchange',
    short: 'Coinbase',
    // Coinbase Exchange candles: 1m, 5m, 15m, 1h, 6h, 1d only.
    timeframes: tf('1m', '5m', '15m', '1h', '6h', '1d'),
    defaultQuote: 'USD',
    sep: '-',
    live: true,
  },
  kraken: {
    id: 'kraken',
    label: 'Kraken spot',
    short: 'Kraken',
    // Kraken OHLC: 1, 5, 15, 30, 60, 240, 1440, 10080, 21600 minutes (15d is not offered here).
    timeframes: tf('1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'),
    defaultQuote: 'USD',
    sep: '',
    live: true,
  },
  csv: {
    id: 'csv',
    label: 'Imported',
    short: 'Imported',
    timeframes: TIMEFRAMES,
    defaultQuote: '',
    sep: '',
    live: false,
  },
};

export interface ParsedSymbolId {
  source: SourceId;
  symbol: string;
}

/**
 * Parse `source:symbol`. A bare symbol is a legacy Binance symbol. Unknown prefixes are not
 * treated as sources (so `FOO:BAR` becomes the Binance symbol `FOO:BAR`, which later fails
 * validation instead of silently switching exchange).
 */
export function parseSymbolId(id: string): ParsedSymbolId {
  const i = id.indexOf(':');
  if (i > 0) {
    const src = id.slice(0, i).toLowerCase();
    if (isSourceId(src)) return { source: src, symbol: id.slice(i + 1) };
  }
  return { source: 'binance', symbol: id };
}

export const makeSymbolId = (source: SourceId, symbol: string): string => `${source}:${symbol}`;

const SYMBOL_PART = /^[A-Z0-9][A-Z0-9._-]{0,29}$/;
const CSV_PART = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,59}$/;

/** True when the symbol part is plausible for the source (not that it exists). */
export function isValidSymbolPart(source: SourceId, symbol: string): boolean {
  return source === 'csv' ? CSV_PART.test(symbol) : SYMBOL_PART.test(symbol);
}

/**
 * Canonical id: lower-case source prefix, upper-case symbol (CSV names keep their case).
 * Plain legacy symbols migrate to `binance:SYMBOL`. Returns null when invalid.
 */
export function normalizeSymbolId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t) return null;
  const { source, symbol } = parseSymbolId(t);
  const sym = source === 'csv' ? symbol : symbol.toUpperCase();
  return isValidSymbolPart(source, sym) ? makeSymbolId(source, sym) : null;
}

/** Text shown to people: plain symbol (no prefix) for Binance, `Source:SYMBOL` otherwise is too noisy; the chip shows the source. */
export function displaySymbol(id: string): string {
  return parseSymbolId(id).symbol;
}

export function sourceOf(id: string): SourceId {
  return parseSymbolId(id).source;
}

/** Storage key suffix for per-symbol data. Binance keeps the pre-sources key (existing drawings). */
export function legacyStorageSymbol(id: string): string {
  const p = parseSymbolId(id);
  return p.source === 'binance' ? p.symbol : makeSymbolId(p.source, p.symbol);
}

/**
 * Turn what a person typed into an id: `bybit:eth` (explicit), or `SOL` (completed with the quote
 * of `fallback`'s source, e.g. `SOLUSDT`, `SOL-USD`).
 */
export function completeSymbolInput(text: string, fallback: SourceId = 'binance'): string | null {
  const t = text.trim();
  if (!t) return null;
  const explicit = parseSymbolId(t);
  const hasPrefix = t.includes(':') && isSourceId(t.slice(0, t.indexOf(':')).toLowerCase());
  const source = hasPrefix ? explicit.source : fallback;
  let sym = explicit.symbol;
  if (source === 'csv') return normalizeSymbolId(makeSymbolId('csv', sym));
  sym = sym.toUpperCase();
  const m = SOURCES[source];
  if (m.defaultQuote && !sym.includes(m.sep || '\u0000') && !sym.endsWith(m.defaultQuote)) {
    if (sym.length <= 6 && /^[A-Z0-9]+$/.test(sym)) sym = `${sym}${m.sep}${m.defaultQuote}`;
  }
  return normalizeSymbolId(makeSymbolId(source, sym));
}

/** Timeframes the symbol's source can serve (CSV: the file's own bar size and its multiples). */
export function timeframesFor(id: string): readonly Timeframe[] {
  const { source, symbol } = parseSymbolId(id);
  if (source !== 'csv') return SOURCES[source].timeframes;
  const meta = getCsvMeta(symbol);
  if (!meta) return TIMEFRAMES;
  return TIMEFRAMES.filter(
    (t) =>
      t === meta.timeframe ||
      (meta.timeframe !== '1M' &&
        t !== '1M' &&
        TIMEFRAME_MS[t] >= meta.intervalMs &&
        TIMEFRAME_MS[t] % meta.intervalMs === 0),
  );
}

/** Why a timeframe is greyed out for this symbol (tooltip text). */
export function unsupportedReason(id: string, _t?: Timeframe): string {
  const { source } = parseSymbolId(id);
  if (source === 'csv')
    return 'Not available: a finer or non-multiple bar size than the imported file';
  return `Not offered by ${SOURCES[source].label}`;
}

/** Keep `t` when supported, otherwise the closest supported bar size. */
export function coerceTimeframe(id: string, t: Timeframe): Timeframe {
  const ok = timeframesFor(id);
  if (ok.includes(t)) return t;
  if (ok.length === 0) return t;
  const target = TIMEFRAME_MS[t];
  return ok.reduce((best, c) =>
    Math.abs(Math.log(TIMEFRAME_MS[c] / target)) < Math.abs(Math.log(TIMEFRAME_MS[best] / target))
      ? c
      : best,
  );
}

/** Migrate a persisted watchlist: plain symbols become `binance:` ids, junk dropped, deduped. */
export function migrateSymbolList(raw: unknown, max = 100): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    const id = normalizeSymbolId(r);
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
    if (out.length >= max) break;
  }
  return out;
}

const QUOTES = ['USDT', 'USDC', 'FDUSD', 'USD', 'EUR', 'GBP', 'JPY', 'BTC', 'ETH', 'BNB'];

/** Split an id into base and quote for compact lists (`BTCUSDT` → `BTC` + `USDT`). */
export function symbolParts(id: string): { base: string; quote: string; source: SourceId } {
  const { source, symbol } = parseSymbolId(id);
  if (source === 'csv') return { base: symbol, quote: '', source };
  if (symbol.includes('-')) {
    const [b = symbol, q = ''] = symbol.split('-');
    return { base: b, quote: q, source };
  }
  const q = QUOTES.find((x) => symbol.length > x.length && symbol.endsWith(x));
  return q
    ? { base: symbol.slice(0, -q.length), quote: q, source }
    : { base: symbol, quote: '', source };
}
