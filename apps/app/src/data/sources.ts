import { isUsual, TIMEFRAMES, tfMs, type Timeframe } from './types';
import { getCsvMeta } from './csv-store';
import { baseOf } from './derived';

/** Data sources the app can read candles from. `csv` = datasets imported by the user. */
export const SOURCE_IDS = [
  'binance',
  'bitget',
  'bitunix',
  'bybit',
  'coinbase',
  'hyperliquid',
  'kraken',
  'csv',
] as const;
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
  /** Bar sizes of its perpetual futures (`BTCUSDT.P`). Missing: the source has none here. */
  perps?: readonly Timeframe[];
  /** Set when there is no spot market at all. */
  perpsOnly?: boolean;
  /** The exchange does not let web pages read this, only the installed app can. */
  appOnly?: 'all' | 'perps';
}

const tf = (...l: Timeframe[]): readonly Timeframe[] => l;
const without = (...l: Timeframe[]) => TIMEFRAMES.filter((t) => !l.includes(t));

/** As on TradingView: `BTCUSDT` is spot, `BTCUSDT.P` the perpetual future. Their prices differ. */
export const PERP = '.P';
export const isPerp = (symbol: string): boolean => symbol.toUpperCase().endsWith(PERP);
/** The exchange's part of the name, without our mark. */
export const withoutPerp = (symbol: string): string =>
  isPerp(symbol) ? symbol.slice(0, -PERP.length) : symbol;

/** Starts the names of Hyperliquid's indexes, stocks, metals and currencies (`XYZ_SP500USDC.P`). */
export const HYPERLIQUID_XYZ = 'XYZ_';

export const SOURCES: Record<SourceId, SourceMeta> = {
  binance: {
    id: 'binance',
    label: 'Binance',
    short: 'Binance',
    timeframes: TIMEFRAMES,
    perps: without('1s'),
    defaultQuote: 'USDT',
    sep: '',
    live: true,
  },
  bitget: {
    id: 'bitget',
    label: 'Bitget',
    short: 'Bitget',
    timeframes: without('1s', '8h'),
    perps: without('1s', '8h'),
    defaultQuote: 'USDT',
    sep: '',
    live: true,
  },
  bitunix: {
    id: 'bitunix',
    label: 'Bitunix',
    short: 'Bitunix',
    timeframes: without('1s'),
    perps: without('1s'),
    perpsOnly: true,
    appOnly: 'all',
    defaultQuote: 'USDT',
    sep: '',
    live: true,
  },
  bybit: {
    id: 'bybit',
    label: 'Bybit',
    short: 'Bybit',
    // No 1s, 8h or 3d on Bybit.
    timeframes: without('1s', '8h', '3d'),
    perps: without('1s', '8h', '3d'),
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
  hyperliquid: {
    id: 'hyperliquid',
    label: 'Hyperliquid',
    short: 'Hyperliquid',
    // No 1s or 6h, and its month is 30 days.
    timeframes: without('1s', '6h', '1M'),
    perps: without('1s', '6h', '1M'),
    perpsOnly: true,
    defaultQuote: 'USDC',
    sep: '',
    live: true,
  },
  kraken: {
    id: 'kraken',
    label: 'Kraken',
    short: 'Kraken',
    // Kraken OHLC: 1, 5, 15, 30, 60, 240, 1440, 10080, 21600 minutes (15d is not offered here).
    timeframes: tf('1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'),
    perps: tf('1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'),
    appOnly: 'perps',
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
  let sym = source === 'csv' ? symbol : symbol.toUpperCase();
  if (source !== 'csv') {
    if (isPerp(sym) && !SOURCES[source].perps) return null;
    if (!isPerp(sym) && SOURCES[source].perpsOnly) sym += PERP;
  }
  return isValidSymbolPart(source, sym) ? makeSymbolId(source, sym) : null;
}

/** Text shown to people: the symbol without the exchange, which a chip next to it shows. */
export function displaySymbol(id: string): string {
  const { source, symbol } = parseSymbolId(id);
  return source === 'hyperliquid' && symbol.startsWith(HYPERLIQUID_XYZ)
    ? symbol.slice(HYPERLIQUID_XYZ.length)
    : symbol;
}

/** Exchange and kind of market: `Bitget`, `Bitget Perp`. */
export function sourceLabel(id: string): string {
  const { source, symbol } = parseSymbolId(id);
  return SOURCES[source].short + (source !== 'csv' && isPerp(symbol) ? ' Perp' : '');
}

export function sourceOf(id: string): SourceId {
  return parseSymbolId(id).source;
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
  // Exchanges with futures only: `BTC` can only mean the perpetual.
  const perp = isPerp(sym) || m.perpsOnly === true;
  sym = withoutPerp(sym);
  if (m.defaultQuote && !sym.includes(m.sep || '\u0000') && !sym.endsWith(m.defaultQuote)) {
    if (sym.length <= 6 && /^[A-Z0-9]+$/.test(sym)) sym = `${sym}${m.sep}${m.defaultQuote}`;
  }
  return normalizeSymbolId(makeSymbolId(source, perp ? sym + PERP : sym));
}

/** Bars to ask for at once when older ones are loaded: about what the source delivers in a second or two. */
const OLDER: Record<SourceId, number> = {
  binance: 6000,
  bitget: 2000,
  bitunix: 1000,
  bybit: 6000,
  coinbase: 1500,
  hyperliquid: 5000,
  kraken: 2000,
  csv: 50_000,
};
export const olderBars = (id: string): number => OLDER[parseSymbolId(id).source];

/** Bar sizes the exchange itself has. */
function offered(id: string): readonly Timeframe[] {
  const { source, symbol } = parseSymbolId(id);
  return (isPerp(symbol) && SOURCES[source].perps) || SOURCES[source].timeframes;
}

const MIN_DERIVED = 10;
/** The smaller bars `t` is put together from, or null when the source has it, or cannot have it. */
export function baseTimeframe(id: string, t: Timeframe): Timeframe | null {
  if (sourceOf(id) === 'csv' || t === '1M' || t === '1w') return null;
  const own = offered(id);
  const base = own.includes(t) ? null : baseOf(own, t);
  // One request has to bring several whole bars: 1441m would need 1441 small ones for each.
  return base && (tfMs(t) / tfMs(base)) * MIN_DERIVED <= olderBars(id) ? base : null;
}

/** Can a chart of this market have bars of this size? */
export function hasTimeframe(id: string, t: Timeframe): boolean {
  const { source, symbol } = parseSymbolId(id);
  if (source !== 'csv') return offered(id).includes(t) || baseTimeframe(id, t) !== null;
  const meta = getCsvMeta(symbol);
  if (!meta || t === meta.timeframe) return true;
  return (
    meta.timeframe !== '1M' &&
    t !== '1M' &&
    tfMs(t) >= meta.intervalMs &&
    tfMs(t) % meta.intervalMs === 0
  );
}

/** The usual bar sizes of a market. */
export const timeframesFor = (id: string): readonly Timeframe[] =>
  TIMEFRAMES.filter((t) => hasTimeframe(id, t));

/** Why a timeframe is greyed out for this symbol (tooltip text). */
export function unsupportedReason(id: string, t?: Timeframe): string {
  const { source } = parseSymbolId(id);
  if (source === 'csv')
    return 'Not available: a finer or non-multiple bar size than the imported file';
  if (t && !isUsual(t))
    return `Not possible with the data of ${SOURCES[source].label}. Try a rounder one, like 45m or 10h.`;
  return `Not offered by ${SOURCES[source].label}`;
}

/** Keep `t` when supported, otherwise the closest supported bar size. */
export function coerceTimeframe(id: string, t: Timeframe): Timeframe {
  if (hasTimeframe(id, t)) return t;
  const ok = timeframesFor(id);
  if (ok.length === 0) return t;
  const target = tfMs(t);
  return ok.reduce((best, c) =>
    Math.abs(Math.log(tfMs(c) / target)) < Math.abs(Math.log(tfMs(best) / target)) ? c : best,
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
  const { source, symbol: full } = parseSymbolId(id);
  let symbol = source === 'csv' ? full : withoutPerp(full);
  if (source === 'hyperliquid' && symbol.startsWith(HYPERLIQUID_XYZ))
    symbol = symbol.slice(HYPERLIQUID_XYZ.length);
  if (source === 'csv') return { base: symbol, quote: '', source };
  if (symbol.includes('-')) {
    const [b = symbol, q = ''] = symbol.split('-');
    return { base: b, quote: q, source };
  }
  // Bybit names its USDC futures `BTCPERP`.
  if (source === 'bybit' && isPerp(full) && symbol.endsWith('PERP'))
    return { base: symbol.slice(0, -4), quote: 'USDC', source };
  const q = QUOTES.find((x) => symbol.length > x.length && symbol.endsWith(x));
  return q
    ? { base: symbol.slice(0, -q.length), quote: q, source }
    : { base: symbol, quote: '', source };
}
