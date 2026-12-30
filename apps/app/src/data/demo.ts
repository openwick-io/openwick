import type { Candle } from '@openwick/chart';
import {
  TIMEFRAME_MS,
  type DataProvider,
  type KlinesRequest,
  type KlinesResult,
  type Timeframe,
} from './types';

/** Small deterministic PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Deterministic synthetic candles: same (symbol, timeframe, count, endTime) -> same output.
 * This is NOT market data. `endTime` should be a fixed, bar-aligned timestamp for reproducibility.
 */
export function generateDemoCandles(
  symbol: string,
  timeframe: Timeframe,
  count: number,
  endTime: number,
): Candle[] {
  const iv = TIMEFRAME_MS[timeframe];
  const rand = mulberry32(hash(`${symbol}|${timeframe}`));
  const lastOpen = Math.floor(endTime / iv) * iv;
  const base = 100 + (hash(symbol) % 60_000) / 10;
  let price = base;
  const vol = 0.004 * (iv / 60_000) ** 0.3;
  const out: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const time = lastOpen - (count - 1 - i) * iv;
    const open = price;
    // slow regime drift + gentle mean reversion toward the base price + noise
    const drift = Math.sin(i / 25) * vol * 0.15 + 0.01 * Math.log(base / open);
    const close = Math.max(0.0001, open * (1 + drift + (rand() - 0.5) * 2 * vol));
    const high = Math.max(open, close) * (1 + rand() * vol * 0.6);
    const low = Math.min(open, close) * (1 - rand() * vol * 0.6);
    out.push({ time, open, high, low, close, volume: 10 + rand() * 90 });
    price = close;
  }
  return out;
}

/** Always-available offline fallback. Clearly labelled synthetic. */
export class DemoProvider implements DataProvider {
  readonly id = 'demo';
  readonly label = 'Demo data (synthetic)';

  async getKlines({
    symbol,
    timeframe,
    limit = 500,
    before,
  }: KlinesRequest): Promise<KlinesResult> {
    // Fixed anchor (not Date.now) keeps the output deterministic across reloads.
    const anchor = Date.UTC(2026, 0, 1);
    return {
      // Older bars would not fit: the prices are made up from the first one on.
      candles: before === undefined ? generateDemoCandles(symbol, timeframe, limit, anchor) : [],
      source: this.label,
      synthetic: true,
    };
  }
}
