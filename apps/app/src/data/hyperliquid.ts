import type { Candle } from '@openwick/chart';
import {
  finiteCandle,
  isObj,
  sourceSymbol,
  stepText,
  toNum,
  type ExchangeOptions,
  type SourceSymbol,
} from './exchange-common';
import { fetchJson, sortDedupe } from './http';
import { marketName } from './market-names';
import { ReconnectingSocket } from './socket';
import { HYPERLIQUID_XYZ } from './sources';
import type { KlineHandlers, StreamStatus, StreamingProvider, Ticker } from './stream';
import {
  DataError,
  TIMEFRAME_MS,
  type DataProvider,
  type KlinesRequest,
  type KlinesResult,
  type Timeframe,
} from './types';

/** Hyperliquid perpetuals: its own markets, mostly coins, and those of `xyz` with indexes, stocks, metals and currencies. */
const REST = 'https://api.hyperliquid.xyz/info';
const WS = 'wss://api.hyperliquid.xyz/ws';
/** It keeps this many bars of each size and no older ones. */
const KEPT = 5000;
/** The longest time without a trade that is filled with flat bars, in bars. */
const MAX_QUIET = 1000;

/** No 1s and 6h there. Its `1M` is 30 days and not a month, so it is left out. */
const INTERVALS: ReadonlySet<Timeframe> = new Set<Timeframe>([
  ...(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w'] as const),
]);

/**
 * `BTC` is `BTCUSDC` here, `kPEPE` (1000 of them) `1000PEPEUSDC` and `xyz:SP500` `XYZ_SP500USDC`. The `XYZ_` has to stay:
 * `STX` is a coin and `xyz:STX` is Seagate.
 */
export function symbolOfCoin(coin: string): string | null {
  const m = /^(xyz:|k)?([A-Z0-9]+)$/.exec(coin);
  if (!m) return null;
  return `${m[1] === 'xyz:' ? HYPERLIQUID_XYZ : m[1] ? '1000' : ''}${m[2]}USDC`;
}
export function coinOfSymbol(symbol: string): string {
  const s = symbol.toUpperCase().replace(/USDC$/, '');
  if (s.startsWith(HYPERLIQUID_XYZ)) return `xyz:${s.slice(HYPERLIQUID_XYZ.length)}`;
  return s.replace(/^1000(?=[A-Z])/, 'k');
}

/** What `xyz` calls differently, or only it has. */
const NAMES: Record<string, string> = {
  ADVANTEST: 'Advantest',
  AMEC: 'AMEC',
  ANDURIL: 'Anduril',
  BB: 'BlackBerry',
  BIRD: 'Allbirds',
  BRENTOIL: 'Crude oil (Brent)',
  CAMBRICON: 'Cambricon',
  COGNITION: 'Cognition',
  CRUSOE: 'Crusoe',
  EUR: 'Euro / US dollar',
  GBP: 'British pound / US dollar',
  GOLD: 'Gold',
  HO: 'Heating oil',
  IBIDEN: 'Ibiden',
  ICE: 'Intercontinental Exchange',
  JIO: 'Jio Platforms',
  JP225: 'Nikkei 225',
  JPY: 'US dollar / Japanese yen',
  KALSHI: 'Kalshi',
  KIOXIA: 'Kioxia',
  KR200: 'KOSPI 200',
  KRAKEN: 'Kraken',
  NIFTY: 'Nifty 50',
  PALLADIUM: 'Palladium',
  PERP: 'Perplexity',
  PLATINUM: 'Platinum',
  POLY: 'Polymarket',
  QNT: 'Quantinuum',
  RAMP: 'Ramp',
  RELIANCE: 'Reliance Industries',
  REVOLUT: 'Revolut',
  SILVER: 'Silver',
  SKHX: 'SK Hynix',
  SMSN: 'Samsung Electronics',
  SOFTBANK: 'SoftBank',
  SSI: 'Safe Superintelligence',
  STRIPE: 'Stripe',
  STX: 'Seagate',
  THINK: 'Thinking Machines',
  U: 'Unity',
  WULF: 'TeraWulf',
  XYZ100: 'Nasdaq-100',
};

/** A price has at most five digits that count and `6 - szDecimals` decimals. Whole numbers are always fine. */
export function hyperliquidTick(price: number, szDecimals: number): string | undefined {
  if (!(price > 0) || !Number.isInteger(szDecimals)) return undefined;
  const digits = Math.min(6 - szDecimals, 4 - Math.floor(Math.log10(price)));
  return stepText(10 ** -Math.max(0, digits));
}

/** The answer to `metaAndAssetCtxs`: the markets, and in the same order their numbers. */
export function parseHyperliquidSymbols(raw: unknown): SourceSymbol[] {
  const [meta, ctxs] = Array.isArray(raw) ? (raw as unknown[]) : [];
  if (!isObj(meta) || !Array.isArray(meta.universe) || !Array.isArray(ctxs))
    throw new DataError('Unexpected response from Hyperliquid');
  return meta.universe
    .map((m: unknown, i) => ({ m, ctx: ctxs[i] as unknown }))
    .flatMap(({ m, ctx }) => {
      if (!isObj(m) || m.isDelisted === true) return [];
      const symbol = symbolOfCoin(String(m.name));
      if (!symbol) return [];
      const xyz = symbol.startsWith(HYPERLIQUID_XYZ);
      const base = symbol.slice(xyz ? HYPERLIQUID_XYZ.length : 0, -'USDC'.length);
      const price = isObj(ctx) ? toNum(ctx.markPx) : NaN;
      // Nothing of `xyz` is a coin, also when the name is new to us.
      const title = xyz ? (NAMES[base] ?? marketName(base, base)) : undefined;
      const tick = hyperliquidTick(price, toNum(m.szDecimals));
      return [sourceSymbol('hyperliquid', symbol, base, 'USDC', true, tick, title)];
    });
}

function toCandle(k: unknown): Candle | null {
  if (!isObj(k)) return null;
  const c = {
    time: toNum(k.t),
    open: toNum(k.o),
    high: toNum(k.h),
    low: toNum(k.l),
    close: toNum(k.c),
    volume: toNum(k.v),
  };
  return finiteCandle(c) ? c : null;
}

export function parseHyperliquidKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) throw new DataError('Unexpected response from Hyperliquid');
  const out = raw.map(toCandle);
  if (!out.every((c) => c !== null)) throw new DataError('Non-numeric Hyperliquid candle');
  return sortDedupe(out);
}

/** From the numbers of a market. It does not send the highest and lowest price of the day. */
export function parseHyperliquidTicker(symbol: string, raw: unknown): Ticker | null {
  if (!isObj(raw) || !isObj(raw.ctx)) return null;
  const last = toNum(raw.ctx.markPx);
  const open = toNum(raw.ctx.prevDayPx);
  const quoteVolume = toNum(raw.ctx.dayNtlVlm);
  if (![last, open, quoteVolume].every(Number.isFinite)) return null;
  const changePct = open > 0 ? ((last - open) / open) * 100 : 0;
  return { symbol, last, open, high: NaN, low: NaN, changePct, quoteVolume };
}

/** Coins that exist for certain. Asking the live feed for the bars of any other one ends the connection of all charts. */
const sure = new Set<string>();

const info = (body: unknown, o: ExchangeOptions & { signal?: AbortSignal }, retries?: number) =>
  fetchJson(REST, {
    label: 'Hyperliquid',
    body,
    retries,
    signal: o.signal,
    fetchImpl: o.fetchImpl,
    sleepImpl: o.sleepImpl,
    minGapMs: o.minGapMs,
  });

/** `dex`: empty for its own markets, or `xyz`. */
export async function fetchHyperliquidSymbols(
  dex: '' | 'xyz',
  o: ExchangeOptions & { signal?: AbortSignal } = {},
): Promise<SourceSymbol[]> {
  const list = parseHyperliquidSymbols(await info({ type: 'metaAndAssetCtxs', dex }, o));
  for (const s of list) sure.add(coinOfSymbol(s.symbol.slice(0, -2)));
  return list;
}

export class HyperliquidProvider implements DataProvider {
  readonly id = 'hyperliquid-rest';
  readonly label = 'Hyperliquid (public REST)';
  constructor(private readonly o: ExchangeOptions = {}) {}

  async getKlines(req: KlinesRequest): Promise<KlinesResult> {
    const { symbol, timeframe, limit = 500, before, signal } = req;
    if (!INTERVALS.has(timeframe)) throw new DataError(`Hyperliquid has no ${timeframe} bars`);
    const coin = coinOfSymbol(symbol);
    const endTime = before === undefined ? Date.now() : before - 1;
    const startTime = Math.max(0, endTime - Math.min(limit, KEPT) * TIMEFRAME_MS[timeframe]);
    // A market that does not exist is answered with an error 500, so it is not asked for again and again.
    const raw = await info(
      { type: 'candleSnapshot', req: { coin, interval: timeframe, startTime, endTime } },
      { ...this.o, signal },
      1,
    );
    const candles = parseHyperliquidKlines(raw)
      .filter((c) => before === undefined || c.time < before)
      .slice(-limit);
    if (candles.length) sure.add(coin);
    return { candles, source: this.label, synthetic: false };
  }
}

interface Sub {
  ask: Record<string, string>;
  listeners: Set<{ data(d: unknown): void; status(s: StreamStatus): void }>;
}

/** One connection for all charts and lists: Hyperliquid allows ten for each address. */
class Hub {
  private readonly subs = new Map<string, Sub>();
  private sock: ReconnectingSocket | null = null;
  private send: ((msg: unknown) => void) | null = null;
  private status: StreamStatus = 'connecting';
  private idle: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private readonly url: string,
    private readonly Impl: () => typeof WebSocket,
  ) {}

  add(ask: Sub['ask'], data: (d: unknown) => void, status: (s: StreamStatus) => void): () => void {
    const key = [ask.type, ask.coin, ask.interval ?? ''].join(' ');
    const listener = { data, status };
    const known = this.subs.get(key);
    if (known) known.listeners.add(listener);
    else {
      this.subs.set(key, { ask, listeners: new Set([listener]) });
      this.send?.({ method: 'subscribe', subscription: ask });
    }
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if (this.sock) status(this.status);
    else this.open();
    return () => {
      const sub = this.subs.get(key);
      if (!sub?.listeners.delete(listener) || sub.listeners.size) return;
      this.subs.delete(key);
      this.send?.({ method: 'unsubscribe', subscription: ask });
      // Another chart often follows at once, and new connections are limited too.
      if (!this.subs.size) this.idle = setTimeout(() => this.close(), 10_000);
    };
  }

  private open(): void {
    this.sock = new ReconnectingSocket(
      this.url,
      this.Impl(),
      (d) => this.take(d),
      (s) => {
        this.status = s;
        if (s !== 'live') this.send = null;
        for (const sub of [...this.subs.values()]) for (const l of [...sub.listeners]) l.status(s);
      },
      {
        onOpen: (send) => {
          this.send = send;
          for (const { ask } of this.subs.values())
            send({ method: 'subscribe', subscription: ask });
        },
        // It hangs up after a minute without a message.
        pingMs: 30_000,
        ping: { method: 'ping' },
      },
    );
  }

  private close(): void {
    this.idle = null;
    this.sock?.close();
    this.sock = null;
    this.send = null;
  }

  private take(raw: unknown): void {
    if (!isObj(raw) || !isObj(raw.data)) return;
    const d = raw.data;
    const key =
      raw.channel === 'candle'
        ? `candle ${String(d.s)} ${String(d.i)}`
        : `${String(raw.channel)} ${String(d.coin)} `;
    for (const l of [...(this.subs.get(key)?.listeners ?? [])]) l.data(d);
  }
}
const shared = new Hub(WS, () => WebSocket);

export class HyperliquidStream implements StreamingProvider {
  readonly id = 'hyperliquid-ws';
  private readonly hub: Hub;
  constructor(private readonly o: ExchangeOptions & { url?: string } = {}) {
    const Impl = o.WebSocketImpl;
    this.hub = Impl ? new Hub(o.url ?? WS, () => Impl) : shared;
  }

  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers): () => void {
    if (!INTERVALS.has(tf)) {
      h.onStatus?.('offline');
      return () => {};
    }
    const coin = coinOfSymbol(symbol);
    const ctrl = new AbortController();
    let off: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const step = TIMEFRAME_MS[tf];
    let last: Candle | undefined;
    let broken = false;
    const start = () => {
      off = this.hub.add(
        { type: 'candle', coin, interval: tf },
        (d) => {
          const c = toCandle(d);
          if (!c) return;
          // Nothing is sent while nobody trades. The history has flat bars for that time, so the live chart gets them too.
          // What a break hid is not known, and read from the history by the chart.
          const before = h.current?.() ?? last;
          if (before && !broken && c.time - before.time <= MAX_QUIET * step)
            for (let time = before.time + step; time < c.time; time += step) {
              const p = before.close;
              h.onBar({ time, open: p, high: p, low: p, close: p, volume: 0 }, false);
            }
          broken = false;
          last = c;
          h.onBar(c, false);
        },
        (s) => {
          if (s === 'reconnecting' || s === 'offline') broken = true;
          h.onStatus?.(s);
        },
      );
    };
    const check = async () => {
      const dex = coin.startsWith('xyz:') ? 'xyz' : '';
      try {
        await fetchHyperliquidSymbols(dex, { ...this.o, signal: ctrl.signal });
      } catch {
        if (!ctrl.signal.aborted) timer = setTimeout(() => void check(), 10_000);
        return;
      }
      if (ctrl.signal.aborted) return;
      if (sure.has(coin)) start();
      else h.onStatus?.('offline');
    };
    if (sure.has(coin)) start();
    else {
      h.onStatus?.('connecting');
      void check();
    }
    return () => {
      ctrl.abort();
      if (timer) clearTimeout(timer);
      off?.();
    };
  }

  subscribeTickers(
    symbols: string[],
    onTick: (t: Ticker) => void,
    onStatus?: (s: StreamStatus) => void,
  ): () => void {
    const stops = [...new Set(symbols.map((s) => s.toUpperCase()))].map((symbol) =>
      this.hub.add(
        { type: 'activeAssetCtx', coin: coinOfSymbol(symbol) },
        (d) => {
          const t = parseHyperliquidTicker(symbol, d);
          if (t) onTick(t);
        },
        (s) => onStatus?.(s),
      ),
    );
    return () => stops.forEach((stop) => stop());
  }
}
