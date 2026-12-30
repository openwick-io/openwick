import type { Candle } from '@openwick/chart';
import {
  chunk,
  finiteCandle,
  isObj,
  sourceSymbol,
  stepOf,
  toNum,
  type ExchangeOptions,
  type SourceSymbol,
} from './exchange-common';
import { fetchJson, sortDedupe } from './http';
import { bitunixName } from './market-names';
import { nativeFetch } from './native';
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

/** Bitunix futures. The web page may not read its history, so this source only exists in the installed app. */
const REST = 'https://fapi.bitunix.com/api/v1/futures/market';
const WS = 'wss://fapi.bitunix.com/public/';
const PAGE = 200;

const CHANNEL: Partial<Record<Timeframe, string>> = {
  '1m': '1min',
  '3m': '3min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '60min',
  '2h': '2h',
  '4h': '4h',
  '6h': '6h',
  '8h': '8h',
  '12h': '12h',
  '1d': '1day',
  '3d': '3day',
  '1w': '1week',
  '1M': '1month',
};

function envelope(raw: unknown): Record<string, unknown>[] {
  if (!isObj(raw)) throw new DataError('Unexpected response from Bitunix');
  if (raw.code !== 0) throw new DataError(`Bitunix: ${String(raw.msg ?? 'request failed')}`);
  return Array.isArray(raw.data) ? raw.data.filter(isObj) : [];
}

export function parseBitunixKlines(raw: unknown): Candle[] {
  const out = envelope(raw).map((k) => ({
    time: toNum(k.time),
    open: toNum(k.open),
    high: toNum(k.high),
    low: toNum(k.low),
    close: toNum(k.close),
    volume: toNum(k.baseVol),
  }));
  if (!out.every(finiteCandle)) throw new DataError('Non-numeric Bitunix candle');
  return sortDedupe(out);
}

export function parseBitunixSymbols(raw: unknown): SourceSymbol[] {
  return envelope(raw)
    .filter((s) => s.symbolStatus === 'OPEN')
    .map((s) => {
      const symbol = String(s.symbol);
      const quote = String(s.quote);
      // Not its `base`: for 1000PEPEUSDT that says PEPE, but the price is for 1000 of them.
      const base = symbol.endsWith(quote) ? symbol.slice(0, -quote.length) : symbol;
      return sourceSymbol(
        'bitunix',
        symbol,
        base,
        quote,
        true,
        stepOf(s.quotePrecision),
        bitunixName(base),
      );
    });
}

/** When the bar that contains `t` began. The live messages do not say it. Weeks begin on Monday. */
export function barStart(t: number, tf: Timeframe): number {
  if (tf === '1M') {
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  const shift = tf === '1w' ? 4 * TIMEFRAME_MS['1d'] : 0; // 1 January 1970 was a Thursday
  return Math.floor((t - shift) / TIMEFRAME_MS[tf]) * TIMEFRAME_MS[tf] + shift;
}

export class BitunixProvider implements DataProvider {
  readonly id = 'bitunix-rest';
  readonly label = 'Bitunix (public REST)';
  constructor(private readonly o: ExchangeOptions = {}) {}

  async getKlines(req: KlinesRequest): Promise<KlinesResult> {
    const { symbol, timeframe, limit = 500, before, signal } = req;
    if (!CHANNEL[timeframe]) throw new DataError(`Bitunix has no ${timeframe} bars`);
    let all: Candle[] = [];
    let end = before;
    while (all.length < limit) {
      const n = Math.min(PAGE, limit - all.length);
      const url =
        `${REST}/kline?symbol=${encodeURIComponent(symbol)}&interval=${timeframe}&limit=${n}` +
        (end === undefined ? '' : `&endTime=${end}`);
      const got = parseBitunixKlines(
        await fetchJson(url, {
          label: 'Bitunix',
          signal,
          fetchImpl: this.o.fetchImpl ?? nativeFetch,
          sleepImpl: this.o.sleepImpl,
          minGapMs: this.o.minGapMs,
        }),
      ).filter((c) => end === undefined || c.time < end);
      if (got.length === 0) break;
      all = sortDedupe([...got, ...all]);
      end = got[0]!.time;
      if (got.length < n - 1) break;
    }
    return { candles: all.slice(-limit), source: this.label, synthetic: false };
  }
}

export function parseBitunixBar(raw: unknown, tf: Timeframe): Candle | null {
  if (!isObj(raw) || !String(raw.ch).startsWith('market_kline_') || !isObj(raw.data)) return null;
  const d = raw.data;
  const c = {
    time: barStart(toNum(raw.ts), tf),
    open: toNum(d.o),
    high: toNum(d.h),
    low: toNum(d.l),
    close: toNum(d.c),
    volume: toNum(d.b),
  };
  return finiteCandle(c) ? c : null;
}

export function parseBitunixTicker(raw: unknown): Ticker | null {
  if (!isObj(raw) || raw.ch !== 'ticker' || !isObj(raw.data)) return null;
  const d = raw.data;
  const t = {
    last: toNum(d.la),
    open: toNum(d.o),
    high: toNum(d.h),
    low: toNum(d.l),
    changePct: toNum(d.r),
    quoteVolume: toNum(d.q),
  };
  return Object.values(t).every(Number.isFinite) ? { symbol: String(raw.symbol), ...t } : null;
}

export class BitunixStream implements StreamingProvider {
  readonly id = 'bitunix-ws';
  constructor(private readonly o: ExchangeOptions & { url?: string } = {}) {}

  private open(
    args: { symbol: string; ch: string }[],
    onMessage: (d: unknown) => void,
    status: (s: StreamStatus) => void,
  ) {
    return new ReconnectingSocket(
      this.o.url ?? WS,
      this.o.WebSocketImpl ?? WebSocket,
      onMessage,
      status,
      {
        // At most five messages a second.
        onOpen: (send) => chunk(args, 60).forEach((a) => send({ op: 'subscribe', args: a })),
        pingMs: 20_000,
        ping: { op: 'ping', ping: 1 },
      },
    );
  }

  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers): () => void {
    const channel = CHANNEL[tf];
    const sym = symbol.toUpperCase();
    if (!channel) {
      h.onStatus?.('offline');
      return () => {};
    }
    const sock = this.open(
      [{ symbol: sym, ch: `market_kline_${channel}` }],
      (d) => {
        const c = parseBitunixBar(d, tf);
        if (c) h.onBar(c, false);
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
    const uniq = [...new Set(symbols.map((s) => s.toUpperCase()))];
    if (uniq.length === 0) return () => {};
    const sock = this.open(
      uniq.map((symbol) => ({ symbol, ch: 'ticker' })),
      (d) => {
        const t = parseBitunixTicker(d);
        if (t) onTick(t);
      },
      (s) => onStatus?.(s),
    );
    return () => sock.close();
  }
}

export async function fetchBitunixSymbols(
  o: ExchangeOptions & { signal?: AbortSignal } = {},
): Promise<SourceSymbol[]> {
  return parseBitunixSymbols(
    await fetchJson(`${REST}/trading_pairs`, {
      label: 'Bitunix',
      signal: o.signal,
      fetchImpl: o.fetchImpl ?? nativeFetch,
    }),
  );
}
