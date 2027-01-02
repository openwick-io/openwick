import type { Candle } from '@openwick/chart';
import {
  BinanceRestProvider,
  fetchBinancePerps,
  fetchBinanceSpot,
  fetchBinanceTick,
} from './binance';
import { BINANCE_PERP_WS, BinanceStream } from './binance-ws';
import { BitgetProvider, BitgetStream, fetchBitgetSymbols } from './bitget';
import { BitunixProvider, BitunixStream, fetchBitunixSymbols } from './bitunix';
import { BybitProvider, BybitStream, fetchBybitSymbols } from './bybit';
import { CoinbaseProvider, CoinbaseStream, fetchCoinbaseSymbols } from './coinbase';
import { CsvProvider, listCsvMeta } from './csv-store';
import { DemoProvider } from './demo';
import { derivedKlines, derivedStream } from './derived';
import { DemoStream } from './demo-stream';
import { sourceSymbol, type SourceSymbol } from './exchange-common';
import { HyperliquidProvider, HyperliquidStream, fetchHyperliquidSymbols } from './hyperliquid';
import { KrakenProvider, KrakenStream, fetchKrakenSymbols } from './kraken';
import {
  PERP,
  SOURCES,
  SOURCE_IDS,
  baseTimeframe,
  isPerp,
  isValidSymbolPart,
  makeSymbolId,
  olderBars,
  parseSymbolId,
  withoutPerp,
  type SourceId,
} from './sources';
import type { KlineHandlers, StreamStatus, StreamingProvider, Ticker } from './stream';
import { CURATED_SYMBOLS } from './symbols';
import { TauriProvider, isTauri } from './tauri';
import type { DataProvider, KlinesRequest, KlinesResult, Timeframe } from './types';

/**
 * Per-symbol routing: every symbol is a `source:SYMBOL` id (a bare symbol is Binance). The
 * routers below look at the prefix and hand the raw symbol to that source's provider/stream, so
 * the chart code only ever deals with ids. `.P` at the end of the symbol picks the perpetual futures of the source;
 * providers and streams never see that mark.
 */

type Exchange = Exclude<SourceId, 'csv'>;

class RoutingProvider implements DataProvider {
  readonly id = 'router';
  readonly label = 'Data sources';
  constructor(
    private readonly pick: (source: SourceId, perp: boolean) => DataProvider,
    /** Demo prices exist for every bar size. */
    private readonly demo = false,
  ) {}
  getKlines(req: KlinesRequest): Promise<KlinesResult> {
    const base = this.demo ? null : baseTimeframe(req.symbol, req.timeframe);
    if (base) return derivedKlines(this, req, base, olderBars(req.symbol));
    const { source, symbol } = parseSymbolId(req.symbol);
    if (source === 'csv') return this.pick(source, false).getKlines({ ...req, symbol });
    const perp = isPerp(symbol);
    return this.pick(source, perp).getKlines({ ...req, symbol: withoutPerp(symbol) });
  }
}

function provider(source: SourceId, perp: boolean): DataProvider {
  switch (source) {
    case 'binance':
      return isTauri() && !perp ? new TauriProvider() : new BinanceRestProvider(perp);
    case 'bitget':
      return new BitgetProvider({ perp });
    case 'bitunix':
      return new BitunixProvider();
    case 'bybit':
      return new BybitProvider({ perp });
    case 'coinbase':
      return new CoinbaseProvider();
    case 'hyperliquid':
      return new HyperliquidProvider();
    case 'kraken':
      return new KrakenProvider({ perp });
    case 'csv':
      return new CsvProvider();
  }
}

/** Real data: Binance spot via Rust inside Tauri, otherwise public REST. */
export function createPrimaryProvider(): DataProvider {
  const made = new Map<string, DataProvider>();
  return new RoutingProvider((source, perp) => {
    const key = `${source}${perp ? PERP : ''}`;
    const p = made.get(key) ?? provider(source, perp);
    made.set(key, p);
    return p;
  });
}

/** Offline demo data for exchange symbols; imported datasets are real and always served as is. */
export function createFallbackProvider(): DataProvider {
  const demo = new DemoProvider();
  const csv = new CsvProvider();
  return new RoutingProvider((s) => (s === 'csv' ? csv : demo), true);
}

const noopStream = (h: KlineHandlers) => {
  h.onStatus?.('offline');
  return () => {};
};

function liveStream(source: Exchange, perp: boolean): StreamingProvider {
  switch (source) {
    case 'binance':
      return new BinanceStream(perp ? { url: BINANCE_PERP_WS } : {});
    case 'bitget':
      return new BitgetStream({ perp });
    case 'bitunix':
      return new BitunixStream();
    case 'bybit':
      return new BybitStream({ perp });
    case 'coinbase':
      return new CoinbaseStream();
    case 'hyperliquid':
      return new HyperliquidStream();
    case 'kraken':
      return new KrakenStream({ perp });
  }
}

class RoutingStream implements StreamingProvider {
  readonly id = 'router';
  private readonly cache = new Map<string, StreamingProvider>();
  private history: DataProvider | null = null;
  constructor(private readonly demo: boolean) {}

  private stream(source: Exchange, perp: boolean): StreamingProvider {
    const key = `${source}${perp ? PERP : ''}`;
    const s = this.cache.get(key) ?? (this.demo ? new DemoStream() : liveStream(source, perp));
    this.cache.set(key, s);
    return s;
  }

  subscribeKlines(id: string, tf: Timeframe, h: KlineHandlers, seed?: Candle): () => void {
    const { source, symbol } = parseSymbolId(id);
    if (source === 'csv') return noopStream(h);
    const base = this.demo ? null : baseTimeframe(id, tf);
    if (base) {
      this.history ??= createPrimaryProvider();
      const { history } = this;
      const load = async (signal: AbortSignal, limit: number) =>
        (await history.getKlines({ symbol: id, timeframe: base, limit, signal })).candles;
      return derivedStream(this, load, id, tf, base, h);
    }
    return this.stream(source, isPerp(symbol)).subscribeKlines(withoutPerp(symbol), tf, h, seed);
  }

  subscribeTickers(
    ids: string[],
    onTick: (t: Ticker) => void,
    onStatus?: (s: StreamStatus) => void,
  ): () => void {
    // Ticks echo the id exactly as it was requested (`BTCUSDT` or `binance:BTCUSDT`), so callers
    // that stored legacy plain symbols keep matching.
    const groups = new Map<
      string,
      { source: Exchange; perp: boolean; back: Map<string, string> }
    >();
    for (const id of ids) {
      const { source, symbol } = parseSymbolId(id);
      if (source === 'csv') continue;
      const perp = isPerp(symbol);
      const key = `${source}${perp ? PERP : ''}`;
      const g = groups.get(key) ?? { source, perp, back: new Map<string, string>() };
      g.back.set(withoutPerp(symbol).toUpperCase(), id);
      groups.set(key, g);
    }
    const stops = [...groups.values()].map(({ source, perp, back }) =>
      this.stream(source, perp).subscribeTickers(
        [...back.keys()],
        (t) => {
          const id = back.get(t.symbol.toUpperCase());
          if (id) onTick({ ...t, symbol: id });
        },
        onStatus,
      ),
    );
    return () => stops.forEach((s) => s());
  }
}

export function createStreamingProvider(demo: boolean): StreamingProvider {
  return new RoutingStream(demo);
}

// ------------------------------------------------------------------ symbol lists

const LIST_TTL_MS = 3 * 3600_000;
const memory = new Map<SourceId, SourceSymbol[]>();
/** Sources of which only a part could be loaded. */
const partial = new Set<SourceId>();
const cacheKey = (source: SourceId) => `openwick.symbols.v4.${source}`;

/** `[symbol, base, quote, price step, title]`: some exchanges list thousands, and the storage is shared with everything else. */
type Packed = [string, string, string, string?, string?];

function readCached(source: SourceId): SourceSymbol[] | null {
  try {
    for (const v of ['v2', 'v3']) localStorage.removeItem(`openwick.symbols.${v}.${source}`);
    const raw = JSON.parse(localStorage.getItem(cacheKey(source)) ?? 'null') as {
      at: number;
      list: Packed[];
    } | null;
    if (raw && Array.isArray(raw.list) && Date.now() - raw.at < LIST_TTL_MS)
      return raw.list.map(([s, b, q, tick, title]) =>
        named(sourceSymbol(source, withoutPerp(s), b, q, isPerp(s), tick, title)),
      );
  } catch {
    /* ignore */
  }
  return null;
}

/** Sources that work here: some exchanges answer the installed app only. */
export const availableSources = (): SourceId[] =>
  SOURCE_IDS.filter((s) => SOURCES[s].appOnly !== 'all' || isTauri());

const coins = new Map(CURATED_SYMBOLS.map((s) => [makeSymbolId('binance', s.symbol), s.name]));
/** The names of the best known coins. */
const named = (s: SourceSymbol): SourceSymbol => ({ ...s, name: coins.get(s.id) ?? s.name });

export function curatedBinanceSymbols(): SourceSymbol[] {
  return CURATED_SYMBOLS.map((s) => ({
    id: makeSymbolId('binance', s.symbol),
    source: 'binance',
    symbol: s.symbol,
    base: s.base,
    quote: s.quote,
    name: s.name,
  }));
}

export function importedSymbols(): SourceSymbol[] {
  return listCsvMeta().map((m) => ({
    id: makeSymbolId('csv', m.name),
    source: 'csv',
    symbol: m.name,
    base: m.name,
    quote: '',
    name: `${m.bars.toLocaleString('en-US')} bars · ${m.timeframe}`,
  }));
}

/** The best known pairs on top, the rest as Binance sorts them. */
function knownFirst(list: SourceSymbol[]): SourceSymbol[] {
  const by = new Map(list.map((s) => [s.id, s]));
  const top = [...coins.keys()].flatMap((id) => by.get(id) ?? []);
  return [...new Set([...top, ...list])];
}

/** One request per market, so that futures an exchange blocks in some countries do not take spot down with them. */
function symbolRequests(source: Exchange, signal?: AbortSignal): Promise<SourceSymbol[]>[] {
  switch (source) {
    case 'binance':
      return [fetchBinanceSpot({ signal }).then(knownFirst), fetchBinancePerps({ signal })];
    case 'bitget':
      return [fetchBitgetSymbols({ signal }), fetchBitgetSymbols({ signal, perp: true })];
    case 'bitunix':
      return [fetchBitunixSymbols({ signal })];
    case 'bybit':
      return [fetchBybitSymbols({ signal }), fetchBybitSymbols({ signal, perp: true })];
    case 'coinbase':
      return [fetchCoinbaseSymbols({ signal })];
    case 'hyperliquid':
      return [fetchHyperliquidSymbols('', { signal }), fetchHyperliquidSymbols('xyz', { signal })];
    case 'kraken':
      return [
        fetchKrakenSymbols({ signal }),
        ...(isTauri() ? [fetchKrakenSymbols({ signal, perp: true })] : []),
      ];
  }
}

/**
 * Symbols a source offers, fetched once and cached for 3 hours (new listings); imported datasets come from the local index.
 */
export async function listSourceSymbols(
  source: SourceId,
  signal?: AbortSignal,
): Promise<SourceSymbol[]> {
  if (source === 'csv') return importedSymbols();
  const hit = memory.get(source) ?? readCached(source);
  if (hit) {
    memory.set(source, hit);
    return hit;
  }
  const parts = await Promise.allSettled(symbolRequests(source, signal));
  signal?.throwIfAborted();
  const failed = parts.find((p) => p.status === 'rejected');
  if (failed && parts.every((p) => p.status === 'rejected')) throw failed.reason;
  const list = parts
    .flatMap((p) => (p.status === 'fulfilled' ? p.value : []))
    .filter((s) => isValidSymbolPart(source, s.symbol))
    .map(named);
  memory.set(source, list);
  if (failed) {
    partial.add(source);
    return list; // asked again on the next start
  }
  try {
    const packed = list.map((s): Packed =>
      s.title
        ? [s.symbol, s.base, s.quote, s.tick ?? '', s.title]
        : s.tick
          ? [s.symbol, s.base, s.quote, s.tick]
          : [s.symbol, s.base, s.quote],
    );
    localStorage.setItem(cacheKey(source), JSON.stringify({ at: Date.now(), list: packed }));
  } catch {
    /* too big or disabled: memory cache is enough */
  }
  return list;
}

/** What the exchange says a market is when it is no coin; null: nothing. undefined: its list is not on this device. */
export function knownTitle(id: string): string | null | undefined {
  const { source, symbol } = parseSymbolId(id);
  if (source === 'csv') return undefined;
  if (!titles.has(source) || titles.get(source)?.from !== memory.get(source)) {
    const list = memory.get(source) ?? readCached(source);
    if (!list) return undefined;
    memory.set(source, list);
    titles.set(source, { from: list, by: new Map(list.map((s) => [s.symbol, s.title ?? null])) });
  }
  return titles.get(source)?.by.get(symbol);
}
const titles = new Map<SourceId, { from: SourceSymbol[]; by: Map<string, string | null> }>();

/** Whether the loaded list settles that a market does not exist. */
export const listSettles = (id: string): boolean => {
  const { source, symbol } = parseSymbolId(id);
  if (source === 'csv' || !memory.has(source) || partial.has(source)) return false;
  return !(isPerp(symbol) && SOURCES[source].appOnly && !isTauri());
};

/** True only when the exchange's complete list is known and the market is not on it. */
export async function marketMissing(id: string): Promise<boolean> {
  const { source, symbol } = parseSymbolId(id);
  if (source === 'csv') return false;
  const list = await listSourceSymbols(source).catch(() => null);
  return !!list && listSettles(id) && !list.some((s) => s.symbol === symbol);
}

const ticks = new Map<string, string>();

/** The smallest price step of a market at its exchange, or null when the exchange does not say. */
export async function priceStep(id: string): Promise<string | null> {
  const { source, symbol } = parseSymbolId(id);
  if (source === 'csv') return null;
  const key = makeSymbolId(source, symbol);
  const known = ticks.get(key);
  if (known) return known;
  const tick =
    source === 'binance' && !isPerp(symbol) && !memory.has(source)
      ? await fetchBinanceTick(symbol)
      : (await listSourceSymbols(source)).find((s) => s.symbol === symbol)?.tick;
  if (tick) ticks.set(key, tick);
  return tick ?? null;
}
