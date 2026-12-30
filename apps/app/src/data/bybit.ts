import type { Candle } from '@openwick/chart';
import { fetchJson, sortDedupe } from './http';
import { marketName } from './market-names';
import {
  chunk,
  finiteCandle,
  type ExchangeOptions,
  isObj,
  sourceSymbol,
  stepText,
  toNum,
  type SourceSymbol,
  type TfMap,
} from './exchange-common';
import { ReconnectingSocket } from './socket';
import type { KlineHandlers, StreamStatus, StreamingProvider, Ticker } from './stream';
import {
  DataError,
  type DataProvider,
  type KlinesRequest,
  type KlinesResult,
  type Timeframe,
} from './types';

const REST = 'https://api.bybit.com';
const WS = 'wss://stream.bybit.com/v5/public';
const category = (perp?: boolean) => (perp ? 'linear' : 'spot');
/** Bybit v5 returns at most 1000 klines per request. */
const PAGE = 1000;

/** App timeframe → Bybit `interval`. No 1s, 8h or 3d on Bybit. */
export const BYBIT_INTERVALS: TfMap = {
  '1m': '1',
  '3m': '3',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '2h': '120',
  '4h': '240',
  '6h': '360',
  '12h': '720',
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
};

function checkEnvelope(raw: unknown): Record<string, unknown> {
  if (!isObj(raw)) throw new DataError('Unexpected response from Bybit');
  if (raw.retCode !== 0) throw new DataError(`Bybit: ${String(raw.retMsg ?? 'request failed')}`);
  if (!isObj(raw.result)) throw new DataError('Unexpected response from Bybit');
  return raw.result;
}

/** `/v5/market/kline`: `result.list` = newest first `[start(ms), o, h, l, c, volume, turnover]` strings. */
export function parseBybitKlines(raw: unknown): Candle[] {
  const res = checkEnvelope(raw);
  if (!Array.isArray(res.list)) throw new DataError('Unexpected response from Bybit');
  const out: Candle[] = [];
  for (const row of res.list) {
    if (!Array.isArray(row) || row.length < 6) throw new DataError('Malformed Bybit kline row');
    const c: Candle = {
      time: toNum(row[0]),
      open: toNum(row[1]),
      high: toNum(row[2]),
      low: toNum(row[3]),
      close: toNum(row[4]),
      volume: toNum(row[5]),
    };
    if (!finiteCandle(c)) throw new DataError('Non-numeric Bybit kline');
    out.push(c);
  }
  return sortDedupe(out);
}

/** What Bybit calls the markets that are not crypto. */
const REAL = new Set(['stock', 'ETF', 'index', 'commodity', 'forex']);

/** `/v5/market/instruments-info`. */
export function parseBybitSymbols(raw: unknown, perp = false): SourceSymbol[] {
  const res = checkEnvelope(raw);
  if (!Array.isArray(res.list)) throw new DataError('Unexpected response from Bybit');
  const out: SourceSymbol[] = [];
  for (const it of res.list) {
    if (!isObj(it) || typeof it.symbol !== 'string' || it.status !== 'Trading') continue;
    if (perp && it.contractType !== 'LinearPerpetual') continue;
    const base = String(it.baseCoin ?? '');
    const quote = String(it.quoteCoin ?? '');
    const tick = stepText(isObj(it.priceFilter) ? it.priceFilter.tickSize : undefined);
    const title = REAL.has(String(it.symbolType))
      ? marketName(base)
      : it.symbolType === 'xstocks' // tokens of stocks: NVDAX
        ? marketName(base.replace(/X$/, ''))
        : undefined;
    out.push(sourceSymbol('bybit', it.symbol, base, quote, perp, tick, title));
  }
  return out;
}

export class BybitProvider implements DataProvider {
  readonly id = 'bybit-rest';
  readonly label = 'Bybit (public REST)';
  constructor(private readonly o: ExchangeOptions = {}) {}

  async getKlines({
    symbol,
    timeframe,
    limit = 500,
    before,
    signal,
  }: KlinesRequest): Promise<KlinesResult> {
    const interval = BYBIT_INTERVALS[timeframe];
    if (!interval) throw new DataError(`Bybit has no ${timeframe} bars`);
    let end = before !== undefined ? before - 1 : undefined;
    let all: Candle[] = [];
    // Paginate backwards: each page ends just before the oldest bar of the previous one.
    while (all.length < limit) {
      const n = Math.min(PAGE, limit - all.length);
      const url =
        `${REST}/v5/market/kline?category=${category(this.o.perp)}&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${n}` +
        (end !== undefined ? `&end=${end}` : '');
      const page = parseBybitKlines(
        await fetchJson(url, {
          label: 'Bybit',
          signal,
          fetchImpl: this.o.fetchImpl,
          sleepImpl: this.o.sleepImpl,
          minGapMs: this.o.minGapMs,
        }),
      );
      if (page.length === 0) break;
      all = sortDedupe([...page, ...all]);
      end = page[0]!.time - 1;
      if (page.length < n) break; // reached the start of the market
    }
    return { candles: all.slice(-limit), source: this.label, synthetic: false };
  }
}

/** Bybit WS `kline.<interval>.<symbol>` message. Returns null for acks, pongs and other topics. */
export function parseBybitKlineMessage(
  raw: unknown,
): { symbol: string; candle: Candle; closed: boolean }[] {
  if (!isObj(raw) || typeof raw.topic !== 'string' || !raw.topic.startsWith('kline.')) return [];
  const symbol = raw.topic.split('.')[2] ?? '';
  if (!Array.isArray(raw.data)) return [];
  const out: { symbol: string; candle: Candle; closed: boolean }[] = [];
  for (const k of raw.data) {
    if (!isObj(k)) continue;
    const candle: Candle = {
      time: toNum(k.start),
      open: toNum(k.open),
      high: toNum(k.high),
      low: toNum(k.low),
      close: toNum(k.close),
      volume: toNum(k.volume),
    };
    if (finiteCandle(candle)) out.push({ symbol, candle, closed: k.confirm === true });
  }
  return out;
}

/** Bybit WS `tickers.<symbol>` message (24h stats; `price24hPcnt` is a fraction). */
export function parseBybitTicker(raw: unknown): Ticker | null {
  if (!isObj(raw) || typeof raw.topic !== 'string' || !raw.topic.startsWith('tickers.'))
    return null;
  const d = raw.data;
  if (!isObj(d) || typeof d.symbol !== 'string') return null;
  const last = toNum(d.lastPrice);
  const t: Ticker = {
    symbol: d.symbol,
    last,
    open: toNum(d.prevPrice24h),
    high: toNum(d.highPrice24h),
    low: toNum(d.lowPrice24h),
    changePct: toNum(d.price24hPcnt) * 100,
    quoteVolume: toNum(d.turnover24h),
  };
  return [t.last, t.open, t.high, t.low, t.changePct, t.quoteVolume].every(Number.isFinite)
    ? t
    : null;
}

export class BybitStream implements StreamingProvider {
  readonly id = 'bybit-ws';
  private readonly Impl: typeof WebSocket;
  constructor(private readonly o: ExchangeOptions & { url?: string } = {}) {
    this.Impl = o.WebSocketImpl ?? WebSocket;
  }

  private open(args: string[], onMessage: (d: unknown) => void, status: (s: StreamStatus) => void) {
    return new ReconnectingSocket(
      this.o.url ?? `${WS}/${category(this.o.perp)}`,
      this.Impl,
      onMessage,
      status,
      {
        // Bybit spot allows at most 10 topics per subscribe request.
        onOpen: (send) => chunk(args, 10).forEach((a) => send({ op: 'subscribe', args: a })),
        pingMs: 20_000,
        ping: { op: 'ping' },
      },
    );
  }

  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers): () => void {
    const interval = BYBIT_INTERVALS[tf];
    const sym = symbol.toUpperCase();
    if (!interval) {
      h.onStatus?.('offline');
      return () => {};
    }
    const sock = this.open(
      [`kline.${interval}.${sym}`],
      (data) => {
        for (const k of parseBybitKlineMessage(data))
          if (k.symbol === sym) h.onBar(k.candle, k.closed);
      },
      (s) => h.onStatus?.(s),
    );
    return () => sock.close();
  }

  subscribeTickers(
    symbols: string[],
    onTick: (t: Ticker) => void,
    onStatus?: (s: StreamStatus) => void,
  ): () => void {
    const uniq = [...new Set(symbols.map((s) => s.toUpperCase()))].filter((s) =>
      /^[A-Z0-9]{2,20}$/.test(s),
    );
    if (uniq.length === 0) return () => {};
    // Futures send the whole ticker once and then only the fields that changed.
    const seen = new Map<string, Record<string, unknown>>();
    const sock = this.open(
      uniq.map((s) => `tickers.${s}`),
      (raw) => {
        let data = raw;
        if (this.o.perp && isObj(raw) && typeof raw.topic === 'string' && isObj(raw.data)) {
          const all = { ...(raw.type === 'delta' ? seen.get(raw.topic) : null), ...raw.data };
          seen.set(raw.topic, all);
          data = { ...raw, data: all };
        }
        const t = parseBybitTicker(data);
        if (t) onTick(t);
      },
      (s) => onStatus?.(s),
    );
    return () => sock.close();
  }
}

export async function fetchBybitSymbols(
  o: ExchangeOptions & { signal?: AbortSignal } = {},
): Promise<SourceSymbol[]> {
  const url = `${REST}/v5/market/instruments-info?category=${category(o.perp)}${o.perp ? '&limit=1000' : ''}`;
  return parseBybitSymbols(
    await fetchJson(url, {
      label: 'Bybit',
      signal: o.signal,
      fetchImpl: o.fetchImpl,
      sleepImpl: o.sleepImpl,
    }),
    o.perp,
  );
}
