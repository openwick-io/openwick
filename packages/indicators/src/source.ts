export type SourceKey = 'open' | 'high' | 'low' | 'close' | 'hl2' | 'hlc3' | 'ohlc4' | 'volume';

export const SOURCES: readonly SourceKey[] = [
  'open',
  'high',
  'low',
  'close',
  'hl2',
  'hlc3',
  'ohlc4',
  'volume',
];

/** Structurally identical to the chart's `Candle`. */
export interface BarLike {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function isSourceKey(v: unknown): v is SourceKey {
  return typeof v === 'string' && (SOURCES as readonly string[]).includes(v);
}

/** Extract one price source from bars as a Float64Array. */
export function source(bars: readonly BarLike[], key: SourceKey): Float64Array {
  const n = bars.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = bars[i] as BarLike;
    switch (key) {
      case 'open':
        out[i] = b.open;
        break;
      case 'high':
        out[i] = b.high;
        break;
      case 'low':
        out[i] = b.low;
        break;
      case 'close':
        out[i] = b.close;
        break;
      case 'hl2':
        out[i] = (b.high + b.low) / 2;
        break;
      case 'hlc3':
        out[i] = (b.high + b.low + b.close) / 3;
        break;
      case 'ohlc4':
        out[i] = (b.open + b.high + b.low + b.close) / 4;
        break;
      case 'volume':
        out[i] = b.volume;
        break;
    }
  }
  return out;
}

/** Column arrays for OHLCV-based indicators. */
export function columns(bars: readonly BarLike[]): {
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
} {
  const n = bars.length;
  const time = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = bars[i] as BarLike;
    time[i] = b.time;
    open[i] = b.open;
    high[i] = b.high;
    low[i] = b.low;
    close[i] = b.close;
    volume[i] = b.volume;
  }
  return { time, open, high, low, close, volume };
}
