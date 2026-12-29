import type { Candle } from '@openwick/chart';
import type { Timeframe } from './types';
import { ReconnectingSocket } from './socket';
import {
  parseKlineMessage,
  parseMiniTicker,
  type KlineHandlers,
  type StreamStatus,
  type StreamingProvider,
  type Ticker,
} from './stream';

const DEFAULT_URL = 'wss://stream.binance.com:9443';
/** Futures market data. Without `/market` the server accepts the connection and stays silent. */
export const BINANCE_PERP_WS = 'wss://fstream.binance.com/market';

export interface BinanceStreamOptions {
  /** Base WebSocket URL without path (default `wss://stream.binance.com:9443`). */
  url?: string;
  WebSocketImpl?: typeof WebSocket;
}

/** Binance public market-data WebSocket (no API key). */
export class BinanceStream implements StreamingProvider {
  readonly id = 'binance-ws';
  private readonly url: string;
  private readonly Impl: typeof WebSocket;

  constructor(opts: BinanceStreamOptions = {}) {
    this.url = (opts.url ?? DEFAULT_URL).replace(/\/+$/, '');
    this.Impl = opts.WebSocketImpl ?? WebSocket;
  }

  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers, _seed?: Candle): () => void {
    const sym = symbol.toUpperCase();
    const url = `${this.url}/ws/${sym.toLowerCase()}@kline_${tf}`;
    const sock = new ReconnectingSocket(
      url,
      this.Impl,
      (data) => {
        const k = parseKlineMessage(data);
        if (k && k.symbol.toUpperCase() === sym) h.onBar(k.candle, k.closed);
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
    const uniq = [...new Set(symbols.map((s) => s.toLowerCase()))].filter((s) =>
      /^[a-z0-9]{2,20}$/.test(s),
    );
    if (uniq.length === 0) return () => {};
    const url = `${this.url}/stream?streams=${uniq.map((s) => `${s}@miniTicker`).join('/')}`;
    const sock = new ReconnectingSocket(
      url,
      this.Impl,
      (data) => {
        for (const t of parseMiniTicker(data)) onTick(t);
      },
      (s) => onStatus?.(s),
    );
    return () => sock.close();
  }
}
