/** A single OHLCV bar. `time` is the bar OPEN time in Unix milliseconds (UTC). */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Half-open index range `[start, end)` into a candle array. */
export interface IndexRange {
  start: number;
  end: number;
}

/** Visible time window in Unix milliseconds. */
export interface TimeRange {
  from: number;
  to: number;
}

export interface PriceRange {
  min: number;
  max: number;
}

export interface Tick {
  value: number;
  label: string;
  /** Major ticks (e.g. a new day on an intraday axis) are drawn emphasised. */
  major?: boolean;
}
