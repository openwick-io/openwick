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

export const CHART_TYPES = [
  'candles',
  'hollow',
  /** Candles as wide as their volume. */
  'volume-candles',
  'bars',
  'high-low',
  'line',
  'step-line',
  'area',
  /** A line that is green above the middle of the pane and red below. */
  'baseline',
  'columns',
  'heikin-ashi',
] as const;
export type ChartType = (typeof CHART_TYPES)[number];
/** Types that show the close only. */
export const isCloseOnly = (t: ChartType): boolean =>
  t === 'line' || t === 'step-line' || t === 'area' || t === 'baseline' || t === 'columns';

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
  /** Volume by price of the candles on screen, at the right edge of the price pane. The chart counts it itself. */
  profile?: {
    rows: number;
    /** Part of all volume that the value area holds. */
    share: number;
    /** Of the longest row, as a part of the pane. */
    width: number;
  };
}

/** Another market in the price pane. It is moved so that both start at the same height at the left edge. */
export interface CompareSpec {
  id: string;
  color: string;
  visible: boolean;
  /** Its price at every candle of the chart. NaN = none. */
  values: ArrayLike<number>;
}

/** Every drawing tool. The behaviour of each lives in `drawings/` (one registry entry per type). */
export const DRAWING_TYPES = [
  // lines
  'trend',
  'ray',
  'info-line',
  'extended',
  'trend-angle',
  'hline',
  'hray',
  'vline',
  'cross',
  // channels & regression
  'parallel-channel',
  'regression',
  'flat-channel',
  'disjoint-channel',
  // pitchforks
  'pitchfork',
  'schiff',
  'mod-schiff',
  'inside-pitchfork',
  // fibonacci
  'fib',
  'fib-extension',
  'fib-channel',
  'fib-time-zones',
  'fib-time-ext',
  'fib-fan',
  'fib-circles',
  'fib-spiral',
  'fib-arcs',
  'fib-wedge',
  // gann
  'gann-box',
  'gann-square',
  'gann-square-fixed',
  'gann-fan',
  // patterns
  'xabcd',
  'cypher',
  'abcd',
  'triangle-pattern',
  'head-shoulders',
  'three-drives',
  // elliott
  'elliott-impulse',
  'elliott-correction',
  'elliott-triangle',
  'elliott-double',
  'elliott-triple',
  // cycles
  'cyclic-lines',
  'time-cycles',
  'sine-line',
  // projection & measure
  'long',
  'short',
  'forecast',
  'anchored-vwap',
  'volume-profile',
  'date-range',
  'price-range',
  'date-price-range',
  'measure',
  'bars-pattern',
  'ghost-feed',
  // brushes & curves
  'brush',
  'highlighter',
  'polyline',
  'path',
  'curve',
  // arrows
  'arrow',
  'arrow-marker',
  'arrow-up',
  'arrow-down',
  // shapes
  'rect',
  'rotated-rect',
  'circle',
  'ellipse',
  'triangle',
  'arc',
  // annotations
  'text',
  'note',
  'callout',
  'comment',
  'price-label',
  'flag',
  'signpost',
  'sticker',
] as const;
export type DrawingType = (typeof DRAWING_TYPES)[number];
export type DrawingTool = 'cursor' | 'crosshair' | DrawingType;

export function isDrawingType(v: unknown): v is DrawingType {
  return typeof v === 'string' && (DRAWING_TYPES as readonly string[]).includes(v);
}

/** A point in data space. Drawings are anchored here so they survive pan/zoom/resizes. */
export interface Anchor {
  time: number;
  price: number;
}

export type DashStyle = 'solid' | 'dashed' | 'dotted';

export interface Drawing {
  id: string;
  type: DrawingType;
  points: Anchor[];
  color: string;
  text?: string;
  hidden?: boolean;
  /** Line width in px (default 1.5). */
  width?: number;
  dash?: DashStyle;
  /** Line-like tools: keep drawing the line past the first / second anchor. */
  extendLeft?: boolean;
  extendRight?: boolean;
  /** Fibonacci-like tools: enabled level values (default: the tool's own default set). */
  levels?: number[];
  /** Fib-like tools: per-level colour overrides, keyed by the level value as a string. */
  levelColors?: Record<string, string>;
  /** Fill opacity 0..1 for filled tools (default: the tool's own). */
  fillAlpha?: number;
  /** Label / text font size in px (default: the chart font size). */
  fontSize?: number;
  /** false hides level / price labels and price-axis tags. */
  showLabels?: boolean;
  /** This drawing cannot be moved or edited by dragging (it can still be unlocked, copied, deleted). */
  locked?: boolean;
}

/** Magnet strength when placing / moving anchors: off, weak (snap only when close) or strong (always snap). */
export type MagnetMode = 'off' | 'weak' | 'strong';

/** Style fields a template / per-tool default carries. */
export const STYLE_KEYS = [
  'color',
  'width',
  'dash',
  'extendLeft',
  'extendRight',
  'levels',
  'levelColors',
  'fillAlpha',
  'fontSize',
  'showLabels',
] as const;
export type StyleKey = (typeof STYLE_KEYS)[number];
export type DrawingStyle = Partial<Pick<Drawing, StyleKey>>;

/** Extract the style fields of a drawing. */
export function styleOf(d: Partial<Drawing>): DrawingStyle {
  const out: Record<string, unknown> = {};
  for (const k of STYLE_KEYS) {
    const v = d[k];
    if (v === undefined) continue;
    out[k] = Array.isArray(v) ? [...v] : v && typeof v === 'object' ? { ...v } : v;
  }
  return out as DrawingStyle;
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
