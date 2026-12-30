import type { Candle } from '@openwick/chart';
import { sortDedupe } from './http';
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
  /** The chart knows this bar better: it was read from the exchange after a break. */
  sync(known: Candle | undefined): void {
    if (known && (!this.cur || known.time >= this.cur.time)) this.cur = { ...known };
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

/**
 * Bars before `before`, newest pages first. Pages are asked for side by side: one after the other a long history takes
 * minutes. `get(n, end)` returns the newest `n` bars before `end`, and some count the bar at `end`
 * itself, so pages overlap by two bars: a hole in the chart would be worse.
 */
export async function backfill(
  o: { limit: number; before?: number; page: number; step: number; parallel: number },
  get: (n: number, end?: number) => Promise<Candle[]>,
): Promise<Candle[]> {
  let all: Candle[] = [];
  let end = o.before;
  while (all.length < o.limit) {
    const left = o.limit - all.length;
    const from = end;
    const count = from === undefined ? 1 : Math.min(o.parallel, Math.ceil(left / o.page));
    const n = count === 1 ? Math.min(o.page, left) : o.page;
    const pages = await Promise.all(
      Array.from({ length: count }, async (_, i) => {
        const to = from === undefined ? undefined : from - i * (o.page - 2) * o.step;
        if (to === undefined) return get(n);
        return to <= 0 ? [] : (await get(n, to)).filter((c) => c.time < to);
      }),
    );
    all = sortDedupe([...pages.flat(), ...all]);
    const oldest = pages.at(-1) as Candle[];
    if (oldest.length === 0 || (count === 1 && oldest.length < n - 1)) break; // the start of the market
    end = (all[0] as Candle).time;
  }
  return all.slice(-o.limit);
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
