import type { Candle } from '@openwick/chart';
import { fetchJson, sortDedupe } from './http';
import { marketName } from './market-names';
import {
  finiteCandle,
  isObj,
  sourceSymbol,
  stepOf,
  stepText,
  toNum,
  type ExchangeOptions,
  type SourceSymbol,
  type TfMap,
} from './exchange-common';
import { nativeFetch } from './native';
import { ReconnectingSocket } from './socket';
import type { KlineHandlers, StreamStatus, StreamingProvider, Ticker } from './stream';
import {
  DataError,
  type DataProvider,
  type KlinesRequest,
  type KlinesResult,
  type Timeframe,
} from './types';

const REST = 'https://api.kraken.com/0/public';
const WS = 'wss://ws.kraken.com/v2';
const PERP_REST = 'https://futures.kraken.com';
const PERP_WS = 'wss://uws.kraken.com/v2/public';
/** `XBTUSD.P` in the app is `PF_XBTUSD` at Kraken. */
const PF = 'PF_';
/** Kraken OHLC answers with the latest 720 bars only; `since` can only move forward. */
export const KRAKEN_MAX_BARS = 720;

/** App timeframe → Kraken interval (minutes). 15d (21600) exists on Kraken but not in the app. */
export const KRAKEN_INTERVALS: TfMap = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
  '1w': 10080,
};

/** REST uses `XBT` / `XDG`, WebSocket v2 uses `BTC` / `DOGE`. */
export function krakenWsSymbol(pair: string, wsname?: string): string {
  const fix = (s: string) => s.replace(/^XBT$/, 'BTC').replace(/^XDG$/, 'DOGE');
  if (wsname?.includes('/')) return wsname.split('/').map(fix).join('/');
  const m = /^(.{2,10}?)(USDT|USDC|USD|EUR|GBP|JPY|CAD|AUD|CHF|XBT|ETH)$/.exec(pair);
  return m ? `${fix(m[1]!)}/${fix(m[2]!)}` : pair;
}
export const krakenFromWsSymbol = (ws: string): string =>
  ws
    .split('/')
    .map((s) => (s === 'BTC' ? 'XBT' : s === 'DOGE' ? 'XDG' : s))
    .join('');

/** `/OHLC`: `result.<pair>` = oldest first `[time(s), o, h, l, c, vwap, volume, count]`. */
export function parseKrakenOhlc(raw: unknown): Candle[] {
  if (!isObj(raw)) throw new DataError('Unexpected response from Kraken');
  if (Array.isArray(raw.error) && raw.error.length)
    throw new DataError(`Kraken: ${raw.error.join(', ')}`);
  if (!isObj(raw.result)) throw new DataError('Unexpected response from Kraken');
  const key = Object.keys(raw.result).find((k) => k !== 'last');
  const rows = key ? raw.result[key] : undefined;
  if (!Array.isArray(rows)) throw new DataError('Unexpected response from Kraken');
  const out: Candle[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) throw new DataError('Malformed Kraken OHLC row');
    const c: Candle = {
      time: toNum(row[0]) * 1000,
      open: toNum(row[1]),
      high: toNum(row[2]),
      low: toNum(row[3]),
      close: toNum(row[4]),
      volume: toNum(row[6]),
    };
    if (!finiteCandle(c)) throw new DataError('Non-numeric Kraken OHLC row');
    out.push(c);
  }
  return sortDedupe(out);
}

/** `/AssetPairs`: online pairs, keyed by `altname` (what the app uses: `XBTUSD`). */
export function parseKrakenPairs(raw: unknown): SourceSymbol[] {
  if (!isObj(raw)) throw new DataError('Unexpected response from Kraken');
  if (Array.isArray(raw.error) && raw.error.length)
    throw new DataError(`Kraken: ${raw.error.join(', ')}`);
  if (!isObj(raw.result)) throw new DataError('Unexpected response from Kraken');
  const out: SourceSymbol[] = [];
  for (const p of Object.values(raw.result)) {
    if (!isObj(p) || typeof p.altname !== 'string' || p.status !== 'online') continue;
    const ws = typeof p.wsname === 'string' ? p.wsname : '';
    const [b, q] = ws.includes('/') ? ws.split('/') : [p.altname, ''];
    const base = (b ?? '').replace(/^XBT$/, 'BTC').replace(/^XDG$/, 'DOGE');
    const quote = (q ?? '').replace(/^XBT$/, 'BTC');
    wsNames.set(p.altname, ws || krakenWsSymbol(p.altname));
    const tick = stepText(p.tick_size) ?? stepOf(p.pair_decimals);
    out.push(sourceSymbol('kraken', p.altname, quote ? base : p.altname, quote, false, tick));
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/** `/derivatives/api/v3/instruments`: perpetuals that count in the base currency. */
export function parseKrakenPerps(raw: unknown): SourceSymbol[] {
  if (!isObj(raw) || !Array.isArray(raw.instruments))
    throw new DataError('Unexpected response from Kraken');
  return raw.instruments
    .filter((i) => isObj(i) && String(i.symbol).startsWith(PF) && i.tradeable === true)
    .map((i) =>
      sourceSymbol(
        'kraken',
        String(i.symbol).slice(3),
        String(i.base),
        String(i.quote),
        true,
        stepText(i.tickSize),
        // Tokens of stocks are called TSLAx.
        ['xStocks', 'Indices', 'Forex'].includes(String(i.category))
          ? marketName(String(i.base).replace(/x$/, ''))
          : undefined,
      ),
    );
}

/** `/api/charts/v1/trade/<symbol>/<interval>`: rows with the time in ms. */
export function parseKrakenCharts(raw: unknown): Candle[] {
  if (!isObj(raw) || !Array.isArray(raw.candles))
    throw new DataError('Unexpected response from Kraken');
  const out = raw.candles.filter(isObj).map((k) => ({
    time: toNum(k.time),
    open: toNum(k.open),
    high: toNum(k.high),
    low: toNum(k.low),
    close: toNum(k.close),
    volume: toNum(k.volume),
  }));
  if (!out.every(finiteCandle)) throw new DataError('Non-numeric Kraken candle');
  return sortDedupe(out);
}

/** altname → wsname, filled when the pair list is loaded. */
const wsNames = new Map<string, string>();
const wsSymbolFor = (alt: string) => krakenWsSymbol(alt, wsNames.get(alt));

export class KrakenProvider implements DataProvider {
  readonly id = 'kraken-rest';
  readonly label = 'Kraken (public REST, last 720 bars)';
  constructor(private readonly o: ExchangeOptions = {}) {}

  async getKlines({
    symbol,
    timeframe,
    limit = 500,
    before,
    signal,
  }: KlinesRequest): Promise<KlinesResult> {
    const interval = KRAKEN_INTERVALS[timeframe];
    if (!interval) throw new DataError(`Kraken has no ${timeframe} bars`);
    if (this.o.perp) {
      const n = Math.min(limit, 2000);
      const to = before === undefined ? '' : `&to=${Math.ceil(before / 1000) - 1}`;
      const raw = await fetchJson(
        `${PERP_REST}/api/charts/v1/trade/${PF}${encodeURIComponent(symbol)}/${timeframe}?count=${n}${to}`,
        { label: 'Kraken', signal, fetchImpl: this.o.fetchImpl ?? nativeFetch },
      );
      const all = parseKrakenCharts(raw).filter((c) => before === undefined || c.time < before);
      return { candles: all.slice(-n), source: 'Kraken Futures (public REST)', synthetic: false };
    }
    const url = `${REST}/OHLC?pair=${encodeURIComponent(symbol)}&interval=${interval}`;
    let candles = parseKrakenOhlc(
      await fetchJson(url, {
        label: 'Kraken',
        signal,
        fetchImpl: this.o.fetchImpl,
        sleepImpl: this.o.sleepImpl,
        minGapMs: this.o.minGapMs ?? 1000,
      }),
    );
    if (before !== undefined) candles = candles.filter((c) => c.time < before);
    return {
      candles: candles.slice(-Math.min(limit, KRAKEN_MAX_BARS)),
      source: this.label,
      synthetic: false,
    };
  }
}

/** Kraken v2 `ohlc` channel data rows (snapshot and update). */
export function parseKrakenOhlcMessage(raw: unknown): { symbol: string; candle: Candle }[] {
  if (!isObj(raw) || raw.channel !== 'ohlc' || !Array.isArray(raw.data)) return [];
  const out: { symbol: string; candle: Candle }[] = [];
  for (const k of raw.data) {
    if (!isObj(k) || typeof k.symbol !== 'string' || typeof k.interval_begin !== 'string') continue;
    // Timestamps carry 9 fractional digits; keep seconds only.
    const time = Date.parse(k.interval_begin.replace(/\.\d+/, ''));
    const candle: Candle = {
      time,
      open: toNum(k.open),
      high: toNum(k.high),
      low: toNum(k.low),
      close: toNum(k.close),
      volume: toNum(k.volume),
    };
    if (finiteCandle(candle)) out.push({ symbol: k.symbol, candle });
  }
  return out.sort((a, b) => a.candle.time - b.candle.time);
}

/** Kraken v2 `ticker` channel rows. */
export function parseKrakenTickerMessage(raw: unknown): Ticker[] {
  if (!isObj(raw) || raw.channel !== 'ticker' || !Array.isArray(raw.data)) return [];
  const out: Ticker[] = [];
  for (const d of raw.data) {
    if (!isObj(d) || typeof d.symbol !== 'string') continue;
    const last = toNum(d.last);
    const change = toNum(d.change);
    const t: Ticker = {
      symbol: d.symbol.startsWith(PF) ? d.symbol.slice(PF.length) : krakenFromWsSymbol(d.symbol),
      last,
      open: last - change,
      high: toNum(d.high),
      low: toNum(d.low),
      changePct: toNum(d.change_pct),
      quoteVolume: toNum(d.volume) * toNum(d.vwap),
    };
    if ([t.last, t.open, t.high, t.low, t.changePct, t.quoteVolume].every(Number.isFinite))
      out.push(t);
  }
  return out;
}

export class KrakenStream implements StreamingProvider {
  readonly id = 'kraken-ws';
  private readonly Impl: typeof WebSocket;
  constructor(private readonly o: ExchangeOptions & { url?: string } = {}) {
    this.Impl = o.WebSocketImpl ?? WebSocket;
  }
  private get url() {
    return this.o.url ?? (this.o.perp ? PERP_WS : WS);
  }
  private name(symbol: string) {
    return this.o.perp ? PF + symbol : wsSymbolFor(symbol);
  }
  private get extra() {
    return this.o.perp ? { asset_class: 'derivatives' } : {};
  }

  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers): () => void {
    const interval = KRAKEN_INTERVALS[tf];
    const alt = symbol.toUpperCase();
    if (!interval) {
      h.onStatus?.('offline');
      return () => {};
    }
    const ws = this.name(alt);
    const sock = new ReconnectingSocket(
      this.url,
      this.Impl,
      (data) => {
        for (const k of parseKrakenOhlcMessage(data)) if (k.symbol === ws) h.onBar(k.candle, false);
      },
      (s) => h.onStatus?.(s),
      {
        onOpen: (send) =>
          send({
            method: 'subscribe',
            params: { channel: 'ohlc', symbol: [ws], interval, ...this.extra },
          }),
        pingMs: 30_000,
        ping: { method: 'ping' },
      },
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
    const sock = new ReconnectingSocket(
      this.url,
      this.Impl,
      (data) => parseKrakenTickerMessage(data).forEach(onTick),
      (s) => onStatus?.(s),
      {
        onOpen: (send) =>
          send({
            method: 'subscribe',
            params: { channel: 'ticker', symbol: uniq.map((s) => this.name(s)), ...this.extra },
          }),
        pingMs: 30_000,
        ping: { method: 'ping' },
      },
    );
    return () => sock.close();
  }
}

export async function fetchKrakenSymbols(
  o: ExchangeOptions & { signal?: AbortSignal } = {},
): Promise<SourceSymbol[]> {
  const get = (url: string, fetchImpl?: typeof fetch) =>
    fetchJson(url, { label: 'Kraken', signal: o.signal, fetchImpl, sleepImpl: o.sleepImpl });
  return o.perp
    ? parseKrakenPerps(
        await get(`${PERP_REST}/derivatives/api/v3/instruments`, o.fetchImpl ?? nativeFetch),
      )
    : parseKrakenPairs(await get(`${REST}/AssetPairs`, o.fetchImpl));
}
