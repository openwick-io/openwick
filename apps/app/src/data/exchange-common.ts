import type { Candle } from '@openwick/chart';
import type { Timeframe } from './types';

/** One symbol offered by a source (symbol search + watchlist). */
export interface SourceSymbol {
  /** Canonical id: `source:SYMBOL`. */
  id: string;
  source: string;
  symbol: string;
  base: string;
  quote: string;
  name: string;
  /** What it is when it is not a coin: `Tesla`, `Nasdaq-100`. */
  title?: string;
  /** The smallest step of its price, as a plain decimal. */
  tick?: string;
}

/** `0.10` or `1e-7` as `0.1` and `0.0000001`; nothing when it is no step. */
export function stepText(v: unknown): string | undefined {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : toNum(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const s = n.toFixed(12).replace(/\.?0+$/, '');
  return Number(s) > 0 ? s : undefined;
}
/** The step of a price with this many decimals. */
export const stepOf = (decimals: unknown): string | undefined => {
  const n = typeof decimals === 'string' && decimals.trim() === '' ? NaN : toNum(decimals);
  return Number.isInteger(n) && n >= 0 && n <= 12 ? stepText(10 ** -n) : undefined;
};

/** A list entry; the name says when it is a perpetual future. */
export function sourceSymbol(
  source: string,
  symbol: string,
  base: string,
  quote: string,
  perp = false,
  tick?: string,
  title?: string,
): SourceSymbol {
  const sym = perp ? `${symbol}.P` : symbol;
  const pair = quote ? `${base}/${quote}` : base;
  const market = perp ? `${pair} perpetual` : pair;
  return {
    id: `${source}:${sym}`,
    source,
    symbol: sym,
    base,
    quote,
    name: title ? title + (perp ? ' · perpetual' : '') : market,
    ...(title ? { title } : {}),
    ...(tick ? { tick } : {}),
  };
}

type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const toNum = (v: unknown): number => (typeof v === 'number' ? v : Number(v));
export const finiteCandle = (c: Candle): boolean =>
  Object.values(c).every((v) => Number.isFinite(v));

/**
 * Builds the live bar from a trade/ticker feed for exchanges that have no kline channel
 * (Coinbase Exchange). Seeded with the last REST bar so the series continues without a seam.
 */
export class CandleBuilder {
  private cur: Candle | null;
  constructor(
    private readonly intervalMs: number,
    seed?: Candle,
  ) {
    this.cur = seed ? { ...seed } : null;
  }
  /** Returns the updated live bar and, when a new bar started, the bar that just closed. */
  push(price: number, size: number, timeMs: number): { bar: Candle; closed?: Candle } | null {
    if (![price, size, timeMs].every(Number.isFinite)) return null;
    const start = Math.floor(timeMs / this.intervalMs) * this.intervalMs;
    const cur = this.cur;
    if (cur && start < cur.time) return null; // late message for an old bar
    if (cur && start === cur.time) {
      cur.high = Math.max(cur.high, price);
      cur.low = Math.min(cur.low, price);
      cur.close = price;
      cur.volume += Math.max(0, size);
      return { bar: { ...cur } };
    }
    const closed = cur ?? undefined;
    this.cur = {
      time: start,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: Math.max(0, size),
    };
    return { bar: { ...this.cur }, closed };
  }
}

export type TfMap = Partial<Record<Timeframe, string | number>>;

/** Split `n` items into chunks (subscribe messages have size limits). */
export function chunk<T>(list: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

export interface ExchangeOptions {
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  WebSocketImpl?: typeof WebSocket;
  minGapMs?: number;
  /** The perpetual futures of the exchange instead of its spot market. */
  perp?: boolean;
}
