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

export type ChartType = 'candles' | 'hollow' | 'bars' | 'line' | 'area' | 'heikin-ashi';
export const CHART_TYPES: readonly ChartType[] = [
  'candles',
  'hollow',
  'bars',
  'line',
  'area',
  'heikin-ashi',
];

/** Values formatting for a study: fixed decimals, the symbol's price precision, or compact. */
export type Precision = number | 'price' | 'volume';

export interface PlotSpec {
  key: string;
  label: string;
  /** 'volume' = histogram coloured by candle direction. */
  kind: 'line' | 'histogram' | 'volume';
  /** One value per candle (same indices as the data). NaN = no value. */
  values: ArrayLike<number>;
  color: string;
  /** Histogram colour for negative values. */
  colorNeg?: string;
  lineWidth?: number;
  dashed?: boolean;
}

/** A computed study (indicator, marketplace overlay, ...) handed to the chart as plain series. */
export interface StudySpec {
  id: string;
  title: string;
  /** Overlay on the price pane, or its own pane below (pane id = study id). */
  pane: 'price' | 'own';
  visible: boolean;
  plots: PlotSpec[];
  hlines?: { value: number; color: string; label?: string }[];
  /** Shade between two plots (by key) or between the first two hlines. */
  fill?: { a: string; b: string; color: string } | { hlines: true; color: string };
  /** Fixed value range for the pane (e.g. RSI 0..100). */
  range?: { min: number; max: number };
  precision?: Precision;
}

export type DrawingType = 'trend' | 'ray' | 'hline' | 'vline' | 'rect' | 'fib' | 'text' | 'measure';
export type DrawingTool = 'cursor' | 'crosshair' | DrawingType;

/** A point in data space. Drawings are anchored here so they survive pan/zoom/resizes. */
export interface Anchor {
  time: number;
  price: number;
}

export interface Drawing {
  id: string;
  type: DrawingType;
  points: Anchor[];
  color: string;
  text?: string;
  hidden?: boolean;
}

/** A trade signal marker (strategy output). */
export interface Marker {
  id: string;
  /** Bar open time (Unix ms). */
  time: number;
  side: 'buy' | 'sell' | 'close';
  price: number;
  stop?: number | null;
  target?: number | null;
  /** Short label (e.g. the strategy name). */
  label?: string;
  text?: string;
}

export interface PaneLayout {
  id: string;
  /** CSS px from the top of the chart container. */
  top: number;
  height: number;
}

export interface ChartLayout {
  width: number;
  height: number;
  plotWidth: number;
  axisWidth: number;
  timeAxisHeight: number;
  panes: PaneLayout[];
}

export interface CrosshairInfo {
  /** Index into the candle array under the crosshair, or null when the pointer is outside. */
  index: number | null;
  time: number | null;
  /** Price/value under the pointer in the hovered pane. */
  value: number | null;
  paneId: string | null;
}
