import type { Candle } from '@openwick/chart';
import { fetchJson, sortDedupe } from './http';
import {
  CandleBuilder,
  finiteCandle,
  isObj,
  stepText,
  toNum,
  type ExchangeOptions,
  type SourceSymbol,
  type TfMap,
} from './exchange-common';
import { ReconnectingSocket } from './socket';
import type { KlineHandlers, StreamStatus, StreamingProvider, Ticker } from './stream';
import {
  DataError,
  TIMEFRAME_MS,
  type DataProvider,
  type KlinesRequest,
  type KlinesResult,
  type Timeframe,
} from './types';

const REST = 'https://api.exchange.coinbase.com';
const WS = 'wss://ws-feed.exchange.coinbase.com';
/** Coinbase Exchange returns at most 300 candles per request. */
const PAGE = 300;

/** App timeframe → Coinbase `granularity` seconds. Only these six exist. */
export const COINBASE_GRANULARITY: TfMap = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '6h': 21600,
  '1d': 86400,
};

/** `/products/<id>/candles`: newest first `[time(s), low, high, open, close, volume]`. */
export function parseCoinbaseCandles(raw: unknown): Candle[] {
  if (isObj(raw) && typeof raw.message === 'string')
    throw new DataError(`Coinbase: ${raw.message}`);
  if (!Array.isArray(raw)) throw new DataError('Unexpected response from Coinbase');
  const out: Candle[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6) throw new DataError('Malformed Coinbase candle row');
    const c: Candle = {
      time: toNum(row[0]) * 1000,
      low: toNum(row[1]),
      high: toNum(row[2]),
      open: toNum(row[3]),
      close: toNum(row[4]),
      volume: toNum(row[5]),
    };
    if (!finiteCandle(c)) throw new DataError('Non-numeric Coinbase candle');
    out.push(c);
  }
  return sortDedupe(out);
}

/** `/products`: only online products that are not trading-disabled. */
export function parseCoinbaseProducts(raw: unknown): SourceSymbol[] {
  if (!Array.isArray(raw)) throw new DataError('Unexpected response from Coinbase');
  const out: SourceSymbol[] = [];
  for (const p of raw) {
    if (!isObj(p) || typeof p.id !== 'string') continue;
    if (p.status !== 'online' || p.trading_disabled === true) continue;
    const base = String(p.base_currency ?? '');
    const quote = String(p.quote_currency ?? '');
    out.push({
      id: `coinbase:${p.id}`,
      source: 'coinbase',
      symbol: p.id,
      base,
      quote,
      name: `${base}/${quote}`,
      tick: stepText(p.quote_increment),
    });
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export class CoinbaseProvider implements DataProvider {
  readonly id = 'coinbase-rest';
  readonly label = 'Coinbase Exchange (public REST)';
  constructor(private readonly o: ExchangeOptions = {}) {}

  async getKlines({
    symbol,
    timeframe,
    limit = 500,
    before,
    signal,
  }: KlinesRequest): Promise<KlinesResult> {
    const gran = COINBASE_GRANULARITY[timeframe] as number | undefined;
    if (!gran) throw new DataError(`Coinbase Exchange has no ${timeframe} bars`);
    const span = gran * 1000 * PAGE;
    let end = before ?? Date.now() + gran * 1000;
    let all: Candle[] = [];
    let empty = 0;
    // 300 bars per request, walking backwards window by window. Coinbase omits buckets without
    // trades, so a single empty window is not the end of history; two in a row are.
    while (all.length < limit && empty < 2) {
      const from = end;
      const count = before === undefined ? 1 : Math.min(5, Math.ceil((limit - all.length) / PAGE));
      const pages = await Promise.all(
        Array.from({ length: count }, async (_, i) => {
          const to = from - i * span;
          const url =
            `${REST}/products/${encodeURIComponent(symbol)}/candles?granularity=${gran}` +
            `&start=${new Date(to - span).toISOString()}&end=${new Date(to - 1).toISOString()}`;
          return parseCoinbaseCandles(
            await fetchJson(url, {
              label: 'Coinbase',
              signal,
              fetchImpl: this.o.fetchImpl,
              sleepImpl: this.o.sleepImpl,
              minGapMs: this.o.minGapMs ?? 200,
            }),
          );
        }),
      );
      for (const p of pages) empty = p.length === 0 ? empty + 1 : 0;
      all = sortDedupe([...pages.flat(), ...all]);
      end = from - count * span;
    }
    return { candles: all.slice(-limit), source: this.label, synthetic: false };
  }
}

/** Coinbase `ticker` channel message. */
export function parseCoinbaseTick(
  raw: unknown,
): { product: string; price: number; size: number; time: number; ticker: Ticker } | null {
  if (!isObj(raw) || raw.type !== 'ticker' || typeof raw.product_id !== 'string') return null;
  const price = toNum(raw.price);
  const open = toNum(raw.open_24h);
  const t = typeof raw.time === 'string' ? Date.parse(raw.time) : NaN;
  const size = raw.last_size === undefined ? 0 : toNum(raw.last_size);
  const ticker: Ticker = {
    symbol: raw.product_id,
    last: price,
    open,
    high: toNum(raw.high_24h),
    low: toNum(raw.low_24h),
    changePct: open > 0 ? ((price - open) / open) * 100 : 0,
    quoteVolume: toNum(raw.volume_24h) * price,
  };
  if (![price, size, t].every(Number.isFinite)) return null;
  return { product: raw.product_id, price, size, time: t, ticker };
}

export class CoinbaseStream implements StreamingProvider {
  readonly id = 'coinbase-ws';
  private readonly Impl: typeof WebSocket;
  constructor(private readonly o: ExchangeOptions & { url?: string } = {}) {
    this.Impl = o.WebSocketImpl ?? WebSocket;
  }

  private open(
    products: string[],
    onMessage: (d: unknown) => void,
    status: (s: StreamStatus) => void,
  ) {
    return new ReconnectingSocket(this.o.url ?? WS, this.Impl, onMessage, status, {
      onOpen: (send) => send({ type: 'subscribe', product_ids: products, channels: ['ticker'] }),
    });
  }

  /** The Exchange feed has no kline channel: bars are built from the ticker (every trade). */
  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers, seed?: Candle): () => void {
    const product = symbol.toUpperCase();
    if (!COINBASE_GRANULARITY[tf]) {
      h.onStatus?.('offline');
      return () => {};
    }
    const builder = new CandleBuilder(TIMEFRAME_MS[tf], seed);
    const sock = this.open(
      [product],
      (data) => {
        const t = parseCoinbaseTick(data);
        if (!t || t.product !== product) return;
        builder.sync(h.current?.());
        const r = builder.push(t.price, t.size, t.time);
        if (!r) return;
        if (r.closed) h.onBar(r.closed, true);
        h.onBar(r.bar, false);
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
      /^[A-Z0-9]{1,15}-[A-Z0-9]{1,15}$/.test(s),
    );
    if (uniq.length === 0) return () => {};
    const sock = this.open(
      uniq,
      (data) => {
        const t = parseCoinbaseTick(data);
        if (t) onTick(t.ticker);
      },
      (s) => onStatus?.(s),
    );
    return () => sock.close();
  }
}

export async function fetchCoinbaseSymbols(
  o: ExchangeOptions & { signal?: AbortSignal } = {},
): Promise<SourceSymbol[]> {
  return parseCoinbaseProducts(
    await fetchJson(`${REST}/products`, {
      label: 'Coinbase',
      signal: o.signal,
      fetchImpl: o.fetchImpl,
      sleepImpl: o.sleepImpl,
    }),
  );
}
