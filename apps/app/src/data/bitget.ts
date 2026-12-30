import type { Candle } from '@openwick/chart';
import {
  chunk,
  finiteCandle,
  isObj,
  sourceSymbol,
  stepOf,
  stepText,
  toNum,
  type ExchangeOptions,
  type SourceSymbol,
} from './exchange-common';
import { fetchJson, sortDedupe } from './http';
import { marketName } from './market-names';
import { pollBars } from './poll';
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

const REST = 'https://api.bitget.com/api/v3/market';
const WS = 'wss://ws.bitget.com/v3/ws/public';
/** The newest bars come 1000 at a time, older ones 100. */
const PAGE = 1000;
const OLD_PAGE = 100;
/** No answer covers more than 90 days, whatever the bar size (months excepted). */
const MAX_SPAN = 90 * TIMEFRAME_MS['1d'];

/** Bar sizes that are streamed. */
const STREAMED: Partial<Record<Timeframe, string>> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '2h': '2H',
  '4h': '4H',
};
/** The plain `1D` and so on start at 16:00 UTC. Everyone else, TradingView too, starts at midnight UTC. */
export const BITGET_INTERVALS: Partial<Record<Timeframe, string>> = {
  ...STREAMED,
  '6h': '6Hutc',
  '12h': '12Hutc',
  '1d': '1Dutc',
  '3d': '3Dutc',
  '1w': '1Wutc',
  '1M': '1Mutc',
};

const category = (perp?: boolean) => (perp ? 'USDT-FUTURES' : 'SPOT');

function envelope(raw: unknown): unknown[] {
  if (!isObj(raw)) throw new DataError('Unexpected response from Bitget');
  if (raw.code !== '00000') throw new DataError(`Bitget: ${String(raw.msg ?? 'request failed')}`);
  return Array.isArray(raw.data) ? raw.data : [];
}

/** `[start(ms), open, high, low, close, volume, turnover]` as text. */
export function parseBitgetKlines(raw: unknown): Candle[] {
  const out = envelope(raw).map((row): Candle => {
    if (!Array.isArray(row) || row.length < 6) throw new DataError('Malformed Bitget candle');
    const [time, open, high, low, close, volume] = row.map(toNum) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return { time, open, high, low, close, volume };
  });
  if (!out.every(finiteCandle)) throw new DataError('Non-numeric Bitget candle');
  return sortDedupe(out);
}

export function parseBitgetSymbols(raw: unknown, perp: boolean): SourceSymbol[] {
  return envelope(raw)
    .filter(isObj)
    .filter((s) => s.status === 'online' && (!perp || s.type === 'perpetual'))
    .map((s) =>
      sourceSymbol(
        'bitget',
        String(s.symbol),
        String(s.baseCoin),
        String(s.quoteCoin),
        perp,
        stepText(s.priceMultiplier) ?? stepOf(s.pricePrecision),
        // Tokens of stocks are called rTSLA.
        s.instrumentType && s.instrumentType !== 'crypto'
          ? marketName(String(s.baseCoin).replace(/^r(?=[A-Z])/, ''), s.fullName)
          : undefined,
      ),
    );
}

export class BitgetProvider implements DataProvider {
  readonly id = 'bitget-rest';
  readonly label = 'Bitget (public REST)';
  constructor(private readonly o: ExchangeOptions = {}) {}

  async getKlines(req: KlinesRequest): Promise<KlinesResult> {
    const { symbol, timeframe, limit = 500, before, signal } = req;
    const interval = BITGET_INTERVALS[timeframe];
    if (!interval) throw new DataError(`Bitget has no ${timeframe} bars`);
    const page = async (path: string, n: number, end?: number) =>
      parseBitgetKlines(
        await fetchJson(
          `${REST}/${path}?category=${category(this.o.perp)}&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${n}` +
            (end === undefined ? '' : `&endTime=${end}`),
          {
            label: 'Bitget',
            signal,
            fetchImpl: this.o.fetchImpl,
            sleepImpl: this.o.sleepImpl,
            minGapMs: this.o.minGapMs ?? 80,
          },
        ),
      ).filter((c) => end === undefined || c.time < end);

    let all = await page('candles', Math.min(PAGE, limit), before);
    let end = all[0]?.time ?? before;
    // Older bars come in windows, side by side: one after the other a daily chart takes five seconds.
    const step = TIMEFRAME_MS[timeframe];
    const bars = timeframe === '1M' ? OLD_PAGE : Math.min(OLD_PAGE, Math.floor(MAX_SPAN / step));
    while (end !== undefined && all.length < limit) {
      const windows = timeframe === '1M' ? 1 : Math.min(10, Math.ceil((limit - all.length) / bars));
      const from = end;
      const got = await Promise.all(
        Array.from({ length: windows }, (_, i) =>
          page('history-candles', bars, from - i * bars * step),
        ),
      );
      all = sortDedupe([...got.flat(), ...all]);
      if (got.at(-1)!.length === 0) break; // the start of the market
      end = all[0]!.time;
    }
    return { candles: all.slice(-limit), source: this.label, synthetic: false };
  }
}

export function parseBitgetKlineMessage(raw: unknown): { symbol: string; candle: Candle }[] {
  if (!isObj(raw) || !isObj(raw.arg) || raw.arg.topic !== 'kline' || !Array.isArray(raw.data))
    return [];
  const symbol = String(raw.arg.symbol);
  return raw.data
    .filter(isObj)
    .map((k) => ({
      symbol,
      candle: {
        time: toNum(k.start),
        open: toNum(k.open),
        high: toNum(k.high),
        low: toNum(k.low),
        close: toNum(k.close),
        volume: toNum(k.volume),
      },
    }))
    .filter((k) => finiteCandle(k.candle))
    .sort((a, b) => a.candle.time - b.candle.time);
}

export function parseBitgetTicker(raw: unknown): Ticker | null {
  if (!isObj(raw) || !isObj(raw.arg) || raw.arg.topic !== 'ticker' || !Array.isArray(raw.data))
    return null;
  const d: unknown = raw.data[0];
  if (!isObj(d)) return null;
  const t = {
    last: toNum(d.lastPrice),
    open: toNum(d.openPrice24h),
    high: toNum(d.highPrice24h),
    low: toNum(d.lowPrice24h),
    changePct: toNum(d.price24hPcnt) * 100,
    quoteVolume: toNum(d.turnover24h),
  };
  return Object.values(t).every(Number.isFinite) ? { symbol: String(raw.arg.symbol), ...t } : null;
}

export class BitgetStream implements StreamingProvider {
  readonly id = 'bitget-ws';
  private readonly rest: BitgetProvider;
  constructor(private readonly o: ExchangeOptions & { url?: string } = {}) {
    this.rest = new BitgetProvider(o);
  }

  private open(
    args: Record<string, string>[],
    onMessage: (d: unknown) => void,
    status: (s: StreamStatus) => void,
  ) {
    const instType = category(this.o.perp).toLowerCase();
    const all = args.map((a) => ({ instType, ...a }));
    return new ReconnectingSocket(
      this.o.url ?? WS,
      this.o.WebSocketImpl ?? WebSocket,
      onMessage,
      status,
      {
        onOpen: (send) => chunk(all, 30).forEach((a) => send({ op: 'subscribe', args: a })),
        pingMs: 25_000,
        ping: 'ping',
      },
    );
  }

  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers): () => void {
    const sym = symbol.toUpperCase();
    const interval = STREAMED[tf];
    if (!interval) {
      if (!BITGET_INTERVALS[tf]) {
        h.onStatus?.('offline');
        return () => {};
      }
      return pollBars(
        {
          load: async (signal) =>
            (await this.rest.getKlines({ symbol: sym, timeframe: tf, limit: 2, signal })).candles,
          prices: (on, status) => this.subscribeTickers([sym], (t) => on(t.last), status),
        },
        h,
      );
    }
    const sock = this.open(
      [{ topic: 'kline', symbol: sym, interval }],
      (d) => {
        // The first message holds many old bars, the chart has them already.
        for (const k of parseBitgetKlineMessage(d).slice(-2))
          if (k.symbol === sym) h.onBar(k.candle, false);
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
      uniq.map((symbol) => ({ topic: 'ticker', symbol })),
      (d) => {
        const t = parseBitgetTicker(d);
        if (t) onTick(t);
      },
      (s) => onStatus?.(s),
    );
    return () => sock.close();
  }
}

export async function fetchBitgetSymbols(
  o: ExchangeOptions & { signal?: AbortSignal } = {},
): Promise<SourceSymbol[]> {
  return parseBitgetSymbols(
    await fetchJson(`${REST}/instruments?category=${category(o.perp)}`, {
      label: 'Bitget',
      signal: o.signal,
      fetchImpl: o.fetchImpl,
      sleepImpl: o.sleepImpl,
    }),
    o.perp === true,
  );
}
