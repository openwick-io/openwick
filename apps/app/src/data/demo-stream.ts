import type { Candle } from '@openwick/chart';
import { mulberry32 } from './demo';
import { TIMEFRAME_MS, type Timeframe } from './types';
import type { KlineHandlers, StreamStatus, StreamingProvider, Ticker } from './stream';

const TICK_MS = 350;
/** Ticks per bar: bars roll over every ~14 s, deliberately faster than real time. */
const TICKS_PER_BAR = 40;
const TICKER_MS = 1000;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Synthetic live stream for demo mode. NOT market data: a seeded random walk that continues the
 * last loaded candle and rolls bars over in accelerated time so the live path is visible offline.
 */
export class DemoStream implements StreamingProvider {
  readonly id = 'demo-stream';

  subscribeKlines(symbol: string, tf: Timeframe, h: KlineHandlers, seed?: Candle): () => void {
    const iv = TIMEFRAME_MS[tf];
    const rand = mulberry32(hash(`${symbol}|${tf}|live`));
    const startPrice = seed?.close ?? 100 + (hash(symbol) % 60_000) / 10;
    // Continue the seed bar if given, otherwise start a fresh one.
    let bar: Candle = seed
      ? { ...seed }
      : {
          time: Math.floor(Date.now() / iv) * iv,
          open: startPrice,
          high: startPrice,
          low: startPrice,
          close: startPrice,
          volume: 0,
        };
    let ticks = 0;
    const vol = 0.0006;
    h.onStatus?.('live');
    const timer = setInterval(() => {
      ticks++;
      if (ticks % TICKS_PER_BAR === 0) {
        h.onBar({ ...bar }, true);
        const o = bar.close;
        bar = { time: bar.time + iv, open: o, high: o, low: o, close: o, volume: 0 };
      }
      const close = Math.max(1e-6, bar.close * (1 + (rand() - 0.5) * 2 * vol));
      bar = {
        ...bar,
        close,
        high: Math.max(bar.high, close),
        low: Math.min(bar.low, close),
        volume: bar.volume + rand() * 3,
      };
      h.onBar({ ...bar }, false);
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      h.onStatus?.('offline');
    };
  }

  subscribeTickers(
    symbols: string[],
    onTick: (t: Ticker) => void,
    onStatus?: (s: StreamStatus) => void,
  ): () => void {
    const state = symbols.map((symbol) => {
      const rand = mulberry32(hash(`${symbol}|ticker`));
      const open = 100 + (hash(symbol) % 60_000) / 10;
      const last = open * (1 + (rand() - 0.5) * 0.08);
      return {
        rand,
        t: {
          symbol,
          open,
          last,
          high: Math.max(open, last) * 1.01,
          low: Math.min(open, last) * 0.99,
          changePct: ((last - open) / open) * 100,
          quoteVolume: 1e6 + rand() * 5e8,
        } as Ticker,
      };
    });
    onStatus?.('live');
    const emitAll = () => {
      for (const s of state) onTick({ ...s.t });
    };
    emitAll();
    const timer = setInterval(() => {
      for (const s of state) {
        const last = s.t.last * (1 + (s.rand() - 0.5) * 0.002);
        s.t = {
          ...s.t,
          last,
          high: Math.max(s.t.high, last),
          low: Math.min(s.t.low, last),
          changePct: ((last - s.t.open) / s.t.open) * 100,
          quoteVolume: s.t.quoteVolume + s.rand() * 1e4,
        };
      }
      emitAll();
    }, TICKER_MS);
    return () => {
      clearInterval(timer);
      onStatus?.('offline');
    };
  }
}
