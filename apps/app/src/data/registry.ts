import type { Candle } from '@openwick/chart';
import { BinanceRestProvider } from './binance';
import { BinanceStream } from './binance-ws';
import { BybitProvider, BybitStream, fetchBybitSymbols } from './bybit';
import { CoinbaseProvider, CoinbaseStream, fetchCoinbaseSymbols } from './coinbase';
import { CsvProvider, listCsvMeta } from './csv-store';
import { DemoProvider } from './demo';
import { DemoStream } from './demo-stream';
import type { SourceSymbol } from './exchange-common';
import { KrakenProvider, KrakenStream, fetchKrakenSymbols } from './kraken';
import { makeSymbolId, parseSymbolId, type SourceId } from './sources';
import type { KlineHandlers, StreamStatus, StreamingProvider, Ticker } from './stream';
import { CURATED_SYMBOLS } from './symbols';
import { TauriProvider, isTauri } from './tauri';
import type { DataProvider, KlinesRequest, KlinesResult, Timeframe } from './types';

/**
 * Per-symbol routing: every symbol is a `source:SYMBOL` id (a bare symbol is Binance). The
 * routers below look at the prefix and hand the raw symbol to that source's provider/stream, so
 * the chart code only ever deals with ids.
 */

class RoutingProvider implements DataProvider {
  readonly id = 'router';
  readonly label = 'Data sources';
  constructor(private readonly pick: (source: SourceId) => DataProvider) {}
  getKlines(req: KlinesRequest): Promise<KlinesResult> {
    const { source, symbol } = parseSymbolId(req.symbol);
    return this.pick(source).getKlines({ ...req, symbol });
  }
}

/** Real data: Binance via Rust inside Tauri, otherwise public REST from the browser. */
export function createPrimaryProvider(): DataProvider {
  const binance: DataProvider = isTauri() ? new TauriProvider() : new BinanceRestProvider();
  const others: Record<Exclude<SourceId, 'binance'>, DataProvider> = {
    bybit: new BybitProvider(),
    coinbase: new CoinbaseProvider(),
    kraken: new KrakenProvider(),
    csv: new CsvProvider(),
  };
  return new RoutingProvider((s) => (s === 'binance' ? binance : others[s]));
}

/** Offline demo data for exchange symbols; imported datasets are real and always served as is. */
export function createFallbackProvider(): DataProvider {
  const demo = new DemoProvider();
  const csv = new CsvProvider();
  return new RoutingProvider((s) => (s === 'csv' ? csv : demo));
}

const noopStream = (h: KlineHandlers) => {
  h.onStatus?.('offline');
  return () => {};
};

class RoutingStream implements StreamingProvider {
  readonly id = 'router';
  private readonly cache = new Map<string, StreamingProvider>();
  constructor(private readonly demo: boolean) {}

  private stream(source: Exclude<SourceId, 'csv'>): StreamingProvider {
    let s = this.cache.get(source);
    if (!s) {
      s = this.demo
        ? new DemoStream()
        : source === 'binance'
          ? new BinanceStream()
          : source === 'bybit'
            ? new BybitStream()
            : source === 'coinbase'
              ? new CoinbaseStream()
              : new KrakenStream();
      this.cache.set(source, s);
    }
    return s;
  }

  subscribeKlines(id: string, tf: Timeframe, h: KlineHandlers, seed?: Candle): () => void {
    const { source, symbol } = parseSymbolId(id);
    if (source === 'csv') return noopStream(h);
    return this.stream(source).subscribeKlines(symbol, tf, h, seed);
  }

  subscribeTickers(
    ids: string[],
    onTick: (t: Ticker) => void,
    onStatus?: (s: StreamStatus) => void,
  ): () => void {
    // Ticks echo the id exactly as it was requested (`BTCUSDT` or `binance:BTCUSDT`), so callers
    // that stored legacy plain symbols keep matching.
    const groups = new Map<Exclude<SourceId, 'csv'>, Map<string, string>>();
    for (const id of ids) {
      const { source, symbol } = parseSymbolId(id);
      if (source === 'csv') continue;
      const g = groups.get(source) ?? new Map<string, string>();
      g.set(symbol.toUpperCase(), id);
      groups.set(source, g);
    }
    const stops = [...groups].map(([source, back]) =>
      this.stream(source).subscribeTickers(
        [...back.keys()],
        (t) =>
          onTick({
            ...t,
            symbol: back.get(t.symbol.toUpperCase()) ?? makeSymbolId(source, t.symbol),
          }),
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

const LIST_TTL_MS = 12 * 3600_000;
const memory = new Map<SourceId, SourceSymbol[]>();

function readCached(source: SourceId): SourceSymbol[] | null {
  try {
    const raw = JSON.parse(localStorage.getItem(`openwick.symbols.${source}.v1`) ?? 'null') as {
      at: number;
      list: SourceSymbol[];
    } | null;
    if (raw && Array.isArray(raw.list) && Date.now() - raw.at < LIST_TTL_MS) return raw.list;
  } catch {
    /* ignore */
  }
  return null;
}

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

/**
 * Symbols a source offers. Binance is a curated list (any other pair can still be typed),
 * imported datasets come from the local index, the other exchanges are fetched once and cached
 * for 12 hours.
 */
export async function listSourceSymbols(
  source: SourceId,
  signal?: AbortSignal,
): Promise<SourceSymbol[]> {
  if (source === 'binance') return curatedBinanceSymbols();
  if (source === 'csv') return importedSymbols();
  const hit = memory.get(source) ?? readCached(source);
  if (hit) {
    memory.set(source, hit);
    return hit;
  }
  const list =
    source === 'bybit'
      ? await fetchBybitSymbols({ signal })
      : source === 'coinbase'
        ? await fetchCoinbaseSymbols({ signal })
        : await fetchKrakenSymbols({ signal });
  memory.set(source, list);
  try {
    localStorage.setItem(`openwick.symbols.${source}.v1`, JSON.stringify({ at: Date.now(), list }));
  } catch {
    /* too big or disabled: memory cache is enough */
  }
  return list;
}
