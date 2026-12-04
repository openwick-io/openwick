import type { Candle } from '@openwick/chart';
import type { Timeframe } from './types';
import {
  nextBackoff,
  parseKlineMessage,
  parseMiniTicker,
  type KlineHandlers,
  type StreamStatus,
  type StreamingProvider,
  type Ticker,
} from './stream';

const DEFAULT_URL = 'wss://stream.binance.com:9443';
/** Binance sends kline updates roughly every 2 s; a minute of silence means a dead socket. */
const STALE_MS = 60_000;

export interface BinanceStreamOptions {
  /** Base WebSocket URL without path (default `wss://stream.binance.com:9443`). */
  url?: string;
  WebSocketImpl?: typeof WebSocket;
}

/**
 * One logical stream on top of WebSocket: reconnects with exponential backoff, resets the
 * attempt counter after a message arrives, reconnects when no message was seen for 60 s, pauses
 * while the browser reports offline, and never reconnects after `close()`.
 */
class ReconnectingSocket {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private stopped = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onOffline = () => {
    this.status('offline');
    this.dropSocket();
    this.clearRetry();
  };
  private readonly onOnline = () => {
    if (this.stopped) return;
    this.attempt = 0;
    this.clearRetry();
    this.connect('reconnecting');
  };

  constructor(
    private readonly url: string,
    private readonly Impl: typeof WebSocket,
    private readonly onMessage: (data: unknown) => void,
    private readonly status: (s: StreamStatus) => void,
  ) {
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', this.onOffline);
      window.addEventListener('online', this.onOnline);
    }
    this.connect('connecting');
  }

  close(): void {
    this.stopped = true;
    this.clearRetry();
    this.clearStale();
    this.dropSocket();
    if (typeof window !== 'undefined') {
      window.removeEventListener('offline', this.onOffline);
      window.removeEventListener('online', this.onOnline);
    }
  }

  private connect(state: 'connecting' | 'reconnecting'): void {
    if (this.stopped) return;
    this.dropSocket();
    this.status(state);
    let ws: WebSocket;
    try {
      ws = new this.Impl(this.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.status('live');
      this.armStale();
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.armStale();
      let data: unknown;
      try {
        data = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      } catch {
        return;
      }
      this.onMessage(data);
    };
    ws.onerror = () => {
      /* onclose follows and handles the retry */
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearStale();
      this.scheduleRetry();
    };
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retryTimer) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.status('offline');
      return; // the `online` event reconnects
    }
    this.status('reconnecting');
    const delay = nextBackoff(this.attempt++);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect('reconnecting');
    }, delay);
  }

  private armStale(): void {
    this.clearStale();
    this.staleTimer = setTimeout(() => {
      this.staleTimer = null;
      if (this.stopped) return;
      this.dropSocket();
      this.scheduleRetry();
    }, STALE_MS);
  }

  private clearStale(): void {
    if (this.staleTimer) clearTimeout(this.staleTimer);
    this.staleTimer = null;
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private dropSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  }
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
