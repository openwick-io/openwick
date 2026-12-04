import type { Candle } from '../types';

/** Heikin-Ashi transform. HA[0] open = (o+c)/2 of the first bar. Same length and times. */
export function heikinAshi(candles: readonly Candle[]): Candle[] {
  const out: Candle[] = new Array(candles.length);
  let prev: Candle | null = null;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i] as Candle;
    const ha = heikinAshiBar(c, prev);
    out[i] = ha;
    prev = ha;
  }
  return out;
}

/** One Heikin-Ashi bar from the raw bar and the previous HA bar (null for the first). */
export function heikinAshiBar(c: Candle, prevHa: Candle | null): Candle {
  const close = (c.open + c.high + c.low + c.close) / 4;
  const open = prevHa ? (prevHa.open + prevHa.close) / 2 : (c.open + c.close) / 2;
  return {
    time: c.time,
    open,
    close,
    high: Math.max(c.high, open, close),
    low: Math.min(c.low, open, close),
    volume: c.volume,
  };
}
