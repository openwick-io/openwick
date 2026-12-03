import type { Candle, IndexRange, Tick } from './types';
import type { LinearScale } from './math/scale';
import type { Theme } from './theme';

/** Pixel rectangle in CSS pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CrosshairState {
  /** CSS px within the whole canvas. */
  x: number;
  y: number;
  priceLabel: string;
  timeLabel: string;
}

export interface LastPriceMarker {
  y: number;
  label: string;
  color: string;
}

/**
 * Everything a backend needs to paint one frame. All geometry is already resolved by the chart
 * core (scales, ticks, visible slice) so a backend only draws. This is the seam for a future
 * WebGL renderer: implement `Renderer` and pass it to `Chart`.
 */
export interface Scene {
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
  plot: Rect;
  theme: Theme;
  candles: readonly Candle[];
  visible: IndexRange;
  /** Full candle duration in ms. */
  interval: number;
  xScale: LinearScale;
  yScale: LinearScale;
  priceTicks: Tick[];
  timeTicks: Tick[];
  lastPrice: LastPriceMarker | null;
  crosshair: CrosshairState | null;
}

export interface Renderer {
  /** Called when the CSS size or devicePixelRatio changes. */
  resize(width: number, height: number, dpr: number): void;
  render(scene: Scene): void;
  destroy(): void;
}
