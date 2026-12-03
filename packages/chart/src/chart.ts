import type { Candle, TimeRange } from './types';
import { darkTheme, type Theme } from './theme';
import { Canvas2DRenderer } from './canvas2d';
import type { Renderer, Scene, Rect, CrosshairState } from './renderer';
import { LinearScale, clampRange, panRange, zoomRange } from './math/scale';
import { detectInterval, nearestIndex, priceExtent, visibleRange } from './math/range';
import { decimalsForRange, formatPrice, priceTicks } from './math/ticks';
import { formatCrosshairTime, timeTicks } from './math/time-ticks';
import { attachInput } from './input';

export interface ChartOptions {
  theme?: Partial<Theme>;
  /** Provide a custom backend (e.g. a future WebGL renderer). Defaults to Canvas2D. */
  renderer?: Renderer;
  /** Width of the price axis in CSS px. */
  priceAxisWidth?: number;
  /** Height of the time axis in CSS px. */
  timeAxisHeight?: number;
}

/** Bars of empty space kept to the right of the newest candle by `fitContent`. */
const RIGHT_PADDING_BARS = 6;
const DEFAULT_VISIBLE_BARS = 120;
const MIN_VISIBLE_BARS = 5;

/**
 * Framework-agnostic chart controller. Owns the DOM canvas, view state (visible time window),
 * input and the rAF render loop. Rendering is demand-driven: any state change calls
 * `invalidate()`, which schedules at most one frame.
 */
export class Chart {
  private readonly container: HTMLElement;
  private readonly renderer: Renderer;
  private theme: Theme;
  private readonly axisW: number;
  private readonly axisH: number;

  private candles: readonly Candle[] = [];
  private interval = 60_000;
  private view: TimeRange = { from: 0, to: 1 };
  private width = 0;
  private height = 0;
  private dpr = 1;
  private pointer: { x: number; y: number } | null = null;

  private raf = 0;
  private dirty = false;
  private destroyed = false;
  private readonly resizeObserver: ResizeObserver;
  private readonly detachInput: () => void;

  constructor(container: HTMLElement, options: ChartOptions = {}) {
    this.container = container;
    this.theme = { ...darkTheme, ...options.theme };
    this.axisW = options.priceAxisWidth ?? 72;
    this.axisH = options.timeAxisHeight ?? 26;
    this.renderer = options.renderer ?? new Canvas2DRenderer();
    const el = (this.renderer as { canvas?: HTMLCanvasElement }).canvas;
    if (el) {
      container.appendChild(el);
      el.style.touchAction = 'none';
      el.style.cursor = 'crosshair';
    }
    this.resizeObserver = new ResizeObserver(() => this.measure());
    this.resizeObserver.observe(container);
    this.detachInput = attachInput(el ?? container, {
      plot: () => this.plotRect(),
      onPan: (dxPx) => this.panBy(dxPx),
      onZoom: (factor, anchorX) => this.zoomAt(factor, anchorX),
      onMove: (x, y) => {
        this.pointer = { x, y };
        this.invalidate();
      },
      onLeave: () => {
        this.pointer = null;
        this.invalidate();
      },
      onReset: () => this.fitContent(),
    });
    this.measure();
  }

  /** Replace the dataset (must be sorted ascending by time) and fit it to the view. */
  setData(candles: readonly Candle[], intervalMs?: number): void {
    this.candles = candles;
    this.interval = intervalMs && intervalMs > 0 ? intervalMs : detectInterval(candles) || 60_000;
    this.fitContent();
  }

  /** Show the most recent bars with a little empty space on the right. */
  fitContent(): void {
    const n = this.candles.length;
    if (n === 0) {
      this.view = { from: 0, to: this.interval * DEFAULT_VISIBLE_BARS };
    } else {
      const last = (this.candles[n - 1] as Candle).time + this.interval;
      const bars = Math.min(n, DEFAULT_VISIBLE_BARS);
      const first = (this.candles[n - bars] as Candle).time;
      this.view = { from: first, to: last + RIGHT_PADDING_BARS * this.interval };
    }
    this.invalidate();
  }

  getVisibleTimeRange(): TimeRange {
    return { ...this.view };
  }

  setTheme(theme: Partial<Theme>): void {
    this.theme = { ...this.theme, ...theme };
    this.invalidate();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.detachInput();
    this.renderer.destroy();
  }

  // ---- layout & interaction ----

  private plotRect(): Rect {
    return {
      x: 0,
      y: 0,
      w: Math.max(1, this.width - this.axisW),
      h: Math.max(1, this.height - this.axisH),
    };
  }

  private measure(): void {
    const w = Math.floor(this.container.clientWidth);
    const h = Math.floor(this.container.clientHeight);
    const dpr = window.devicePixelRatio || 1;
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.renderer.resize(Math.max(1, w), Math.max(1, h), dpr);
    this.invalidate();
  }

  private clampView(from: number, to: number): TimeRange {
    const n = this.candles.length;
    const dataStart = n ? (this.candles[0] as Candle).time : 0;
    const dataEnd = n ? (this.candles[n - 1] as Candle).time + this.interval : this.interval;
    const [f, t] = clampRange(from, to, {
      minSpan: this.interval * MIN_VISIBLE_BARS,
      maxSpan: Math.max((dataEnd - dataStart) * 3, this.interval * 50),
      dataStart,
      dataEnd,
    });
    return { from: f, to: t };
  }

  private panBy(dxPx: number): void {
    const span = this.view.to - this.view.from;
    const dt = -(dxPx / this.plotRect().w) * span;
    const [f, t] = panRange(this.view.from, this.view.to, dt);
    this.view = this.clampView(f, t);
    this.invalidate();
  }

  private zoomAt(factor: number, anchorX: number): void {
    const plot = this.plotRect();
    const anchor = this.view.from + (anchorX / plot.w) * (this.view.to - this.view.from);
    const [f, t] = zoomRange(this.view.from, this.view.to, anchor, factor);
    this.view = this.clampView(f, t);
    this.invalidate();
  }

  // ---- rendering ----

  private invalidate(): void {
    this.dirty = true;
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.destroyed || !this.dirty) return;
      this.dirty = false;
      if (this.width > 0 && this.height > 0) this.renderer.render(this.buildScene());
    });
  }

  private buildScene(): Scene {
    const plot = this.plotRect();
    const { from, to } = this.view;
    const xScale = new LinearScale(from, to, plot.x, plot.x + plot.w);
    const visible = visibleRange(this.candles, from, to, this.interval);
    const extent = priceExtent(this.candles, visible) ?? { min: 0, max: 1 };
    const yScale = new LinearScale(extent.max, extent.min, plot.y, plot.y + plot.h);

    const xTarget = Math.max(2, Math.floor(plot.w / 110));
    const yTarget = Math.max(2, Math.floor(plot.h / 50));
    const pTicks = priceTicks(extent.min, extent.max, yTarget);
    const decimals = decimalsForRange(extent.min, extent.max, yTarget);

    let lastPrice: Scene['lastPrice'] = null;
    const last = this.candles[this.candles.length - 1];
    if (last) {
      const y = yScale.toPx(last.close);
      if (y >= plot.y && y <= plot.y + plot.h) {
        lastPrice = {
          y,
          label: formatPrice(last.close, decimals),
          color: last.close >= last.open ? this.theme.up : this.theme.down,
        };
      }
    }

    let crosshair: CrosshairState | null = null;
    const p = this.pointer;
    if (p && p.x >= plot.x && p.x <= plot.x + plot.w && p.y >= plot.y && p.y <= plot.y + plot.h) {
      const t = xScale.fromPx(p.x);
      const idx = nearestIndex(this.candles, t - this.interval / 2);
      const snapT = idx >= 0 ? (this.candles[idx] as Candle).time : t;
      // snap the vertical line to the centre of the hovered candle
      const x = idx >= 0 ? xScale.toPx(snapT + this.interval / 2) : p.x;
      crosshair = {
        x,
        y: p.y,
        priceLabel: formatPrice(yScale.fromPx(p.y), decimals),
        timeLabel: formatCrosshairTime(snapT, this.interval),
      };
    }

    return {
      width: this.width,
      height: this.height,
      plot,
      theme: this.theme,
      candles: this.candles,
      visible,
      interval: this.interval,
      xScale,
      yScale,
      priceTicks: pTicks,
      timeTicks: timeTicks(from, to, xTarget),
      lastPrice,
      crosshair,
    };
  }
}
