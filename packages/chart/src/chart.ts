import {
  hitTrade,
  placeTrades,
  type PlacedTrade,
  type TradeHandlers,
  type TradeLine,
} from './trade-lines';
import type {
  Anchor,
  Candle,
  ChartLayout,
  ChartType,
  CompareSpec,
  CrosshairInfo,
  Drawing,
  DrawingStyle,
  DrawingTool,
  DrawingType,
  MagnetMode,
  IndexRange,
  Marker,
  PaneLayout,
  PlotSpec,
  StudySpec,
  TimeRange,
} from './types';
import { styleOf } from './types';
import { darkTheme, type Theme } from './theme';
import { Canvas2DRenderer } from './canvas2d';
import type { MarkerGeom, OverlayLine, PaneScene, Rect, Renderer, Scene } from './renderer';
import { LinearScale, clampRange, panRange, zoomRange } from './math/scale';
import { detectInterval, nearestIndex, visibleRange } from './math/range';
import {
  PriceScale,
  formatPercent,
  priceScaleTicks,
  scaleRangeAround,
  toScaleSpace,
  type ScaleMode,
} from './math/price-scale';
import { formatCrosshairTime, timeTicks } from './math/time-ticks';
import { formatCompact, formatCountdown, formatValue, pricePrecision } from './math/format';
import { heikinAshi, heikinAshiBar } from './math/heikin-ashi';
import { volumeProfile, type VolumeProfile } from './math/volume-profile';
import type { Pt } from './math/geometry';
import {
  toolDef,
  hitTestDrawing,
  newDrawingId,
  resolveDrawing,
  type DrawingGeom,
  type DrawingHit,
} from './drawings';
import { attachInput, type PointerInfo } from './input';
import {
  autoDomain,
  compareFactor,
  placeMarkers,
  priceTags,
  studyFormatter,
  studyTags,
} from './scene';

/** Drawing copied with `copyDrawing` (shared by all charts in the page). */
let drawingClipboard: Drawing | null = null;

export interface ChartOptions {
  theme?: Partial<Theme>;
  /** Provide a custom backend (e.g. a future WebGL renderer). Defaults to Canvas2D. */
  renderer?: Renderer;
  /** Height of the time axis in CSS px. */
  timeAxisHeight?: number;
}

export interface ChartEvents {
  crosshair: CrosshairInfo;
  layout: ChartLayout;
  /** Committed drawing changes (create, move end, delete). Not emitted for `setDrawings`. */
  drawings: Drawing[];
  selection: string | null;
  /** The chart changed the active tool itself (e.g. back to crosshair after placing). */
  tool: DrawingTool;
  /** A text drawing needs its text (new or double-clicked). */
  textRequest: { id: string; text: string };
  paneWeights: Record<string, number>;
  scale: { mode: ScaleMode; auto: boolean };
  markerHover: Marker | null;
  /** The visible time window changed (pan, zoom, new data). */
  view: TimeRange;
  /** The user moved the time window: pan, zoom or back to the latest bars. Used to sync several charts. */
  navigate: TimeRange;
  /** Right-click on a drawing (selected first). Client px; `id` null never fires (native menu is kept). */
  drawingMenu: { id: string; x: number; y: number };
}

type Listener<K extends keyof ChartEvents> = (v: ChartEvents[K]) => void;

/** Bars of empty space kept to the right of the newest candle by `fitContent`. */
const RIGHT_PADDING_BARS = 8;
const DEFAULT_VISIBLE_BARS = 150;
/** How much of the window zooming out leaves empty behind the newest bar. */
const FUTURE_SHARE = 0.06;
const MIN_VISIBLE_BARS = 5;
const MIN_PANE_H = 48;
const MAIN_PANE_WEIGHT = 3;
const DIVIDER_HIT = 4;
const DEFAULT_DRAWING_COLOR = '#5d9cff';
const WEAK_MAGNET_PX = 16;
const MAIN = 'price';

interface PaneState {
  auto: boolean;
  /** Last domain in scale space (kept so switching to manual starts from what is visible). */
  t0: number;
  t1: number;
}

type Drag =
  /** `tap` (touch): what a tap without moving selects (a drawing id, or null to clear the selection). */
  | { kind: 'pan'; lastX: number; lastY: number; paneId: string; tap?: string | null }
  | { kind: 'priceAxis'; paneId: string; lastY: number }
  | { kind: 'timeAxis'; lastX: number }
  | { kind: 'divider'; upper: string; lower: string; lastY: number }
  /** `rel` (touch): the point moves with the finger's offset, so the finger never covers it. */
  | {
      kind: 'handle';
      id: string;
      index: number;
      before: Drawing;
      rel?: { x0: number; y0: number; ox: number; oy: number };
    }
  | { kind: 'move'; id: string; x0: number; y0: number; origPx: Pt[]; before: Drawing }
  | { kind: 'create'; x0: number; y0: number }
  /** Touch, while drawing: the finger moves the floating point by its offset; a tap places a point. */
  | { kind: 'createMove'; x0: number; y0: number; ox: number; oy: number; moved: boolean }
  /** Touch: the finger moves the crosshair (after a long press, or while a crosshair is shown). */
  | { kind: 'crosshair'; moved: boolean }
  /** A trade line follows the pointer. `line` is null until it moved. */
  | { kind: 'trade'; id: string; y0: number; startY: number; line: TradeLine | null }
  | { kind: 'tradeAction'; id: string; action: string };

/** Touch gestures (phones, tablets). */
const LONG_PRESS_MS = 380;
const TAP_SLOP_PX = 8;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_PX = 32;
/** Momentum scrolling after a flick: start above this speed (px/ms), friction per 16 ms frame. */
const FLING_MIN_V = 0.25;
const FLING_FRICTION = 0.95;

/** The same values, `n` bars later. */
export function padFront(values: ArrayLike<number>, n: number): Float64Array {
  const out = new Float64Array(values.length + n).fill(NaN, 0, n);
  out.set(values, n);
  return out;
}

const isDrawingTool = (t: DrawingTool): t is DrawingType => t !== 'cursor' && t !== 'crosshair';

/**
 * Framework-agnostic chart controller. Owns the DOM canvas, view state (visible time window,
 * panes, price scales), drawings, input and the rAF render loop. Rendering is demand-driven: any
 * state change calls `invalidate()`, which schedules at most one frame.
 */
export class Chart {
  private readonly container: HTMLElement;
  private readonly renderer: Renderer;
  private readonly canvas: HTMLCanvasElement | null;
  private theme: Theme;
  private readonly axisH: number;
  private axisW = 64;

  private candles: Candle[] = [];
  private compares: (CompareSpec & { moved: Float64Array })[] = [];
  /** Counts how often the bars were replaced. */
  private dataRev = 0;
  private profileCache = new Map<string, { key: string; value: VolumeProfile | null }>();
  private ha: Candle[] | null = null;
  private interval = 60_000;
  private moreHistory = false;
  private view: TimeRange = { from: 0, to: 1 };
  private width = 0;
  private height = 0;
  private dpr = 1;
  private pointer: PointerInfo | null = null;

  private chartType: ChartType = 'candles';
  private scaleMode: ScaleMode = 'linear';
  private showVolume = true;
  private precisionOverride: number | null = null;
  private studies: StudySpec[] = [];
  private markers: Marker[] = [];
  private overlayLines: OverlayLine[] = [];
  private tradeLines: TradeLine[] = [];
  private tradeHandlers: TradeHandlers | null = null;
  private placedTrades: PlacedTrade[] = [];
  private hoveredTrade: string | null = null;
  /** Let go here; shown until the host sends new lines. */
  private droppedTrade: TradeLine | null = null;
  private paneWeights = new Map<string, number>();
  private paneStates = new Map<string, PaneState>();

  private drawings: Drawing[] = [];
  private tool: DrawingTool = 'crosshair';
  private magnetMode: MagnetMode = 'off';
  private toolDefaults: Partial<Record<string, DrawingStyle>> = {};
  private detachMenu: () => void = () => {};
  private stayInDrawing = true;
  private locked = false;
  private drawingsHidden = false;
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private hoveredMarker: string | null = null;
  private creating: Drawing | null = null;
  private measureDrawing: Drawing | null = null;
  private drag: Drag | null = null;
  /** Touch crosshair: off, following the finger, or left on screen after the finger lifted. */
  private touchCrosshair: 'off' | 'tracking' | 'sticky' = 'off';
  private longPress: ReturnType<typeof setTimeout> | null = null;
  private touchStart: { x: number; y: number; t: number } | null = null;
  private lastTap: { x: number; y: number; t: number } | null = null;
  private panSamples: { x: number; t: number }[] = [];
  /** The last gesture came from a finger (bigger handles, touch editing). */
  private lastTouch = false;
  /** Touch drawing: the floating point was dragged since the last placed point. */
  private createDragged = false;
  private flingRaf = 0;
  private drawingColor = DEFAULT_DRAWING_COLOR;

  private scene: Scene | null = null;
  private lastLayoutKey = '';
  private lastViewKey = '';
  private lastCrosshairKey = '';
  private readonly listeners = new Map<keyof ChartEvents, Set<(v: never) => void>>();

  private raf = 0;
  /** 0 = clean, 1 = crosshair overlay only, 2 = full repaint. */
  private dirty: 0 | 1 | 2 = 0;
  private destroyed = false;
  private readonly resizeObserver: ResizeObserver;
  private readonly detachInput: () => void;
  private readonly clock: ReturnType<typeof setInterval>;

  constructor(container: HTMLElement, options: ChartOptions = {}) {
    this.container = container;
    this.theme = { ...darkTheme, ...options.theme };
    this.axisH = options.timeAxisHeight ?? 28;
    this.renderer = options.renderer ?? new Canvas2DRenderer();
    this.canvas = (this.renderer as { canvas?: HTMLCanvasElement }).canvas ?? null;
    const el = this.canvas;
    if (el) {
      container.appendChild(el);
      el.style.touchAction = 'none';
      el.style.outline = 'none';
      el.tabIndex = 0;
      el.setAttribute('aria-label', 'Price chart');
    }
    this.resizeObserver = new ResizeObserver(() => this.measure());
    this.resizeObserver.observe(container);
    this.detachInput = attachInput(el ?? container, {
      onDown: (p) => this.onDown(p),
      onMove: (p, pressed) => this.onMove(p, pressed),
      onUp: (p) => this.onUp(p),
      onCancel: () => this.cancelGesture(),
      onLeave: () => {
        if (this.touchCrosshair === 'sticky') return; // stays until the next tap
        const edit = this.touchEditPx();
        if (edit && this.pointer) {
          // touch drawing: the crosshair stays on the floating point between taps
          this.pointer = { ...this.pointer, ...edit };
          this.invalidate();
          return;
        }
        this.pointer = null;
        if (this.hoveredTrade && this.drag?.kind !== 'trade') {
          this.hoveredTrade = null;
          this.invalidate();
        }
        this.setHoveredMarker(null);
        this.emitCrosshair();
        this.invalidateOverlay();
      },
      onZoom: (factor, anchorX) => this.zoomAt(factor, anchorX),
      onScroll: (dx) => this.panBy(dx),
      onDblClick: (p) => this.onDblClick(p),
      onKey: (e) => {
        if (this.handleKey(e)) e.preventDefault();
      },
    });
    const menuEl = el ?? container;
    const onCtx = (ev: MouseEvent) => {
      const r = menuEl.getBoundingClientRect();
      const hit = this.hitDrawing({ x: ev.clientX - r.left, y: ev.clientY - r.top });
      if (!hit) return;
      ev.preventDefault();
      this.select(hit.geom.drawing.id);
      this.emit('drawingMenu', { id: hit.geom.drawing.id, x: ev.clientX, y: ev.clientY });
    };
    menuEl.addEventListener('contextmenu', onCtx);
    this.detachMenu = () => menuEl.removeEventListener('contextmenu', onCtx);
    // Re-render once a second while live so the bar countdown ticks.
    this.clock = setInterval(() => {
      if (this.countdownText()) this.invalidate();
    }, 1000);
    this.updateCursor();
    this.measure();
  }

  // ---------------------------------------------------------------- events

  on<K extends keyof ChartEvents>(event: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn as (v: never) => void);
    return () => set.delete(fn as (v: never) => void);
  }

  private emit<K extends keyof ChartEvents>(event: K, value: ChartEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) (fn as Listener<K>)(value);
  }

  // ---------------------------------------------------------------- data

  /** Replace the dataset (must be sorted ascending by time) and fit it to the view. */
  setData(candles: readonly Candle[], intervalMs?: number): void {
    this.candles = candles.slice();
    this.dataRev++;
    this.ha = null;
    this.interval = intervalMs && intervalMs > 0 ? intervalMs : detectInterval(candles) || 60_000;
    this.creating = null;
    this.measureDrawing = null;
    this.fitContent();
    this.emitCrosshair();
  }

  /**
   * Live update: replaces the last bar when `c.time` equals its time, appends when newer. When
   * the newest bar is in view the window follows new bars.
   */
  update(c: Candle): void {
    const n = this.candles.length;
    const last = this.candles[n - 1];
    if (!last) {
      this.setData([c], this.interval);
      return;
    }
    if (c.time < last.time) return;
    if (c.time === last.time) {
      this.candles[n - 1] = c;
      if (this.ha) {
        const prev = n >= 2 ? (this.ha[n - 2] as Candle) : null;
        this.ha[n - 1] = heikinAshiBar(c, prev);
      }
    } else {
      const following = this.view.to >= last.time + this.interval * 0.5;
      this.candles.push(c);
      if (this.ha) this.ha.push(heikinAshiBar(c, this.ha[n - 1] ?? null));
      if (following) {
        const dt = c.time - last.time;
        this.view = { from: this.view.from + dt, to: this.view.to + dt };
      }
    }
    if (!this.pointer) this.emitCrosshair();
    this.invalidate();
  }

  /** Bars the live feed missed were filled in: the same dataset with some more at the end or shortly before it. */
  fill(candles: readonly Candle[]): void {
    const before = this.candles[this.candles.length - 1];
    const last = candles[candles.length - 1];
    if (!before || !last) return;
    const following = this.view.to >= before.time + this.interval * 0.5;
    const dt = following ? Math.max(0, last.time - before.time) : 0;
    this.candles = candles.slice();
    this.dataRev++;
    this.ha = null;
    this.view = { from: this.view.from + dt, to: this.view.to + dt };
    this.emitCrosshair();
    this.invalidate();
  }

  /**
   * Older bars in front of the first one (sorted, all before it). What is on screen stays where it is, and the studies
   * stay on their bars until the host sends new ones.
   */
  prepend(older: readonly Candle[]): void {
    const n = older.length;
    if (n === 0) return;
    this.candles = older.concat(this.candles);
    this.ha = null;
    this.studies = this.studies.map((s) => ({
      ...s,
      plots: s.plots.map((p) => ({ ...p, values: padFront(p.values, n) })),
    }));
    this.compares = this.compares.map((c) => ({ ...c, values: padFront(c.values, n) }));
    this.emitCrosshair();
    this.invalidate();
  }

  /** There is more to load before the first bar: allows zooming out further than what is there. */
  setMoreHistory(on: boolean): void {
    this.moreHistory = on;
    const { from, to } = this.view;
    const max = this.maxSpan();
    if (this.candles.length === 0 || to - from <= max) return;
    // Nothing more comes: take away the empty space that was kept for it.
    this.view = this.clampView(to - max, to);
    this.invalidate();
  }

  getCandles(): readonly Candle[] {
    return this.candles;
  }

  /** Show the most recent bars with some empty space on the right. */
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

  /** Set the visible time window (clamped like a user pan/zoom). No-op when unchanged. */
  setVisibleTimeRange(range: TimeRange): void {
    this.stopFling();
    const v = this.clampView(range.from, range.to);
    if (v.from === this.view.from && v.to === this.view.to) return;
    this.view = v;
    this.invalidate();
  }

  // ---------------------------------------------------------------- appearance

  setTheme(theme: Partial<Theme>): void {
    this.theme = { ...darkTheme, ...theme };
    this.invalidate();
  }

  /** Re-measure and repaint text, e.g. after the web fonts used by the theme have loaded. */
  refreshFonts(): void {
    this.renderer.clearTextCache?.();
    this.invalidate();
  }

  setChartType(t: ChartType): void {
    this.chartType = t;
    this.invalidate();
  }

  setScaleMode(mode: ScaleMode): void {
    this.scaleMode = mode;
    this.paneState(MAIN).auto = true;
    this.emit('scale', { mode, auto: true });
    this.invalidate();
  }

  setAutoScale(auto: boolean, paneId = MAIN): void {
    this.paneState(paneId).auto = auto;
    if (paneId === MAIN) this.emit('scale', { mode: this.scaleMode, auto });
    this.invalidate();
  }

  /** Fits the prices of every pane again, e.g. for another market: its prices are somewhere else. */
  resetScales(): void {
    for (const id of this.paneStates.keys()) if (id !== MAIN) this.setAutoScale(true, id);
    this.setAutoScale(true);
  }

  setVolumeVisible(v: boolean): void {
    this.showVolume = v;
    this.invalidate();
  }

  /** Fixed price decimals, or null to derive from the price magnitude. */
  setPrecision(decimals: number | null): void {
    this.precisionOverride = decimals;
    this.invalidate();
  }

  getPrecision(): number {
    if (this.precisionOverride !== null) return this.precisionOverride;
    const last = this.candles[this.candles.length - 1];
    return pricePrecision(last ? last.close : 0);
  }

  setStudies(studies: StudySpec[]): void {
    this.studies = studies;
    for (const s of studies) {
      if (s.pane === 'own' && !this.paneWeights.has(s.id)) this.paneWeights.set(s.id, 1);
    }
    this.invalidate();
  }

  /** Other markets, drawn as lines over the price. */
  setCompares(list: CompareSpec[]): void {
    this.compares = list.map((c) => ({ ...c, moved: new Float64Array(0) }));
    this.invalidate();
  }

  setMarkers(markers: Marker[]): void {
    this.markers = markers;
    this.invalidate();
  }

  /** Host-owned horizontal price lines (alert levels): dashed line plus a tagged label on the price axis. */
  setOverlayLines(lines: OverlayLine[]): void {
    this.overlayLines = lines;
    this.invalidate();
  }

  /** Positions and orders. Apart from `setOverlayLines`, and never in a `screenshot`: they are private. */
  setTradeLines(lines: TradeLine[]): void {
    this.tradeLines = lines;
    this.droppedTrade = null;
    this.invalidate();
  }

  /** Makes trade lines react to the pointer. */
  setTradeHandlers(h: TradeHandlers | null): void {
    this.tradeHandlers = h;
  }

  /** The lines as they are on screen: the one that is dragged where it is now. */
  private shownTrades(): TradeLine[] {
    const own = (this.drag?.kind === 'trade' ? this.drag.line : null) ?? this.droppedTrade;
    if (!own) return this.tradeLines;
    return this.tradeLines.some((l) => l.id === own.id)
      ? this.tradeLines.map((l) => (l.id === own.id ? own : l))
      : [...this.tradeLines, own];
  }

  private activeTrade(): string | null {
    return this.drag?.kind === 'trade' ? this.drag.id : this.hoveredTrade;
  }

  /** Starts a gesture on a trade line. False when there is none under the pointer. */
  private downOnTrade(p: PointerInfo, labelsOnly: boolean): boolean {
    if (!this.tradeHandlers || this.creating || isDrawingTool(this.tool)) return false;
    const hit = hitTrade(this.placedTrades, p.x, p.y, p.touch);
    if (!hit || (labelsOnly && !hit.chip)) return false;
    const { line } = hit.trade;
    if (hit.chip?.action) {
      this.drag = { kind: 'tradeAction', id: line.id, action: hit.chip.action };
      return true;
    }
    const id = hit.chip?.drag ?? (line.draggable ? line.id : null);
    if (!id) return hit.chip !== null;
    this.drag = { kind: 'trade', id, y0: p.y, startY: hit.trade.y, line: null };
    this.updateCursor('ns-resize');
    return true;
  }

  /** Price under a viewport point (main pane), and whether the point is on the price axis. */
  priceAtClient(clientX: number, clientY: number): { price: number; onAxis: boolean } | null {
    const s = this.scene;
    const pane = s?.panes.find((p) => p.main);
    if (!s || !pane || !this.canvas) return null;
    const r = this.canvas.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    if (y < pane.rect.y || y > pane.rect.y + pane.rect.h || x < 0 || x > s.width) return null;
    return { price: pane.yScale.fromPx(y), onAxis: x >= s.axisX };
  }

  getPaneWeights(): Record<string, number> {
    return Object.fromEntries(this.paneWeights);
  }

  setPaneWeights(w: Record<string, number>): void {
    for (const [k, v] of Object.entries(w))
      if (v > 0 && Number.isFinite(v)) this.paneWeights.set(k, v);
    this.invalidate();
  }

  // ---------------------------------------------------------------- drawings

  setTool(tool: DrawingTool): void {
    this.tool = tool;
    this.creating = null;
    this.updateCursor();
    this.invalidate();
  }

  getTool(): DrawingTool {
    return this.tool;
  }

  /** Boolean shorthand kept for older callers: on = strong. */
  setMagnet(on: boolean): void {
    this.magnetMode = on ? 'strong' : 'off';
  }

  /** off / weak (snap to OHLC only within ~16px) / strong (always snap to the nearest bar and OHLC value). */
  setMagnetMode(mode: MagnetMode): void {
    this.magnetMode = mode;
  }

  getMagnetMode(): MagnetMode {
    return this.magnetMode;
  }

  /** Style new drawings of a tool start with (colour, width, dash, levels, ...), keyed by drawing type. */
  setToolDefaults(map: Partial<Record<string, DrawingStyle>>): void {
    this.toolDefaults = map;
  }

  bringToFront(id: string): void {
    const i = this.drawings.findIndex((d) => d.id === id);
    if (i < 0 || i === this.drawings.length - 1) return;
    this.drawings.push(this.drawings.splice(i, 1)[0] as Drawing);
    this.commitDrawings();
  }

  sendToBack(id: string): void {
    const i = this.drawings.findIndex((d) => d.id === id);
    if (i <= 0) return;
    this.drawings.unshift(this.drawings.splice(i, 1)[0] as Drawing);
    this.commitDrawings();
  }

  private cloneShifted(d: Drawing, bars: number): Drawing {
    return {
      ...d,
      id: newDrawingId(),
      points: d.points.map((p) => ({ time: p.time + bars * this.interval, price: p.price })),
      levels: d.levels ? [...d.levels] : undefined,
      levelColors: d.levelColors ? { ...d.levelColors } : undefined,
    };
  }

  /** Duplicate a drawing a few bars to the right, select the copy and return its id. */
  duplicateDrawing(id: string | null = this.selectedId): string | null {
    const d = this.drawings.find((q) => q.id === id);
    if (!d) return null;
    const c = this.cloneShifted(d, 3);
    this.drawings.push(c);
    this.select(c.id);
    this.commitDrawings();
    return c.id;
  }

  copyDrawing(id: string | null = this.selectedId): boolean {
    const d = this.drawings.find((q) => q.id === id);
    if (!d) return false;
    drawingClipboard = { ...d, points: d.points.map((p) => ({ ...p })) };
    return true;
  }

  hasCopiedDrawing(): boolean {
    return drawingClipboard !== null;
  }

  /** Paste the copied drawing (offset a few bars, so it is visible), select it and return its id. */
  pasteDrawing(): string | null {
    if (!drawingClipboard) return null;
    const c = this.cloneShifted(drawingClipboard, 3);
    delete c.locked;
    this.drawings.push(c);
    drawingClipboard = { ...c, points: c.points.map((p) => ({ ...p })) };
    this.select(c.id);
    this.commitDrawings();
    return c.id;
  }

  /** Move a drawing by whole bars and screen pixels (positive px = down). */
  nudgeDrawing(id: string, bars: number, px: number): void {
    const d = this.drawings.find((q) => q.id === id);
    const yScale = this.scene?.panes[0]?.yScale;
    if (!d || !yScale) return;
    this.replaceDrawing({
      ...d,
      points: d.points.map((p) => ({
        time: p.time + bars * this.interval,
        price: px ? yScale.fromPx(yScale.toPx(p.price) + px) : p.price,
      })),
    });
    this.commitDrawings();
  }

  /**
   * Keep the drawing tool active after a drawing is finished (default), so several lines can be drawn in a row.
   * Off: return to the crosshair after each drawing. Escape always leaves the tool. Measure is always one-shot.
   */
  setStayInDrawingMode(on: boolean): void {
    this.stayInDrawing = on;
  }

  setDrawingsLocked(on: boolean): void {
    this.locked = on;
  }

  setDrawingsHidden(on: boolean): void {
    this.drawingsHidden = on;
    if (on) this.select(null);
    this.invalidate();
  }

  setDrawingColor(color: string): void {
    this.drawingColor = color;
  }

  /** Replace all drawings (e.g. loaded for a symbol, undo/redo). Does not emit `drawings`. */
  /** The user is placing or dragging something right now. */
  get busy(): boolean {
    return this.creating !== null || this.drag !== null;
  }

  setDrawings(list: Drawing[]): void {
    this.drawings = list.map((d) => ({ ...d, points: d.points.map((p) => ({ ...p })) }));
    if (this.selectedId && !this.drawings.some((d) => d.id === this.selectedId)) this.select(null);
    this.invalidate();
  }

  getDrawings(): Drawing[] {
    return this.drawings.slice();
  }

  updateDrawing(id: string, patch: Partial<Omit<Drawing, 'id' | 'type'>>): void {
    const i = this.drawings.findIndex((d) => d.id === id);
    if (i < 0) return;
    this.drawings[i] = { ...(this.drawings[i] as Drawing), ...patch };
    this.commitDrawings();
  }

  removeDrawing(id: string): void {
    const before = this.drawings.length;
    this.drawings = this.drawings.filter((d) => d.id !== id);
    if (this.selectedId === id) this.select(null);
    if (this.drawings.length !== before) this.commitDrawings();
  }

  removeAllDrawings(): void {
    this.select(null);
    this.measureDrawing = null;
    this.creating = null;
    if (this.drawings.length === 0) return this.invalidate();
    this.drawings = [];
    this.commitDrawings();
  }

  select(id: string | null): void {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.emit('selection', id);
    this.invalidate();
  }

  getSelected(): string | null {
    return this.selectedId;
  }

  /** Like `setDrawings`, but as a change by the user: it is saved and can be undone. */
  replaceDrawings(list: Drawing[]): void {
    this.setDrawings(list);
    this.commitDrawings();
  }

  private commitDrawings(): void {
    this.emit('drawings', this.getDrawings());
    this.invalidate();
  }

  // ---------------------------------------------------------------- misc

  /**
   * Keyboard shortcuts (also callable by the host for global key handling). Arrows pan, +/-
   * and up/down zoom, Del removes the selected drawing, Esc cancels. Returns true if handled.
   */
  handleKey(
    e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'> & { shiftKey?: boolean },
  ): boolean {
    if (e.key === 'Escape' && this.drag?.kind === 'trade') {
      this.cancelGesture();
      this.updateCursor();
      return true;
    }
    const w = this.plotWidth();
    const sel = this.drawings.find((d) => d.id === this.selectedId);
    if (
      sel &&
      !this.locked &&
      !sel.locked &&
      !this.drawingsHidden &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      e.key.startsWith('Arrow')
    ) {
      // arrows nudge the selected drawing: one bar sideways, ~3px (Shift: 10x) up / down
      const k = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowLeft') this.nudgeDrawing(sel.id, -k, 0);
      else if (e.key === 'ArrowRight') this.nudgeDrawing(sel.id, k, 0);
      else this.nudgeDrawing(sel.id, 0, (e.key === 'ArrowUp' ? -3 : 3) * k);
      return true;
    }
    switch (e.key) {
      case 'ArrowLeft':
        this.panBy(w * 0.08);
        return true;
      case 'ArrowRight':
        this.panBy(-w * 0.08);
        return true;
      case 'ArrowUp':
      case '+':
      case '=':
        this.zoomAt(1.2, w);
        return true;
      case 'ArrowDown':
      case '-':
      case '_':
        this.zoomAt(1 / 1.2, w);
        return true;
      case 'Delete':
      case 'Backspace':
        if (this.selectedId) {
          this.removeDrawing(this.selectedId);
          return true;
        }
        return false;
      case 'Enter':
        if (this.creating) {
          this.finishPoly();
          return true;
        }
        return false;
      case 'Escape':
        if (this.creating) {
          this.creating = null;
        } else if (this.measureDrawing) {
          this.measureDrawing = null;
        } else if (this.selectedId) {
          this.select(null);
        } else if (isDrawingTool(this.tool)) {
          this.setToolInternal('crosshair');
        } else return false;
        this.invalidate();
        return true;
      default:
        return false;
    }
  }

  /** Focus the canvas so keyboard shortcuts reach the chart. */
  focus(): void {
    this.canvas?.focus({ preventScroll: true });
  }

  /**
   * Render the current frame into a new canvas with an optional title band on top (symbol,
   * interval, OHLC...). Returns null for backends without a canvas.
   */
  screenshot(title?: string, subtitle?: string): HTMLCanvasElement | null {
    if (!this.canvas || this.width <= 0) return null;
    this.renderer.render(this.buildScene(true));
    this.invalidate(); // the screen gets them back with the next frame
    const dpr = this.dpr;
    const band = title ? 40 : 0;
    const out = document.createElement('canvas');
    out.width = Math.round(this.width * dpr);
    out.height = Math.round((this.height + band) * dpr);
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = this.theme.background;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(this.canvas, 0, Math.round(band * dpr));
    if (title) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.theme.text;
      ctx.font = `600 14px ${this.theme.fontFamily}`;
      ctx.fillText(title, 12, band / 2);
      const tw = ctx.measureText(title).width;
      if (subtitle) {
        ctx.font = `12px ${this.theme.fontFamily}`;
        ctx.fillStyle = this.theme.textMuted;
        ctx.fillText(subtitle, 24 + tw, band / 2);
      }
      ctx.textAlign = 'right';
      ctx.font = `600 12px ${this.theme.fontFamily}`;
      ctx.fillStyle = this.theme.accent;
      ctx.fillText('openwick', this.width - 12, band / 2);
      ctx.fillStyle = this.theme.axisBorder;
      ctx.fillRect(0, band - 1, this.width, 1);
    }
    this.invalidate();
    return out;
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.stopFling();
    this.clearLongPress();
    clearInterval(this.clock);
    this.resizeObserver.disconnect();
    this.detachInput();
    this.detachMenu();
    this.renderer.destroy();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- layout & view

  private plotWidth(): number {
    return Math.max(1, this.width - this.axisW);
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

  /** The furthest one can zoom out. */
  private maxSpan(): number {
    const n = this.candles.length;
    const data = n
      ? (this.candles[n - 1] as Candle).time + this.interval - (this.candles[0] as Candle).time
      : 0;
    return Math.max(data * (this.moreHistory ? 2 : 1.5), this.interval * 60);
  }

  private clampView(from: number, to: number): TimeRange {
    const n = this.candles.length;
    const dataStart = n ? (this.candles[0] as Candle).time : 0;
    const dataEnd = n ? (this.candles[n - 1] as Candle).time + this.interval : this.interval;
    const [f, t] = clampRange(from, to, {
      minSpan: this.interval * MIN_VISIBLE_BARS,
      maxSpan: this.maxSpan(),
      dataStart,
      dataEnd,
    });
    return { from: f, to: t };
  }

  private panBy(dxPx: number): void {
    const span = this.view.to - this.view.from;
    const dt = -(dxPx / this.plotWidth()) * span;
    const [f, t] = panRange(this.view.from, this.view.to, dt);
    this.view = this.clampView(f, t);
    this.emitCrosshair();
    this.navigated();
  }

  private zoomAt(factor: number, anchorX: number): void {
    const span = this.view.to - this.view.from;
    const anchor = this.view.from + (anchorX / this.plotWidth()) * span;
    // Not past the limit: the window would move sideways instead.
    const k = Math.max(factor, Math.min(1, span / this.maxSpan()));
    const [f, t] = zoomRange(this.view.from, this.view.to, anchor, k);
    // Zooming out is for seeing more history, not more of the empty time ahead.
    const last = this.candles[this.candles.length - 1];
    const ahead = last ? last.time + this.interval + (t - f) * FUTURE_SHARE : t;
    const over = k < 1 ? Math.max(0, t - Math.max(this.view.to, ahead)) : 0;
    this.view = this.clampView(f - over, t - over);
    this.navigated();
  }

  private navigated(): void {
    this.invalidate();
    this.emit('navigate', { ...this.view });
  }

  private paneState(id: string): PaneState {
    let s = this.paneStates.get(id);
    if (!s) {
      s = { auto: true, t0: 0, t1: 1 };
      this.paneStates.set(id, s);
    }
    return s;
  }

  private paneIds(): string[] {
    return [MAIN, ...this.studies.filter((s) => s.pane === 'own').map((s) => s.id)];
  }

  /** Vertical layout of panes (top/height in CSS px). */
  private layoutPanes(): PaneLayout[] {
    const ids = this.paneIds();
    const avail = Math.max(1, this.height - this.axisH);
    const weights = ids.map(
      (id) => this.paneWeights.get(id) ?? (id === MAIN ? MAIN_PANE_WEIGHT : 1),
    );
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let heights = weights.map((w) => (w / total) * avail);
    // enforce a minimum height by taking from the main pane
    const minH = Math.min(MIN_PANE_H, avail / ids.length);
    heights = heights.map((h) => Math.max(h, minH));
    const over = heights.reduce((a, b) => a + b, 0) - avail;
    if (over > 0 && heights[0] !== undefined) heights[0] = Math.max(minH, heights[0] - over);
    const out: PaneLayout[] = [];
    let top = 0;
    ids.forEach((id, i) => {
      const h = Math.round(i === ids.length - 1 ? avail - top : (heights[i] as number));
      out.push({ id, top, height: Math.max(1, h) });
      top += h;
    });
    return out;
  }

  private displayCandles(): Candle[] {
    if (this.chartType !== 'heikin-ashi') return this.candles;
    if (!this.ha || this.ha.length !== this.candles.length) this.ha = heikinAshi(this.candles);
    return this.ha;
  }

  // ---------------------------------------------------------------- rendering

  /** Schedule a full repaint (scene rebuilt, base layer redrawn). */
  private invalidate(): void {
    this.schedule(2);
  }

  /**
   * Schedule a repaint of the crosshair only. The base layer (candles, studies, drawings, axes) is
   * reused, so pointer moves stay cheap however many elements are on the chart.
   */
  private invalidateOverlay(): void {
    this.schedule(1);
  }

  private schedule(level: 1 | 2): void {
    if (level > this.dirty) this.dirty = level;
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const mode = this.dirty;
      this.dirty = 0;
      if (this.destroyed || mode === 0) return;
      if (this.width <= 0 || this.height <= 0) return;
      const cached = this.scene;
      if (mode === 1 && cached && this.renderer.renderOverlay) {
        this.applyCrosshair(cached);
        this.renderer.renderOverlay(cached);
        return;
      }
      const scene = this.buildScene();
      this.renderer.render(scene);
      this.emitLayout(scene);
    });
  }

  private emitLayout(s: Scene): void {
    const layout: ChartLayout = {
      width: s.width,
      height: s.height,
      plotWidth: s.axisX,
      axisWidth: s.width - s.axisX,
      timeAxisHeight: s.timeAxis.h,
      panes: s.panes.map((p) => ({ id: p.id, top: p.rect.y, height: p.rect.h })),
    };
    const vkey = `${this.view.from}|${this.view.to}`;
    if (vkey !== this.lastViewKey) {
      this.lastViewKey = vkey;
      this.emit('view', { ...this.view });
    }
    const key = JSON.stringify(layout);
    if (key === this.lastLayoutKey) return;
    this.lastLayoutKey = key;
    this.emit('layout', layout);
  }

  private countdownText(): string | undefined {
    const last = this.candles[this.candles.length - 1];
    if (!last) return undefined;
    const remaining = last.time + this.interval - Date.now();
    if (remaining <= 0 || remaining > this.interval) return undefined;
    return formatCountdown(remaining);
  }

  private buildScene(withoutTrades = false): Scene {
    const trades = withoutTrades ? [] : this.shownTrades();
    const t = this.theme;
    const { from, to } = this.view;
    const candles = this.displayCandles();
    const raw = this.candles;
    const visible = visibleRange(candles, from, to, this.interval);
    const precision = this.getPrecision();
    const layouts = this.layoutPanes();
    const measureText = (s: string) => this.renderer.measureText(s);

    // --- y scales, ticks and axis tags per pane (independent of plot width)
    const panes: PaneScene[] = [];
    let volume: PriceScale | null = null;
    let maxLabel = 0;
    for (const L of layouts) {
      const rect: Rect = { x: 0, y: L.top, w: 0, h: L.height };
      const main = L.id === MAIN;
      const st = this.paneState(L.id);
      const studies = main
        ? this.studies.filter((s) => s.pane === 'price' && s.visible)
        : this.studies.filter((s) => s.id === L.id && s.visible);
      const own = main ? undefined : this.studies.find((s) => s.id === L.id);
      const mode: ScaleMode = main ? this.scaleMode : 'linear';
      const bottomPx = rect.y + rect.h;
      const topPx = rect.y;
      let base = 1;
      if (main) {
        const first = candles[visible.start] ?? candles[candles.length - 1];
        base = first ? first.close : 1;
      }
      const compared = main ? this.movedCompares(visible, base) : [];
      if (st.auto) {
        [st.t0, st.t1] = autoDomain({
          main,
          candles,
          visible,
          chartType: this.chartType,
          showVolume: this.showVolume,
          studies: compared.length ? [...studies, ...compared.map((c) => c.study)] : studies,
          own,
          mode,
          base,
        });
      }
      const yScale = new PriceScale(mode, st.t0, st.t1, bottomPx, topPx, base);
      let ticks = priceScaleTicks(yScale, L.height < 120 ? 22 : 34);
      const prec = own?.precision ?? 'price';
      if (!main && prec === 'volume')
        ticks = ticks.map((k) => ({ ...k, label: formatCompact(k.value) }));
      const lastIdx = raw.length - 1;
      const tags = studyTags(studies, yScale, lastIdx, main ? 'price' : prec, precision);
      if (main) {
        for (const { spec, study, last } of compared) {
          const y = yScale.toPx((study.plots[0] as PlotSpec).values[lastIdx] as number);
          if (!Number.isFinite(y)) continue;
          const text =
            mode === 'percent'
              ? formatPercent(toScaleSpace(yScale.fromPx(y), 'percent', base))
              : formatValue(last, pricePrecision(last));
          tags.push({ y, text, bg: spec.color, fg: '#ffffff' });
        }
        tags.push(
          ...priceTags({
            last: raw[lastIdx],
            yScale,
            mode,
            base,
            precision,
            theme: t,
            countdown: this.countdownText(),
            trades,
            activeTrade: this.activeTrade(),
            overlayLines: this.overlayLines,
          }),
        );
        if (this.showVolume) {
          let maxVol = 0;
          for (let i = visible.start; i < visible.end; i++) {
            const v = (raw[i] as Candle).volume;
            if (v > maxVol) maxVol = v;
          }
          volume = new PriceScale('linear', 0, maxVol || 1, bottomPx, bottomPx - rect.h * 0.18);
        }
      }
      for (const k of ticks) maxLabel = Math.max(maxLabel, measureText(k.label));
      for (const g of tags) maxLabel = Math.max(maxLabel, measureText(g.text) + (g.icon ? 14 : 0));
      panes.push({
        id: L.id,
        main,
        rect,
        yScale,
        ticks,
        studies: compared.length ? [...studies, ...compared.map((c) => c.study)] : studies,
        tags,
        ...(studies.some((s) => s.profile) && { profiles: this.profiles(studies, visible) }),
        crosshairTag: null,
      });
    }

    // --- price axis width from the widest label (stepped to avoid jitter)
    const want = Math.min(160, Math.max(56, Math.ceil((maxLabel + 22) / 8) * 8));
    if (Math.abs(want - this.axisW) >= 8 || want > this.axisW) this.axisW = want;
    const plotW = this.plotWidth();
    for (const p of panes) p.rect.w = plotW;
    const xScale = new LinearScale(from, to, 0, plotW);
    const timeAxis: Rect = { x: 0, y: this.height - this.axisH, w: this.width, h: this.axisH };
    const mainPane = panes[0] as PaneScene;

    // --- drawings (main pane)
    const ctx = {
      plot: mainPane.rect,
      xScale,
      yScale: mainPane.yScale,
      interval: this.interval,
      precision,
      measureText,
      fontSize: t.fontSize,
      candles: this.candles,
      up: t.up,
      down: t.down,
    };
    const drawings: DrawingGeom[] = [];
    if (!this.drawingsHidden) {
      for (const d of this.drawings) {
        if (d.hidden) continue;
        const g = resolveDrawing(d, ctx, d.id === this.selectedId, d.id === this.hoveredId);
        if (this.lastTouch) {
          g.touch = true;
          if (this.drag?.kind === 'handle' && this.drag.id === d.id)
            g.activeHandle = this.drag.index;
        }
        drawings.push(g);
      }
    }
    if (this.creating) {
      const g = resolveDrawing(this.creating, ctx, true, false);
      if (this.lastTouch) {
        g.touch = true;
        g.activeHandle = this.creating.points.length - 1;
      }
      drawings.push(g);
    }
    if (this.measureDrawing) drawings.push(resolveDrawing(this.measureDrawing, ctx, false, false));

    // --- markers
    const markers = placeMarkers({
      markers: this.markers,
      view: this.view,
      interval: this.interval,
      raw,
      candles,
      xScale,
      yScale: mainPane.yScale,
      hovered: this.hoveredMarker,
    });

    // --- last price line
    let lastPriceLine: Scene['lastPriceLine'] = null;
    const last = raw[raw.length - 1];
    if (last) {
      const y = mainPane.yScale.toPx(last.close);
      if (y >= mainPane.rect.y && y <= mainPane.rect.y + mainPane.rect.h)
        lastPriceLine = { y, color: last.close >= last.open ? t.up : t.down };
    }

    const overlayPx: NonNullable<Scene['overlayLines']> = [];
    for (const o of this.overlayLines) {
      const y = mainPane.yScale.toPx(o.price);
      if (y >= mainPane.rect.y && y <= mainPane.rect.y + mainPane.rect.h)
        overlayPx.push({ y, color: o.color });
    }

    this.placedTrades = placeTrades(
      trades,
      this.activeTrade(),
      { ...mainPane.rect, w: plotW },
      (v) => mainPane.yScale.toPx(v),
      measureText,
    );

    const xTarget = Math.max(2, Math.floor(plotW / 100));
    const scene: Scene = {
      width: this.width,
      height: this.height,
      theme: t,
      axisX: plotW,
      timeAxis,
      xScale,
      timeTicks: timeTicks(from, to, xTarget),
      candles,
      visible,
      interval: this.interval,
      chartType: this.chartType,
      volume,
      panes,
      lastPriceLine,
      overlayLines: overlayPx,
      trades: this.placedTrades,
      crosshair: null,
      drawings,
      markers,
      precision,
    };
    this.applyCrosshair(scene);
    this.scene = scene;
    return scene;
  }

  /** The compared markets as lines. Only what is on screen is calculated, and the newest value for the tag. */
  private movedCompares(
    visible: IndexRange,
    base: number,
  ): { spec: CompareSpec; study: StudySpec; last: number }[] {
    const n = this.candles.length;
    const out: { spec: CompareSpec; study: StudySpec; last: number }[] = [];
    for (const c of this.compares) {
      const f = c.visible ? compareFactor(c.values, this.candles, visible, base) : null;
      if (f === null) continue;
      if (c.moved.length !== n) c.moved = new Float64Array(n);
      // Between two updates of the host the chart may already have a newer bar.
      const last = c.values[Math.min(n, c.values.length) - 1] as number;
      const at = (i: number) => (i < c.values.length ? (c.values[i] as number) : last) * f;
      for (let i = Math.max(0, visible.start - 1); i < Math.min(n, visible.end + 1); i++)
        c.moved[i] = at(i);
      c.moved[n - 1] = at(n - 1);
      const plot: PlotSpec = { key: 'v', label: '', kind: 'line', values: c.moved, color: c.color };
      out.push({
        spec: c,
        study: { id: c.id, title: '', pane: 'price', visible: true, plots: [plot] },
        last,
      });
    }
    return out;
  }

  private profiles(studies: readonly StudySpec[], visible: IndexRange): PaneScene['profiles'] {
    const newest = this.candles[this.candles.length - 1];
    const out: NonNullable<PaneScene['profiles']> = [];
    for (const s of studies) {
      if (!s.profile) continue;
      const { rows, share } = s.profile;
      const first = this.candles[visible.start];
      const live = visible.end === this.candles.length ? newest : undefined;
      const key = [
        ...[this.dataRev, this.candles.length, visible.start, visible.end, first?.time],
        ...[live?.volume, live?.high, live?.low, live?.close, rows, share],
      ].join();
      let hit = this.profileCache.get(s.id);
      if (hit?.key !== key) {
        hit = { key, value: volumeProfile(this.candles, visible, rows, share) };
        this.profileCache.set(s.id, hit);
      }
      if (hit.value) out.push({ style: s.profile, data: hit.value });
    }
    return out;
  }

  /** (Re)compute the crosshair and its axis tags on `s` from the current pointer. */
  private applyCrosshair(s: Scene): void {
    const t = this.theme;
    const { panes, xScale, timeAxis, candles, precision } = s;
    const plotW = s.axisX;
    for (const pane of panes) pane.crosshairTag = null;
    s.crosshair = null;
    const p = this.pointer;
    // Touch editing shows the crosshair on the point being moved (the finger is offset from it).
    const touchEdit =
      !!p?.touch && (this.drag?.kind === 'handle' || this.drag?.kind === 'createMove');
    const dragging =
      this.drag && this.drag.kind !== 'pan' && this.drag.kind !== 'crosshair' && !touchEdit;
    // On touch the crosshair only shows after a long press (or while drawing), never while panning.
    const touchHidden = !!p?.touch && this.touchCrosshair === 'off' && !this.creating && !touchEdit;
    if (!p || touchHidden || dragging || p.x < 0 || p.x >= plotW || p.y < 0 || p.y >= timeAxis.y)
      return;
    const pane = panes.find((q) => p.y >= q.rect.y && p.y < q.rect.y + q.rect.h);
    const tm = xScale.fromPx(p.x);
    const idx = nearestIndex(candles, tm - this.interval / 2);
    const snapT = idx >= 0 ? (candles[idx] as Candle).time : tm;
    const x = idx >= 0 ? xScale.toPx(snapT + this.interval / 2) : p.x;
    s.crosshair = {
      x,
      y: pane ? p.y : null,
      timeLabel: formatCrosshairTime(snapT, this.interval),
      lines: !p.touch || this.drag !== null || this.touchCrosshair !== 'off' || !!this.creating,
    };
    if (!pane) return;
    const v = pane.yScale.fromPx(p.y);
    let text: string;
    if (pane.main && this.scaleMode === 'percent')
      text = formatPercent(toScaleSpace(v, 'percent', (pane.yScale as PriceScale).base));
    else if (pane.main) text = formatValue(v, precision);
    else {
      const st = this.studies.find((q) => q.id === pane.id);
      text = studyFormatter(st?.precision ?? 'price', precision)(v);
    }
    pane.crosshairTag = { y: p.y, text, bg: t.crosshairLabel, fg: t.onCrosshairLabel };
  }

  // ---------------------------------------------------------------- interaction

  private setToolInternal(tool: DrawingTool): void {
    this.setTool(tool);
    this.emit('tool', tool);
  }

  private paneAt(y: number): PaneScene | null {
    const s = this.scene;
    if (!s) return null;
    return s.panes.find((p) => y >= p.rect.y && y < p.rect.y + p.rect.h) ?? null;
  }

  private dividerAt(y: number): { upper: string; lower: string } | null {
    const s = this.scene;
    if (!s) return null;
    for (let i = 0; i < s.panes.length - 1; i++) {
      const a = s.panes[i] as PaneScene;
      const b = s.panes[i + 1] as PaneScene;
      if (Math.abs(y - (a.rect.y + a.rect.h)) <= DIVIDER_HIT) return { upper: a.id, lower: b.id };
    }
    return null;
  }

  /** Data-space anchor for a pointer position on the main pane (magnet snaps to OHLC). */
  private anchorAt(
    x: number,
    y: number,
    snapArg: MagnetMode | boolean = this.magnetMode,
    constrainFrom?: Anchor,
  ): Anchor | null {
    const s = this.scene;
    const pane = s?.panes[0];
    if (!s || !pane) return null;
    const mode: MagnetMode = snapArg === true ? 'strong' : snapArg === false ? 'off' : snapArg;
    let snap = mode !== 'off';
    if (constrainFrom) {
      // Shift: keep the length from the previous anchor but snap its angle to 15 degrees
      const ox = s.xScale.toPx(constrainFrom.time);
      const oy = pane.yScale.toPx(constrainFrom.price);
      const len = Math.hypot(x - ox, y - oy);
      const step = Math.PI / 12;
      const ang = Math.round(Math.atan2(y - oy, x - ox) / step) * step;
      x = ox + Math.cos(ang) * len;
      y = oy + Math.sin(ang) * len;
      snap = false;
    }
    let time = s.xScale.fromPx(x);
    let price = pane.yScale.fromPx(y);
    if (snap && this.candles.length) {
      const i = nearestIndex(this.candles, time - this.interval / 2);
      const c = this.candles[i];
      if (c) {
        time = c.time + this.interval / 2;
        let best = price;
        let bestD = Infinity;
        for (const v of [c.open, c.high, c.low, c.close]) {
          const d = Math.abs(pane.yScale.toPx(v) - y);
          if (d < bestD) {
            bestD = d;
            best = v;
          }
        }
        price = best;
        if (
          mode === 'weak' &&
          Math.hypot(s.xScale.toPx(time) - x, pane.yScale.toPx(price) - y) > WEAK_MAGNET_PX
        ) {
          time = s.xScale.fromPx(x);
          price = pane.yScale.fromPx(y);
        }
      }
    }
    return { time, price };
  }

  /** Previous anchor of the drawing being created when Shift is held (angle constraint), else undefined. */
  private constrainBase(p: PointerInfo): Anchor | undefined {
    const d = this.creating;
    if (!p.shift || !d || toolDef(d.type).anchors === 'free') return undefined;
    return d.points[d.points.length - 2];
  }

  private hitDrawing(p: Pt, touch = false): { geom: DrawingGeom; hit: DrawingHit } | null {
    const s = this.scene;
    if (!s || this.drawingsHidden) return null;
    // topmost first; the selected drawing's handles take priority
    const list = s.drawings.filter(
      (g) => g.drawing !== this.creating && g.drawing !== this.measureDrawing,
    );
    const sel = list.find((g) => g.drawing.id === this.selectedId);
    if (sel) {
      const hit = hitTestDrawing(sel, p, true, touch);
      if (hit) return { geom: sel, hit };
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const g = list[i] as DrawingGeom;
      const hit = hitTestDrawing(g, p, false, touch);
      if (hit) return { geom: g, hit };
    }
    return null;
  }

  private markerAt(p: Pt): MarkerGeom | null {
    const s = this.scene;
    if (!s) return null;
    for (let i = s.markers.length - 1; i >= 0; i--) {
      const m = s.markers[i] as MarkerGeom;
      if (Math.abs(m.x - p.x) <= 8 && Math.abs(m.y - p.y) <= 9) return m;
    }
    return null;
  }

  private setHoveredMarker(id: string | null): void {
    if (this.hoveredMarker === id) return;
    this.hoveredMarker = id;
    this.emit('markerHover', id ? (this.markers.find((m) => m.id === id) ?? null) : null);
    this.invalidate();
  }

  /** An anchor in CSS px on the main pane. */
  private anchorPx(a: Anchor): Pt | null {
    const s = this.scene;
    const pane = s?.panes[0];
    return s && pane ? { x: s.xScale.toPx(a.time), y: pane.yScale.toPx(a.price) } : null;
  }

  /** Touch editing: where the point being moved or placed is (the crosshair goes there, not under the finger). */
  private touchEditPx(): Pt | null {
    if (!this.lastTouch) return null;
    const dr = this.drag;
    if (dr?.kind === 'handle' && dr.rel) {
      const a = this.drawings.find((q) => q.id === dr.id)?.points[dr.index];
      return a ? this.anchorPx(a) : null;
    }
    const d = this.creating;
    if (d && toolDef(d.type).anchors !== 'free') {
      const a = d.points[d.points.length - 1];
      return a ? this.anchorPx(a) : null;
    }
    return null;
  }

  private startCreate(type: DrawingType, p: PointerInfo, a: Anchor): void {
    this.createDragged = false;
    const def = toolDef(type);
    const d: Drawing = {
      id: newDrawingId(),
      type,
      points: [a],
      color: type === 'measure' ? this.theme.line : this.drawingColor,
      ...(type === 'measure' ? {} : styleOf(this.toolDefaults[type] ?? {})),
    };
    if (def.anchors === 1) {
      this.finishCreate(d);
      return;
    }
    // the last point floats under the pointer until it is placed (freehand tools collect points instead)
    if (def.anchors !== 'free') d.points.push({ ...a });
    this.creating = d;
    this.drag = { kind: 'create', x0: p.x, y0: p.y };
  }

  /** Fix the floating point of the drawing being created and either finish it or start the next point. */
  private placePoint(a: Anchor): void {
    const d = this.creating;
    if (!d) return;
    const def = toolDef(d.type);
    this.createDragged = false;
    d.points[d.points.length - 1] = a;
    if (def.anchors === 'free') {
      this.finishCreate(d);
      return;
    }
    const needed = def.anchors === 'poly' ? Infinity : (def.place ?? def.anchors);
    if (d.points.length >= needed) this.finishCreate(d);
    else d.points.push({ ...a });
  }

  /** Finish a polyline-style drawing (double-click / Enter): drop the floating point and duplicates. */
  private finishPoly(): void {
    const d = this.creating;
    if (!d || toolDef(d.type).anchors !== 'poly') return;
    const pts: Anchor[] = [];
    for (const q of d.points.slice(0, -1)) {
      const last = pts[pts.length - 1];
      if (!last || last.time !== q.time || last.price !== q.price) pts.push(q);
    }
    if (pts.length < 2) {
      this.creating = null;
      this.drag = null;
      this.invalidate();
      return;
    }
    d.points = pts;
    this.finishCreate(d);
  }

  private finishCreate(d: Drawing): void {
    this.creating = null;
    const def = toolDef(d.type);
    if (def.complete) d.points = def.complete(d.points);
    if (d.type === 'measure') {
      this.measureDrawing = d;
    } else {
      this.drawings.push(d);
      this.select(d.id);
      this.commitDrawings();
      if (def.needsText) this.emit('textRequest', { id: d.id, text: d.text ?? '' });
    }
    if (isDrawingTool(this.tool) && (!this.stayInDrawing || d.type === 'measure')) {
      this.setToolInternal('crosshair');
    }
    this.invalidate();
  }

  private onDown(p: PointerInfo): void {
    this.stopFling();
    if (p.touch) {
      this.touchStart = { x: p.x, y: p.y, t: performance.now() };
      this.panSamples = [{ x: p.x, t: performance.now() }];
      // A crosshair is on screen: the finger moves it (a tap without moving hides it).
      if (
        this.touchCrosshair !== 'off' &&
        !this.creating &&
        !isDrawingTool(this.tool) &&
        this.scene &&
        p.x < this.scene.axisX &&
        p.y < this.scene.timeAxis.y
      ) {
        this.touchCrosshair = 'tracking';
        this.pointer = p;
        this.drag = { kind: 'crosshair', moved: false };
        this.emitCrosshair();
        this.invalidate();
        return;
      }
    }
    this.pointer = p;
    this.lastTouch = p.touch;
    const s = this.scene;
    if (!s) return;
    this.measureDrawing = this.creating?.type === 'measure' ? this.measureDrawing : null;

    if (p.y >= s.timeAxis.y) {
      this.drag = { kind: 'timeAxis', lastX: p.x };
      return;
    }
    if (p.x >= s.axisX) {
      const pane = this.paneAt(p.y);
      if (pane) this.drag = { kind: 'priceAxis', paneId: pane.id, lastY: p.y };
      return;
    }
    const div = this.dividerAt(p.y);
    if (div) {
      this.drag = { kind: 'divider', ...div, lastY: p.y };
      return;
    }
    const pane = this.paneAt(p.y);
    if (!pane) return;

    // touch: the finger drags the floating point by its offset; placing happens on a tap (see onUp)
    if (pane.main && this.downOnTrade(p, true)) {
      this.invalidate();
      return;
    }
    if (this.creating && p.touch && toolDef(this.creating.type).anchors !== 'free') {
      const last = this.creating.points[this.creating.points.length - 1];
      const o = (last && this.anchorPx(last)) ?? { x: p.x, y: p.y };
      this.drag = { kind: 'createMove', x0: p.x, y0: p.y, ox: o.x, oy: o.y, moved: false };
      this.invalidate();
      return;
    }
    // second click of a click-click drawing
    if (this.creating) {
      const a = this.anchorAt(p.x, p.y, this.magnetMode, this.constrainBase(p));
      if (a) this.placePoint(a);
      this.invalidate();
      return;
    }
    // Touch with a drawing tool on: touching an existing drawing selects or edits it instead of starting a new one.
    const onDrawing =
      p.touch && pane.main && isDrawingTool(this.tool) && !!this.hitDrawing(p, true);
    if (pane.main && !onDrawing && (isDrawingTool(this.tool) || (p.shift && !p.touch))) {
      const a = this.anchorAt(p.x, p.y);
      if (a) {
        const type: DrawingType = isDrawingTool(this.tool) ? this.tool : 'measure';
        this.select(null);
        this.startCreate(type, p, a);
        this.invalidate();
        return;
      }
    }
    // Touch: a drawing has to be selected (tap) before it can be edited; until then the finger scrolls the chart.
    let tap: string | null = null;
    if (pane.main) {
      const hit = this.hitDrawing(p, p.touch);
      if (hit && p.touch && hit.geom.drawing.id !== this.selectedId) {
        tap = hit.geom.drawing.id;
      } else if (hit) {
        const d = hit.geom.drawing;
        this.select(d.id);
        if (!this.locked && !d.locked) {
          if (hit.hit.kind === 'handle') {
            const o = p.touch ? this.anchorPx(d.points[hit.hit.index] as Anchor) : null;
            this.drag = {
              kind: 'handle',
              id: d.id,
              index: hit.hit.index,
              before: d,
              ...(o ? { rel: { x0: p.x, y0: p.y, ox: o.x, oy: o.y } } : {}),
            };
            if (o) this.pointer = { ...p, ...o };
          } else
            this.drag = {
              kind: 'move',
              id: d.id,
              x0: p.x,
              y0: p.y,
              origPx: d.points.map((q) => ({
                x: s.xScale.toPx(q.time),
                y: pane.yScale.toPx(q.price),
              })),
              before: d,
            };
        }
        this.invalidate();
        return;
      }
    }
    if (pane.main && !p.touch && !p.shift && this.downOnTrade(p, false)) {
      this.invalidate();
      return;
    }
    if (!p.touch) this.select(null);
    this.drag = {
      kind: 'pan',
      lastX: p.x,
      lastY: p.y,
      paneId: pane.id,
      ...(p.touch ? { tap } : {}),
    };
    this.updateCursor('grabbing');
    if (p.touch) {
      // Hold still to turn the finger into a crosshair (like the native trading apps).
      this.clearLongPress();
      this.longPress = setTimeout(() => {
        this.longPress = null;
        if (this.drag?.kind !== 'pan') return;
        this.drag = { kind: 'crosshair', moved: true };
        this.touchCrosshair = 'tracking';
        (navigator as Navigator & { vibrate?: (ms: number) => boolean }).vibrate?.(8);
        this.emitCrosshair();
        this.invalidate();
      }, LONG_PRESS_MS);
    }
  }

  private clearLongPress(): void {
    if (this.longPress) clearTimeout(this.longPress);
    this.longPress = null;
  }

  private stopFling(): void {
    if (this.flingRaf) cancelAnimationFrame(this.flingRaf);
    this.flingRaf = 0;
  }

  /** Keeps scrolling after a flick and slows down. */
  private startFling(v: number): void {
    this.stopFling();
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      v *= Math.pow(FLING_FRICTION, dt / 16);
      if (Math.abs(v) < 0.02 || this.destroyed) {
        this.flingRaf = 0;
        return;
      }
      this.panBy(v * dt);
      this.flingRaf = requestAnimationFrame(step);
    };
    this.flingRaf = requestAnimationFrame(step);
  }

  private onMove(p: PointerInfo, pressed: boolean): void {
    if (
      p.touch &&
      this.touchStart &&
      Math.hypot(p.x - this.touchStart.x, p.y - this.touchStart.y) > TAP_SLOP_PX
    ) {
      this.clearLongPress();
      if (this.drag?.kind === 'crosshair') this.drag.moved = true;
    }
    this.pointer = p;
    const s = this.scene;
    if (this.creating && this.drag?.kind !== 'createMove') {
      const a = this.anchorAt(p.x, p.y, this.magnetMode, this.constrainBase(p));
      const d = this.creating;
      if (a && toolDef(d.type).anchors === 'free') {
        if (pressed) {
          const last = d.points[d.points.length - 1];
          const s2 = this.scene;
          const lp =
            last && s2
              ? { x: s2.xScale.toPx(last.time), y: s2.panes[0]!.yScale.toPx(last.price) }
              : null;
          if (!lp || Math.hypot(lp.x - p.x, lp.y - p.y) >= 3) d.points.push(a);
        }
      } else if (a) {
        d.points[d.points.length - 1] = a;
      }
    }
    const drag = this.drag;
    if (drag && pressed && s) {
      switch (drag.kind) {
        case 'crosshair':
          this.emitCrosshair();
          break;
        case 'pan': {
          if (p.touch) {
            const now = performance.now();
            this.panSamples.push({ x: p.x, t: now });
            while (
              this.panSamples.length > 2 &&
              now - (this.panSamples[0] as { t: number }).t > 100
            )
              this.panSamples.shift();
          }
          this.panBy(p.x - drag.lastX);
          const st = this.paneState(drag.paneId);
          const pane = s.panes.find((q) => q.id === drag.paneId);
          if (!st.auto && pane) {
            const dt = ((p.y - drag.lastY) / pane.rect.h) * (st.t1 - st.t0);
            st.t0 += dt;
            st.t1 += dt;
          }
          drag.lastX = p.x;
          drag.lastY = p.y;
          break;
        }
        case 'priceAxis': {
          const st = this.paneState(drag.paneId);
          if (st.auto) {
            st.auto = false;
            if (drag.paneId === MAIN) this.emit('scale', { mode: this.scaleMode, auto: false });
          }
          const factor = Math.exp(-(p.y - drag.lastY) * 0.006);
          [st.t0, st.t1] = scaleRangeAround(st.t0, st.t1, (st.t0 + st.t1) / 2, factor);
          drag.lastY = p.y;
          break;
        }
        case 'timeAxis':
          this.zoomAt(Math.exp((p.x - drag.lastX) * 0.005), this.plotWidth());
          drag.lastX = p.x;
          break;
        case 'divider': {
          const a = s.panes.find((q) => q.id === drag.upper);
          const b = s.panes.find((q) => q.id === drag.lower);
          if (a && b) {
            const dy = p.y - drag.lastY;
            const ha = Math.max(MIN_PANE_H, a.rect.h + dy);
            const hb = Math.max(MIN_PANE_H, a.rect.h + b.rect.h - ha);
            const ids = this.paneIds();
            const layouts = this.layoutPanes();
            // convert current pixel heights into weights so only these two panes change
            for (const L of layouts) this.paneWeights.set(L.id, L.height);
            this.paneWeights.set(a.id, ha);
            this.paneWeights.set(b.id, hb);
            for (const id of [...this.paneWeights.keys()])
              if (!ids.includes(id)) this.paneWeights.delete(id);
            a.rect.h = ha;
            b.rect.y = a.rect.y + ha;
            b.rect.h = hb;
            drag.lastY = p.y;
          }
          break;
        }
        case 'handle': {
          const d = this.drawings.find((q) => q.id === drag.id);
          const base = p.shift
            ? (d?.points[drag.index - 1] ?? d?.points[drag.index + 1])
            : undefined;
          const r = drag.rel;
          const a = r
            ? this.anchorAt(r.ox + p.x - r.x0, r.oy + p.y - r.y0, this.magnetMode, base)
            : this.anchorAt(p.x, p.y, this.magnetMode, base);
          if (d && a) {
            const pts = d.points.slice();
            pts[drag.index] = a;
            this.replaceDrawing({ ...d, points: pts });
          }
          break;
        }
        case 'createMove': {
          const d = this.creating;
          if (!d) break;
          if (Math.hypot(p.x - drag.x0, p.y - drag.y0) > TAP_SLOP_PX) drag.moved = true;
          if (!drag.moved) break;
          const a = this.anchorAt(
            drag.ox + p.x - drag.x0,
            drag.oy + p.y - drag.y0,
            this.magnetMode,
          );
          if (a) {
            d.points[d.points.length - 1] = a;
            this.createDragged = true;
          }
          break;
        }
        case 'move': {
          const d = this.drawings.find((q) => q.id === drag.id);
          if (d) {
            const dx = p.x - drag.x0;
            const dy = p.y - drag.y0;
            const pts = drag.origPx
              .map((q) => this.anchorAt(q.x + dx, q.y + dy, false))
              .filter((q): q is Anchor => q !== null);
            if (pts.length === d.points.length) this.replaceDrawing({ ...d, points: pts });
          }
          break;
        }
        case 'trade': {
          const pane = s.panes.find((q) => q.main);
          if (!pane || (!drag.line && Math.abs(p.y - drag.y0) < 3)) break;
          const y = Math.min(
            pane.rect.y + pane.rect.h - 1,
            Math.max(pane.rect.y + 1, drag.startY + p.y - drag.y0),
          );
          drag.line = this.tradeHandlers?.move(drag.id, pane.yScale.fromPx(y)) ?? drag.line;
          break;
        }
        case 'tradeAction':
        case 'create':
          break;
      }
      const edit = this.touchEditPx();
      if (edit) this.pointer = { ...p, ...edit };
    } else {
      this.updateHover(p);
    }
    this.emitCrosshair();
    // Hovering and the crosshair under a finger only move the crosshair; every other gesture changes the base layer.
    if (this.drag && this.drag.kind !== 'crosshair' && pressed) this.invalidate();
    else if (this.creating) this.invalidate();
    else this.invalidateOverlay();
  }

  private replaceDrawing(d: Drawing): void {
    const i = this.drawings.findIndex((q) => q.id === d.id);
    if (i >= 0) this.drawings[i] = d;
  }

  private onUp(p: PointerInfo): void {
    const drag = this.drag;
    this.drag = null;
    this.clearLongPress();
    let isTap = false;
    if (p.touch) {
      const start = this.touchStart;
      this.touchStart = null;
      isTap =
        !!start &&
        Math.hypot(p.x - start.x, p.y - start.y) <= TAP_SLOP_PX &&
        performance.now() - start.t < 300;
      if (drag?.kind === 'crosshair') {
        if (!drag.moved && isTap) {
          // a tap hides the crosshair
          this.touchCrosshair = 'off';
          this.pointer = null;
          this.emitCrosshair();
        } else {
          this.touchCrosshair = 'sticky';
          this.pointer = p;
        }
        this.invalidate();
        return;
      }
      // no double tap while drawing: two quick taps there place two points
      if (isTap && !this.creating && !isDrawingTool(this.tool)) {
        const now = performance.now();
        const prev = this.lastTap;
        if (
          prev &&
          now - prev.t < DOUBLE_TAP_MS &&
          Math.hypot(p.x - prev.x, p.y - prev.y) < DOUBLE_TAP_PX
        ) {
          this.lastTap = null;
          this.onDoubleTap(p);
          return;
        }
        this.lastTap = { x: p.x, y: p.y, t: now };
      }
      if (drag?.kind === 'pan' && !isTap) {
        const a = this.panSamples[0];
        const b = this.panSamples[this.panSamples.length - 1];
        if (a && b && b.t - a.t > 0 && performance.now() - b.t < 60) {
          const v = (b.x - a.x) / (b.t - a.t);
          if (Math.abs(v) > FLING_MIN_V) this.startFling(v);
        }
      }
    }
    if (!drag) return;
    switch (drag.kind) {
      case 'trade':
        if (drag.line) {
          this.droppedTrade = drag.line;
          this.tradeHandlers?.drop(drag.id, drag.line.price);
        }
        break;
      case 'tradeAction': {
        const hit = hitTrade(this.placedTrades, p.x, p.y, p.touch);
        if (hit?.trade.line.id === drag.id && hit.chip?.action === drag.action)
          this.tradeHandlers?.action(drag.id, drag.action);
        break;
      }
      case 'create': {
        const d = this.creating;
        if (!d) break;
        if (toolDef(d.type).anchors === 'free') {
          if (d.points.length >= 2) this.finishCreate(d);
          else this.creating = null;
        } else if (Math.hypot(p.x - drag.x0, p.y - drag.y0) >= 4) {
          const a = this.anchorAt(p.x, p.y, this.magnetMode, this.constrainBase(p));
          if (a) this.placePoint(a);
        }
        break;
      }
      case 'createMove': {
        const d = this.creating;
        if (!d || drag.moved) break;
        // A tap places the point: where the finger dragged it to, or (no drag since the last point) at the tap.
        const last = d.points[d.points.length - 1];
        const a =
          this.createDragged && last ? { ...last } : this.anchorAt(p.x, p.y, this.magnetMode);
        if (a) this.placePoint(a);
        break;
      }
      case 'pan':
        if (isTap && drag.tap !== undefined) this.select(drag.tap);
        break;
      case 'handle':
      case 'move': {
        const d = this.drawings.find((q) => q.id === drag.id);
        if (d && JSON.stringify(d.points) !== JSON.stringify(drag.before.points))
          this.commitDrawings();
        break;
      }
      case 'divider':
        this.emit('paneWeights', this.getPaneWeights());
        break;
      default:
        break;
    }
    this.updateHover(p);
    const edit = this.touchEditPx();
    if (edit) this.pointer = { ...p, ...edit };
    this.invalidate();
  }

  private cancelGesture(): void {
    this.clearLongPress();
    if (this.drag?.kind === 'crosshair') this.touchCrosshair = 'off';
    if (this.drag?.kind === 'create') this.creating = null;
    this.drag = null;
    this.invalidate();
  }

  /** Double tap: on the axes like a double click; on the chart back to the latest bars with auto scale. */
  private onDoubleTap(p: PointerInfo): void {
    const s = this.scene;
    if (!s) return;
    if (p.y >= s.timeAxis.y || p.x >= s.axisX || this.creating || this.hitDrawing(p)) {
      this.onDblClick(p);
      return;
    }
    this.touchCrosshair = 'off';
    this.pointer = null;
    this.fitContent();
    this.navigated();
    this.setAutoScale(true);
    this.emitCrosshair();
  }

  private onDblClick(p: PointerInfo): void {
    const s = this.scene;
    if (!s) return;
    if (p.y >= s.timeAxis.y) {
      this.fitContent();
      this.navigated();
      return;
    }
    if (p.x >= s.axisX) {
      const pane = this.paneAt(p.y);
      if (pane) this.setAutoScale(true, pane.id);
      return;
    }
    if (this.creating) {
      this.finishPoly();
      return;
    }
    const hit = this.hitDrawing(p);
    if (hit && toolDef(hit.geom.drawing.type).needsText && !this.locked) {
      this.emit('textRequest', { id: hit.geom.drawing.id, text: hit.geom.drawing.text ?? '' });
    }
  }

  private updateHover(p: PointerInfo): void {
    const s = this.scene;
    if (!s) return;
    let cursor: string | undefined;
    let hovered: string | null = null;
    let marker: string | null = null;
    let trade: string | null = null;
    if (p.y >= s.timeAxis.y) cursor = 'ew-resize';
    else if (p.x >= s.axisX) cursor = 'ns-resize';
    else if (this.dividerAt(p.y)) cursor = 'row-resize';
    else if (!isDrawingTool(this.tool) && !this.creating) {
      const pane = this.paneAt(p.y);
      if (pane?.main) {
        const onTrade = this.tradeHandlers && hitTrade(this.placedTrades, p.x, p.y, p.touch);
        const hit = onTrade?.chip ? null : this.hitDrawing(p);
        if (onTrade && !hit) {
          const { line } = onTrade.trade;
          trade = line.id;
          if (onTrade.chip?.action) cursor = 'pointer';
          else if (line.draggable || onTrade.chip?.drag) cursor = 'ns-resize';
        } else if (hit) {
          hovered = hit.geom.drawing.id;
          cursor = this.locked ? 'pointer' : hit.hit.kind === 'handle' ? 'grab' : 'move';
        } else {
          const m = this.markerAt(p);
          if (m) {
            marker = m.marker.id;
            cursor = 'pointer';
          }
        }
      }
    }
    if (hovered !== this.hoveredId) {
      this.hoveredId = hovered;
      this.invalidate();
    }
    if (trade !== this.hoveredTrade) {
      this.hoveredTrade = trade;
      this.invalidate();
    }
    this.setHoveredMarker(marker);
    this.updateCursor(cursor);
  }

  private updateCursor(override?: string): void {
    if (!this.canvas) return;
    const base = this.tool === 'cursor' ? 'default' : 'crosshair';
    this.canvas.style.cursor = override ?? base;
  }

  private emitCrosshair(): void {
    const s = this.scene;
    const p = this.pointer;
    let info: CrosshairInfo = { index: null, time: null, value: null, paneId: null };
    if (s && p && p.x >= 0 && p.x < s.axisX && p.y < s.timeAxis.y) {
      const tm = s.xScale.fromPx(p.x);
      const n = this.candles.length;
      const first = this.candles[0];
      const last = this.candles[n - 1];
      let index: number | null = null;
      if (first && last && tm >= first.time && tm < last.time + this.interval)
        index = nearestIndex(this.candles, tm - this.interval / 2);
      const pane = this.paneAt(p.y);
      info = {
        index,
        time: index !== null ? (this.candles[index] as Candle).time : tm,
        value: pane ? pane.yScale.fromPx(p.y) : null,
        paneId: pane?.id ?? null,
      };
    }
    const key = `${info.index}|${info.paneId}|${this.candles.length}|${this.candles[this.candles.length - 1]?.close}`;
    if (key === this.lastCrosshairKey && info.index !== null) return;
    this.lastCrosshairKey = key;
    this.emit('crosshair', info);
  }
}
