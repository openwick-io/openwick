import type { Candle } from '@openwick/chart';
import type { Timeframe } from './types';

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

/** 24h rolling statistics for one symbol (Binance miniTicker). */
export interface Ticker {
  symbol: string;
  last: number;
  open: number;
  high: number;
  low: number;
  changePct: number;
  quoteVolume: number;
}

export interface KlineHandlers {
  /** `closed` is true when the bar is final (no further updates for this open time). */
  onBar(c: Candle, closed: boolean): void;
  onStatus?(s: StreamStatus): void;
  /** The newest bar the chart has, for feeds that build their bars from trades. */
  current?(): Candle | undefined;
}

/**
 * Live market data. Implementations: Binance public WebSocket (web + Tauri webview) and a
 * synthetic demo stream. Every subscribe call returns an unsubscribe function.
 */
export interface StreamingProvider {
  readonly id: string;
  /** `seed` = last loaded candle (demo uses it to continue the series). Returns unsubscribe. */
  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers, seed?: Candle): () => void;
  subscribeTickers(
    symbols: string[],
    onTick: (t: Ticker) => void,
    onStatus?: (s: StreamStatus) => void,
  ): () => void;
}

/**
 * Exponential reconnect delay: base * 2^attempt capped at `max`, randomised into [50%, 100%]
 * of that value so many clients do not reconnect in lockstep.
 */
export function nextBackoff(
  attempt: number,
  opts: { base?: number; max?: number; random?: () => number } = {},
): number {
  const base = opts.base ?? 500;
  const max = opts.max ?? 30_000;
  const random = opts.random ?? Math.random;
  const exp = Math.min(max, base * 2 ** Math.max(0, Math.min(attempt, 30)));
  return Math.round(exp * (0.5 + 0.5 * random()));
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Unwrap Binance combined-stream envelopes `{stream, data}`. */
function unwrap(raw: unknown): unknown {
  if (isObj(raw) && 'stream' in raw && 'data' in raw) return raw.data;
  return raw;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));

/** Parse a Binance `kline` event. Returns null for anything else or malformed input. */
export function parseKlineMessage(
  raw: unknown,
): { symbol: string; candle: Candle; closed: boolean } | null {
  const m = unwrap(raw);
  if (!isObj(m) || m.e !== 'kline' || typeof m.s !== 'string' || !isObj(m.k)) return null;
  const k = m.k;
  const candle: Candle = {
    time: num(k.t),
    open: num(k.o),
    high: num(k.h),
    low: num(k.l),
    close: num(k.c),
    volume: num(k.v),
  };
  if (Object.values(candle).some((v) => !Number.isFinite(v))) return null;
  return { symbol: m.s, candle, closed: k.x === true };
}

function parseOneTicker(m: unknown): Ticker | null {
  if (!isObj(m) || m.e !== '24hrMiniTicker' || typeof m.s !== 'string') return null;
  const last = num(m.c);
  const open = num(m.o);
  const t: Ticker = {
    symbol: m.s,
    last,
    open,
    high: num(m.h),
    low: num(m.l),
    changePct: open > 0 ? ((last - open) / open) * 100 : 0,
    quoteVolume: num(m.q),
  };
  if (![t.last, t.open, t.high, t.low, t.quoteVolume].every(Number.isFinite)) return null;
  return t;
}

/** Parse miniTicker events (single, array form, or combined wrapper). Junk is ignored. */
export function parseMiniTicker(raw: unknown): Ticker[] {
  const m = unwrap(raw);
  const list = Array.isArray(m) ? m : [m];
  const out: Ticker[] = [];
  for (const item of list) {
    const t = parseOneTicker(item);
    if (t) out.push(t);
  }
  return out;
}
