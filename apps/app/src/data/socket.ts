import { nextBackoff, type StreamStatus } from './stream';

/** Binance sends kline updates roughly every 2 s; a minute of silence means a dead socket. */
const STALE_MS = 60_000;
/** Back from the background: a connection this quiet is not trusted, the system may have cut it. */
const WAKE_MS = 10_000;

export interface SocketHooks {
  /** Called on every (re)connect; use `send` to (re)subscribe. */
  onOpen?(send: (msg: unknown) => void): void;
  /** Keep-alive: `ping` is sent every `pingMs` (exchanges that drop idle sockets). */
  pingMs?: number;
  ping?: unknown;
}

/**
 * One logical stream on top of WebSocket: reconnects with exponential backoff, resets the
 * attempt counter after a message arrives, reconnects when no message was seen for 60 s or when the
 * app comes back from the background, pauses
 * while the browser reports offline, and never reconnects after `close()`.
 */
export class ReconnectingSocket {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private heard = Date.now();
  private stopped = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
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

  private readonly onWake = () => {
    if (document.hidden || navigator.onLine === false) return;
    // Without a socket the next try may be half a minute away.
    if (!this.ws || Date.now() - this.heard >= WAKE_MS) this.onOnline();
  };

  constructor(
    private readonly url: string,
    private readonly Impl: typeof WebSocket,
    private readonly onMessage: (data: unknown) => void,
    private readonly status: (s: StreamStatus) => void,
    private readonly hooks: SocketHooks = {},
  ) {
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', this.onOffline);
      window.addEventListener('online', this.onOnline);
      document.addEventListener('visibilitychange', this.onWake);
    }
    this.connect('connecting');
  }

  close(): void {
    this.stopped = true;
    this.clearRetry();
    this.clearStale();
    this.clearPing();
    this.dropSocket();
    if (typeof window !== 'undefined') {
      window.removeEventListener('offline', this.onOffline);
      window.removeEventListener('online', this.onOnline);
      document.removeEventListener('visibilitychange', this.onWake);
    }
  }

  private connect(state: 'connecting' | 'reconnecting'): void {
    if (this.stopped) return;
    this.dropSocket();
    this.status(state);
    this.heard = Date.now();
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
      this.hooks.onOpen?.((msg) => {
        try {
          ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
        } catch {
          /* socket closing: onclose handles the retry */
        }
      });
      this.armPing(ws);
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.heard = Date.now();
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
      this.clearPing();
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

  private armPing(ws: WebSocket): void {
    this.clearPing();
    const { pingMs, ping } = this.hooks;
    if (!pingMs || ping === undefined) return;
    this.pingTimer = setInterval(() => {
      if (this.ws !== ws) return;
      try {
        ws.send(typeof ping === 'string' ? ping : JSON.stringify(ping));
      } catch {
        /* ignore */
      }
    }, pingMs);
  }

  private clearPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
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
    this.clearPing();
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  }
}
