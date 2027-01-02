import type { PlacedTrade } from './trade-lines';
import type { Candle, ChartType, IndexRange, Marker, StudySpec, Tick } from './types';
import type { LinearScale } from './math/scale';
import type { YScale } from './math/price-scale';
import type { VolumeProfile } from './math/volume-profile';
import type { Theme } from './theme';
import type { DrawingGeom } from './drawings';

/** Pixel rectangle in CSS pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A label on the price axis (last price, last indicator value, crosshair price). */
export interface AxisTag {
  y: number;
  text: string;
  bg: string;
  fg: string;
  /** Optional second line (bar countdown). */
  sub?: string;
  /** Small glyph drawn before the text. */
  icon?: 'bell';
  /** Hide the tag when its y is outside the pane (host overlay lines) instead of pinning it to the edge. */
  hideOffscreen?: boolean;
}

/** A host-supplied horizontal price line (e.g. an alert level) with a tag on the price axis. */
export interface OverlayLine {
  id: string;
  price: number;
  color: string;
  icon?: 'bell';
}

export interface PaneScene {
  id: string;
  main: boolean;
  /** Plot area of the pane (excludes the price axis). */
  rect: Rect;
  yScale: YScale;
  ticks: Tick[];
  /** Visible studies drawn in this pane, in order. */
  studies: StudySpec[];
  tags: AxisTag[];
  /** Volume by price of what is on screen (price pane). */
  profiles?: { style: NonNullable<StudySpec['profile']>; data: VolumeProfile }[];
  crosshairTag: AxisTag | null;
}

export interface MarkerGeom {
  marker: Marker;
  x: number;
  y: number;
  hovered: boolean;
  stopY: number | null;
  targetY: number | null;
  entryY: number;
}

/**
 * Everything a backend needs to paint one frame. All geometry is resolved by the chart core
 * (scales, ticks, visible slice, drawing/marker pixel positions) so a backend only draws. This is
 * the seam for a future WebGL renderer: implement `Renderer` and pass it to `Chart`.
 */
export interface Scene {
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
  theme: Theme;
  /** x where the price axis starts (= right edge of every plot). */
  axisX: number;
  timeAxis: Rect;
  xScale: LinearScale;
  timeTicks: Tick[];
  /** Candles as displayed (Heikin-Ashi transformed when that chart type is active). */
  candles: readonly Candle[];
  visible: IndexRange;
  /** Full candle duration in ms. */
  interval: number;
  chartType: ChartType;
  /** Volume overlay scale in the main pane (null = hidden). */
  volume: YScale | null;
  panes: PaneScene[];
  lastPriceLine: { y: number; color: string } | null;
  /** Host price lines (main pane), y in CSS px. */
  overlayLines?: { y: number; color: string }[];
  /** Positions and orders with their labels, drawn above everything else in the main pane. */
  trades?: PlacedTrade[];
  crosshair: { x: number; y: number | null; timeLabel: string; lines: boolean } | null;
  drawings: DrawingGeom[];
  /** Drawing being created / transient measure, drawn on top. */
  markers: MarkerGeom[];
  /** Price precision (decimals) of the main series. */
  precision: number;
}

export interface Renderer {
  /** Called when the CSS size or devicePixelRatio changes. */
  resize(width: number, height: number, dpr: number): void;
  render(scene: Scene): void;
  /**
   * Repaint only the crosshair (lines, axis tags, time label, marker tooltip) on top of the base
   * layer drawn by the last `render`. `scene` has the same geometry as that render; only
   * `crosshair` / `pane.crosshairTag` differ. Optional: without it every frame is a full render.
   */
  renderOverlay?(scene: Scene): void;
  /** Width in CSS px of `text` in the chart font (used for axis sizing and hit boxes). */
  measureText(text: string): number;
  /** Drop cached text metrics (call after web fonts finish loading). */
  clearTextCache?(): void;
  destroy(): void;
}
