import type { Rect } from './renderer';
import type { PlacedTrade } from './trade-lines';
import type { AxisTag, MarkerGeom, PaneScene, Renderer, Scene } from './renderer';
import type { Theme } from './theme';
import { isCloseOnly, type Candle, type PlotSpec, type StudySpec } from './types';
import type { DrawingGeom } from './drawings';
import { formatValue } from './math/format';
import { clipLine, type Pt } from './math/geometry';

/**
 * Canvas2D backend. Works in device pixels for crisp output: 1px lines are snapped to the
 * device pixel grid (+0.5 centre) and candle bodies to whole device pixels.
 */
export class Canvas2DRenderer implements Renderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private font = '';
  private readonly textWidths = new Map<string, number>();
  /** Copy of the last base layer (everything but the crosshair), blitted by `renderOverlay`. */
  private readonly base: HTMLCanvasElement = document.createElement('canvas');
  private baseCtx: CanvasRenderingContext2D;
  private baseValid = false;

  constructor(canvas?: HTMLCanvasElement) {
    this.canvas = canvas ?? document.createElement('canvas');
    this.canvas.style.display = 'block';
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    const baseCtx = this.base.getContext('2d', { alpha: false });
    if (!baseCtx) throw new Error('Canvas 2D context unavailable');
    this.baseCtx = baseCtx;
  }

  resize(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.baseValid = false;
  }

  clearTextCache(): void {
    this.textWidths.clear();
    this.baseValid = false;
  }

  measureText(text: string): number {
    let w = this.textWidths.get(text);
    if (w === undefined) {
      this.ctx.save();
      this.ctx.font = this.font || '11px sans-serif';
      w = this.ctx.measureText(text).width;
      this.ctx.restore();
      if (this.textWidths.size > 2000) this.textWidths.clear();
      this.textWidths.set(text, w);
    }
    return w;
  }

  /** Snap a CSS coordinate to the centre of a device pixel (for 1 device px lines). */
  private snap(v: number): number {
    return (Math.floor(v * this.dpr) + 0.5) / this.dpr;
  }

  private prepare(s: Scene): void {
    const { ctx, dpr } = this;
    const t = s.theme;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `${t.fontSize}px ${t.fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
  }

  render(s: Scene): void {
    this.paint(s);
    // The copy for the crosshair is made when the pointer moves (renderOverlay): zooming and panning do not need it.
    this.baseValid = false;
    this.prepare(s);
    this.drawOverlay(s);
  }

  /** Everything but the crosshair. */
  private paint(s: Scene): void {
    const { ctx, dpr } = this;
    const t = s.theme;
    const font = `${t.fontSize}px ${t.fontFamily}`;
    if (font !== this.font) {
      this.font = font;
      this.textWidths.clear();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = t.background;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.prepare(s);

    for (const pane of s.panes) this.drawPane(s, pane);

    // pane separators
    ctx.fillStyle = t.paneSeparator;
    for (let i = 1; i < s.panes.length; i++) {
      const p = s.panes[i] as PaneScene;
      ctx.fillRect(0, Math.round(p.rect.y * dpr) / dpr, s.width, 1 / dpr);
    }

    this.drawPriceAxes(s);
    this.drawTimeAxis(s);
  }

  /** Keep the frame without the crosshair, so that pointer moves can skip painting it. */
  private keepBase(): void {
    const { base } = this;
    if (base.width !== this.canvas.width || base.height !== this.canvas.height) {
      base.width = this.canvas.width;
      base.height = this.canvas.height;
    }
    this.baseCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.baseCtx.drawImage(this.canvas, 0, 0);
    this.baseValid = true;
  }

  renderOverlay(s: Scene): void {
    const { ctx } = this;
    if (this.baseValid) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.base, 0, 0);
    } else {
      this.paint(s);
      this.keepBase();
    }
    this.prepare(s);
    this.drawOverlay(s);
  }

  /** Everything that follows the pointer, drawn over the base layer. */
  private drawOverlay(s: Scene): void {
    const { ctx } = this;
    const t = s.theme;
    const c = s.crosshair;
    if (c && c.lines) {
      ctx.lineWidth = 1 / this.dpr;
      ctx.strokeStyle = t.crosshair;
      ctx.setLineDash([4, 4]);
      for (const pane of s.panes) {
        const r = pane.rect;
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        ctx.beginPath();
        const x = this.snap(c.x);
        ctx.moveTo(x, r.y);
        ctx.lineTo(x, r.y + r.h);
        if (c.y !== null && c.y >= r.y && c.y < r.y + r.h) {
          const y = this.snap(c.y);
          ctx.moveTo(r.x, y);
          ctx.lineTo(r.x + r.w, y);
        }
        ctx.stroke();
        ctx.restore();
      }
      ctx.setLineDash([]);
    }
    for (const pane of s.panes) {
      if (!pane.crosshairTag) continue;
      const r = pane.rect;
      ctx.save();
      ctx.beginPath();
      ctx.rect(s.axisX, r.y, s.width - s.axisX, r.h);
      ctx.clip();
      this.tag(s, pane, pane.crosshairTag);
      ctx.restore();
    }
    if (c) this.drawTimeLabel(s, c);
    const hovered = s.markers.find((m) => m.hovered);
    if (hovered) this.drawMarkerTooltip(s, hovered);
  }

  // ------------------------------------------------------------------ panes

  private drawPane(s: Scene, pane: PaneScene): void {
    const { ctx } = this;
    const t = s.theme;
    const r = pane.rect;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();

    // grid
    ctx.lineWidth = 1 / this.dpr;
    ctx.strokeStyle = t.grid;
    ctx.beginPath();
    for (const tick of pane.ticks) {
      const y = this.snap(pane.yScale.toPx(tick.value));
      ctx.moveTo(r.x, y);
      ctx.lineTo(r.x + r.w, y);
    }
    for (const tick of s.timeTicks) {
      const x = this.snap(s.xScale.toPx(tick.value));
      ctx.moveTo(x, r.y);
      ctx.lineTo(x, r.y + r.h);
    }
    ctx.stroke();

    for (const p of pane.profiles ?? []) this.drawProfile(t, pane, p);
    if (pane.main && s.volume) this.drawVolume(s, pane);

    for (const study of pane.studies) this.drawStudy(s, pane, study);

    if (pane.main) {
      this.drawSeries(s, pane);
      if (s.lastPriceLine) {
        ctx.lineWidth = 1 / this.dpr;
        ctx.strokeStyle = s.lastPriceLine.color;
        ctx.setLineDash([1, 2]);
        ctx.beginPath();
        const y = this.snap(s.lastPriceLine.y);
        ctx.moveTo(r.x, y);
        ctx.lineTo(r.x + r.w, y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (s.overlayLines?.length) {
        ctx.lineWidth = 1 / this.dpr;
        for (const o of s.overlayLines) {
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = o.color;
          ctx.beginPath();
          const y = this.snap(o.y);
          ctx.moveTo(r.x, y);
          ctx.lineTo(r.x + r.w, y);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      for (const g of s.drawings) this.drawDrawing(s, g, r);
      for (const m of s.markers) this.drawMarker(s, m);
      for (const p of s.trades ?? []) this.drawTradeLine(r, p);
      for (const p of s.trades ?? []) this.drawTradeLabel(s, p);
    } else {
      // pane title watermark-ish is rendered by the host legend
    }

    ctx.restore();
  }

  private drawTradeLine(r: Rect, p: PlacedTrade): void {
    const { ctx } = this;
    const { line } = p;
    const y = this.snap(p.y);
    ctx.lineWidth = p.active ? 1.5 : 1 / this.dpr;
    ctx.strokeStyle = line.color;
    ctx.globalAlpha = line.quiet && !p.active ? 0.55 : 1;
    ctx.setLineDash(line.solid ? [] : [5, 4]);
    ctx.beginPath();
    ctx.moveTo(r.x, y);
    ctx.lineTo(r.x + r.w, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  private drawTradeLabel(s: Scene, { line, label }: PlacedTrade): void {
    const { ctx } = this;
    if (!label) return;
    const top = Math.round(label.y * this.dpr) / this.dpr;
    ctx.save();
    this.roundRect(label.x, top, label.w, label.h, 4);
    ctx.fillStyle = s.theme.background;
    ctx.fill();
    ctx.save();
    ctx.clip();
    label.chips.forEach((c, i) => {
      const { chip } = c;
      const mid = top + label.h / 2;
      if (chip.fill) {
        ctx.fillStyle = chip.fill;
        ctx.fillRect(c.x, top, c.w, label.h);
      } else if (i > 0 && !label.chips[i - 1]?.chip.fill) {
        ctx.fillStyle = line.color;
        ctx.globalAlpha = 0.35;
        ctx.fillRect(c.x, top + 4, 1, label.h - 8);
        ctx.globalAlpha = 1;
      }
      const color = chip.fill ? '#ffffff' : (chip.color ?? line.color);
      if (chip.text === '×') {
        const x = c.x + c.w / 2;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(x - 3.5, mid - 3.5);
        ctx.lineTo(x + 3.5, mid + 3.5);
        ctx.moveTo(x + 3.5, mid - 3.5);
        ctx.lineTo(x - 3.5, mid + 3.5);
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.fillText(chip.text, c.x + 7, mid + 0.5);
      }
    });
    ctx.restore();
    ctx.lineWidth = 1;
    ctx.strokeStyle = line.color;
    this.roundRect(label.x + 0.5, top + 0.5, label.w - 1, label.h - 1, 4);
    ctx.stroke();
    ctx.restore();
  }

  /** Candle body width in device px, odd so a 1px wick centres exactly. */
  private bodyWidthDev(s: Scene): { candleDev: number; bodyDev: number } {
    const candleDev = Math.abs(s.xScale.toPx(s.interval) - s.xScale.toPx(0)) * this.dpr;
    let bodyDev = Math.max(1, Math.floor(candleDev * 0.72));
    if (bodyDev % 2 === 0) bodyDev += 1;
    if (bodyDev > candleDev && candleDev >= 1) bodyDev = Math.max(1, bodyDev - 2);
    return { candleDev, bodyDev };
  }

  /** More than one bar per device pixel. */
  private dense(s: Scene): boolean {
    return this.bodyWidthDev(s).candleDev < 1;
  }

  private centerDev(s: Scene, time: number): number {
    return Math.floor(s.xScale.toPx(time + s.interval / 2) * this.dpr);
  }

  private drawSeries(s: Scene, pane: PaneScene): void {
    const dense = this.bodyWidthDev(s).candleDev < 2;
    if (dense && !isCloseOnly(s.chartType)) {
      this.drawCompressedCandles(s, pane);
      return;
    }
    switch (s.chartType) {
      case 'line':
      case 'area':
      case 'step-line':
        this.drawLineSeries(s, pane, s.chartType);
        break;
      case 'baseline':
        this.drawBaseline(s, pane);
        break;
      case 'columns':
        this.drawColumns(s, pane);
        break;
      case 'high-low':
        this.drawHighLow(s, pane);
        break;
      case 'volume-candles':
        this.drawCandles(s, pane, false, this.volumeWidths(s));
        break;
      case 'bars':
        this.drawBars(s, pane);
        break;
      default:
        this.drawCandles(s, pane, s.chartType === 'hollow');
    }
  }

  /**
   * Body width of a bar by its volume, in device px. The widest ones fill their place; a few far larger volumes than the
   * rest are not allowed to make all others thin. Null where the market has no volume.
   */
  private volumeWidths(s: Scene): ((c: Candle) => number) | null {
    const { candles, visible } = s;
    const all = new Float64Array(visible.end - visible.start);
    for (let i = visible.start; i < visible.end; i++)
      all[i - visible.start] = (candles[i] as Candle).volume;
    all.sort();
    const full = all[Math.floor((all.length - 1) * 0.95)] || all[all.length - 1];
    if (!full) return null;
    const max = Math.max(1, Math.floor(this.bodyWidthDev(s).candleDev * 0.94));
    // At least wider than the wick where there is room.
    const least = max >= 5 ? 3 : 1;
    return (c) => {
      const w = Math.max(least, Math.round(max * Math.sqrt(Math.min(1, c.volume / full))));
      // odd, so the wick is in the middle
      return w % 2 ? w : w - 1;
    };
  }

  private drawHighLow(s: Scene, pane: PaneScene): void {
    const { dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    const { bodyDev } = this.bodyWidthDev(s);
    const up: number[] = [];
    const down: number[] = [];
    for (let i = visible.start; i < visible.end; i++) {
      const c = candles[i] as Candle;
      const top = Math.round(y.toPx(c.high) * dpr);
      const h = Math.max(1, Math.round(y.toPx(c.low) * dpr) - top);
      (c.close >= c.open ? up : down).push(this.centerDev(s, c.time) - (bodyDev - 1) / 2, top, h);
    }
    this.fillColumns(up, theme.up, bodyDev);
    this.fillColumns(down, theme.down, bodyDev);
  }

  /** From the bottom of the pane to the close, coloured by the change from the bar before. */
  private drawColumns(s: Scene, pane: PaneScene): void {
    const { dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    const { bodyDev } = this.bodyWidthDev(s);
    const bottom = Math.round((pane.rect.y + pane.rect.h) * dpr);
    const up: number[] = [];
    const down: number[] = [];
    let col = NaN;
    for (let i = visible.end - 1; i >= visible.start; i--) {
      const c = candles[i] as Candle;
      const cx = this.centerDev(s, c.time);
      // Several bars in one pixel: the newest one.
      if (cx === col) continue;
      col = cx;
      const top = Math.round(y.toPx(c.close) * dpr);
      const before = candles[i - 1]?.close ?? c.open;
      (c.close >= before ? up : down).push(cx - (bodyDev - 1) / 2, top, Math.max(1, bottom - top));
    }
    this.fillColumns(up, theme.up, bodyDev);
    this.fillColumns(down, theme.down, bodyDev);
  }

  private drawCandles(
    s: Scene,
    pane: PaneScene,
    hollow: boolean,
    width: ((c: Candle) => number) | null = null,
  ): void {
    const { ctx, dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    if (visible.end <= visible.start) return;
    const usual = this.bodyWidthDev(s).bodyDev;
    const up = new Path2D();
    const down = new Path2D();
    const upWick = new Path2D();
    const downWick = new Path2D();
    for (let i = visible.start; i < visible.end; i++) {
      const c = candles[i] as Candle;
      const bodyDev = width ? width(c) : usual;
      const half = (bodyDev - 1) / 2;
      const isUp = c.close >= c.open;
      const cx = this.centerDev(s, c.time);
      const hi = Math.round(y.toPx(c.high) * dpr);
      const lo = Math.round(y.toPx(c.low) * dpr);
      const top = Math.round(y.toPx(Math.max(c.open, c.close)) * dpr);
      const bot = Math.max(top + 1, Math.round(y.toPx(Math.min(c.open, c.close)) * dpr));
      const wick = isUp ? upWick : downWick;
      const body = isUp ? up : down;
      if (hollow && isUp && bodyDev >= 3) {
        // wick above and below the hollow body only
        wick.rect(cx / dpr, hi / dpr, 1 / dpr, Math.max(0, top - hi) / dpr);
        wick.rect(cx / dpr, bot / dpr, 1 / dpr, Math.max(0, lo - bot) / dpr);
        const x0 = cx - half;
        body.rect(x0 / dpr, top / dpr, bodyDev / dpr, 1 / dpr);
        body.rect(x0 / dpr, (bot - 1) / dpr, bodyDev / dpr, 1 / dpr);
        body.rect(x0 / dpr, top / dpr, 1 / dpr, (bot - top) / dpr);
        body.rect((x0 + bodyDev - 1) / dpr, top / dpr, 1 / dpr, (bot - top) / dpr);
      } else {
        wick.rect(cx / dpr, Math.min(hi, lo) / dpr, 1 / dpr, Math.max(1, lo - hi) / dpr);
        body.rect((cx - half) / dpr, top / dpr, bodyDev / dpr, (bot - top) / dpr);
      }
    }
    ctx.fillStyle = theme.up;
    ctx.fill(upWick);
    ctx.fill(up);
    ctx.fillStyle = theme.down;
    ctx.fill(downWick);
    ctx.fill(down);
  }

  /**
   * Level of detail for dense views (< 2 device px per bar): one 1-device-px column per pixel
   * spanning the column's low..high, coloured by its net direction. Keeps 10k+ visible bars cheap.
   */
  private drawCompressedCandles(s: Scene, pane: PaneScene): void {
    const { dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    const up: number[] = [];
    const down: number[] = [];
    let col = NaN;
    let hi = 0;
    let lo = 0;
    let open = 0;
    let close = 0;
    const flush = () => {
      if (Number.isNaN(col)) return;
      const top = Math.round(y.toPx(hi) * dpr);
      const bot = Math.round(y.toPx(lo) * dpr);
      (close >= open ? up : down).push(col, top, Math.max(1, bot - top));
    };
    for (let i = visible.start; i < visible.end; i++) {
      const c = candles[i] as Candle;
      const cx = this.centerDev(s, c.time);
      if (cx !== col) {
        flush();
        col = cx;
        hi = c.high;
        lo = c.low;
        open = c.open;
      } else {
        if (c.high > hi) hi = c.high;
        if (c.low < lo) lo = c.low;
      }
      close = c.close;
    }
    flush();
    this.fillColumns(up, theme.up);
    this.fillColumns(down, theme.down);
  }

  /**
   * Columns of one device pixel: `x, top, height` one after the other. Whole pixels need no smoothing, which makes this
   * many times faster than filling or stroking one path with all of them.
   */
  private fillColumns(cols: readonly number[], color: string, width = 1): void {
    const { ctx } = this;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = color;
    for (let i = 0; i < cols.length; i += 3)
      ctx.fillRect(cols[i] as number, cols[i + 1] as number, width, cols[i + 2] as number);
    ctx.restore();
  }

  /**
   * A line with several values per device pixel: every column is painted from its lowest to its highest value, reaching
   * to where the column before ended, so there are no holes.
   */
  private drawDenseLine(
    s: Scene,
    y: { toPx(v: number): number },
    start: number,
    end: number,
    value: (i: number) => number,
    color: string,
    lineWidth: number,
  ): void {
    const { dpr } = this;
    const { candles, xScale } = s;
    const half = s.interval / 2;
    const w = Math.max(1, Math.round(lineWidth * dpr));
    const cols: number[] = [];
    let col = NaN;
    let min = 0;
    let max = 0;
    let last = NaN;
    const flush = () => {
      if (Number.isNaN(col)) return;
      const top = Math.round(y.toPx(max) * dpr - w / 2);
      const bottom = Math.round(y.toPx(min) * dpr - w / 2) + w;
      cols.push(col, top, Math.max(w, bottom - top));
    };
    for (let i = start; i < end; i++) {
      const v = value(i);
      if (!Number.isFinite(v)) {
        flush();
        col = NaN;
        last = NaN;
        continue;
      }
      const c = Math.floor(xScale.toPx((candles[i] as Candle).time + half) * dpr);
      if (c !== col) {
        flush();
        col = c;
        min = Number.isNaN(last) ? v : Math.min(v, last);
        max = Number.isNaN(last) ? v : Math.max(v, last);
      } else if (v < min) min = v;
      else if (v > max) max = v;
      last = v;
    }
    flush();
    this.fillColumns(cols, color);
  }

  private drawBars(s: Scene, pane: PaneScene): void {
    const { ctx, dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    const { bodyDev } = this.bodyWidthDev(s);
    const tick = Math.max(1, Math.floor(bodyDev / 2));
    const thick = bodyDev >= 7 ? 2 : 1;
    const up = new Path2D();
    const down = new Path2D();
    for (let i = visible.start; i < visible.end; i++) {
      const c = candles[i] as Candle;
      const p = c.close >= c.open ? up : down;
      const cx = this.centerDev(s, c.time);
      const hi = Math.round(y.toPx(c.high) * dpr);
      const lo = Math.round(y.toPx(c.low) * dpr);
      const o = Math.round(y.toPx(c.open) * dpr);
      const cl = Math.round(y.toPx(c.close) * dpr);
      p.rect(cx / dpr, hi / dpr, thick / dpr, Math.max(1, lo - hi) / dpr);
      p.rect((cx - tick) / dpr, o / dpr, tick / dpr, thick / dpr);
      p.rect((cx + thick) / dpr, cl / dpr, tick / dpr, thick / dpr);
    }
    ctx.fillStyle = theme.up;
    ctx.fill(up);
    ctx.fillStyle = theme.down;
    ctx.fill(down);
  }

  /** The line of the closes, and the same closed along `bottom`. Null when there is nothing to show. */
  private closePath(
    s: Scene,
    y: { toPx(v: number): number },
    bottom: number,
    step = false,
  ): { line: Path2D; fill: Path2D; start: number; end: number } | null {
    const { candles, visible } = s;
    const start = Math.max(0, visible.start - 1);
    const end = Math.min(candles.length, visible.end + 1);
    if (end - start < 1) return null;
    const line = new Path2D();
    let firstX = 0;
    let last: { x: number; y: number } | null = null;
    this.forEachPoint(
      s,
      start,
      end,
      (i) => (candles[i] as Candle).close,
      (x, v) => {
        const yy = y.toPx(v);
        if (!last) {
          line.moveTo(x, yy);
          firstX = x;
        } else {
          if (step) line.lineTo(x, last.y);
          line.lineTo(x, yy);
        }
        last = { x, y: yy };
      },
    );
    const fill = new Path2D(line);
    fill.lineTo((last as { x: number } | null)?.x ?? 0, bottom);
    fill.lineTo(firstX, bottom);
    fill.closePath();
    return { line, fill, start, end };
  }

  private strokeCloses(
    s: Scene,
    y: { toPx(v: number): number },
    p: { line: Path2D; start: number; end: number },
    color: string,
  ): void {
    const { ctx } = this;
    if (this.dense(s)) {
      const at = (i: number) => (s.candles[i] as Candle).close;
      this.drawDenseLine(s, y, p.start, p.end, at, color, 2);
      return;
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke(p.line);
  }

  private drawLineSeries(s: Scene, pane: PaneScene, type: 'line' | 'area' | 'step-line'): void {
    const { ctx } = this;
    const { theme } = s;
    const bottom = pane.rect.y + pane.rect.h;
    const p = this.closePath(s, pane.yScale, bottom, type === 'step-line');
    if (!p) return;
    if (type === 'area') {
      const grad = ctx.createLinearGradient(0, pane.rect.y, 0, bottom);
      grad.addColorStop(0, theme.areaTop);
      grad.addColorStop(1, theme.areaBottom);
      ctx.fillStyle = grad;
      ctx.fill(p.fill);
    }
    this.strokeCloses(s, pane.yScale, p, theme.line);
  }

  private drawBaseline(s: Scene, pane: PaneScene): void {
    const { ctx } = this;
    const { x, y, w, h } = pane.rect;
    const mid = Math.round(y + h / 2);
    const p = this.closePath(s, pane.yScale, mid);
    if (!p) return;
    for (const [top, height, color] of [
      [y, mid - y, s.theme.up],
      [mid, y + h - mid, s.theme.down],
    ] as const) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, top, w, height);
      ctx.clip();
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = color;
      ctx.fill(p.fill);
      ctx.globalAlpha = 1;
      this.strokeCloses(s, pane.yScale, p, color);
      ctx.restore();
    }
    ctx.save();
    ctx.setLineDash([2, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = s.theme.crosshair;
    ctx.beginPath();
    ctx.moveTo(x, mid + 0.5);
    ctx.lineTo(x + w, mid + 0.5);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Visit line points in [start,end). When bars are denser than one device pixel, each pixel
   * column emits only its first/min/max/last values (M4 decimation), which looks identical.
   * `gap` is called for non-finite values (pen up).
   */
  private forEachPoint(
    s: Scene,
    start: number,
    end: number,
    value: (i: number) => number,
    emit: (x: number, v: number) => void,
    gap?: () => void,
  ): void {
    const { candles, xScale, interval } = s;
    if (!this.dense(s)) {
      for (let i = start; i < end; i++) {
        const v = value(i);
        if (!Number.isFinite(v)) {
          gap?.();
          continue;
        }
        emit(xScale.toPx((candles[i] as Candle).time + interval / 2), v);
      }
      return;
    }
    const dpr = this.dpr;
    let col = NaN;
    let x = 0;
    let first = 0;
    let min = 0;
    let max = 0;
    let last = 0;
    let minFirst = true;
    const flush = () => {
      if (Number.isNaN(col)) return;
      emit(x, first);
      emit(x, minFirst ? min : max);
      emit(x, minFirst ? max : min);
      emit(x, last);
      col = NaN;
    };
    for (let i = start; i < end; i++) {
      const v = value(i);
      if (!Number.isFinite(v)) {
        flush();
        gap?.();
        continue;
      }
      const px = xScale.toPx((candles[i] as Candle).time + interval / 2);
      const c = Math.floor(px * dpr);
      if (c !== col) {
        flush();
        col = c;
        x = px;
        first = min = max = last = v;
        minFirst = true;
      } else {
        if (v < min) {
          min = v;
          minFirst = false;
        }
        if (v > max) {
          max = v;
          minFirst = true;
        }
        last = v;
      }
    }
    flush();
  }

  /** Volume by price, from the right edge to the left. The rows outside of the value area are paler. */
  private drawProfile(
    t: Theme,
    pane: PaneScene,
    p: NonNullable<PaneScene['profiles']>[number],
  ): void {
    const { ctx, dpr } = this;
    const { style, data: d } = p;
    const right = Math.round((pane.rect.x + pane.rect.w) * dpr);
    const full = pane.rect.w * dpr * style.width;
    const edge = (row: number) => Math.round(pane.yScale.toPx(d.min + row * d.step) * dpr);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let r = 0; r < d.up.length; r++) {
      const top = edge(r + 1);
      // One pixel between the rows where there is room.
      const h = Math.max(1, edge(r) - top - (edge(r) - top > 3 ? 1 : 0));
      const all = Math.round((((d.up[r] as number) + (d.down[r] as number)) / d.max) * full);
      const down = Math.round(((d.down[r] as number) / d.max) * full);
      ctx.globalAlpha = r >= d.from && r <= d.to ? 0.42 : 0.18;
      ctx.fillStyle = t.up;
      ctx.fillRect(right - all, top, all - down, h);
      ctx.fillStyle = t.down;
      ctx.fillRect(right - down, top, down, h);
    }
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = '#ffa94d';
    const y = Math.round(pane.yScale.toPx(d.min + (d.poc + 0.5) * d.step) * dpr);
    ctx.fillRect(Math.round(pane.rect.x * dpr), y, right - Math.round(pane.rect.x * dpr), 1);
    ctx.restore();
  }

  private drawVolume(s: Scene, pane: PaneScene): void {
    const { dpr } = this;
    const vs = s.volume;
    if (!vs) return;
    const { candles, visible, theme } = s;
    const { bodyDev, candleDev } = this.bodyWidthDev(s);
    const w = candleDev < 3 ? Math.max(1, Math.floor(candleDev)) : bodyDev;
    const half = Math.floor((w - 1) / 2);
    const base = Math.round(vs.toPx(0) * dpr);
    const up: number[] = [];
    const down: number[] = [];
    let col = NaN;
    let vol = 0;
    let isUp = true;
    const flush = () => {
      if (Number.isNaN(col)) return;
      const top = Math.round(vs.toPx(vol) * dpr);
      if (base - top >= 1) (isUp ? up : down).push(col - half, top, base - top);
    };
    // dense views keep the largest volume per pixel column
    for (let i = visible.start; i < visible.end; i++) {
      const c = candles[i] as Candle;
      const cx = this.centerDev(s, c.time);
      if (cx !== col) {
        flush();
        col = cx;
        vol = c.volume;
        isUp = c.close >= c.open;
      } else if (c.volume > vol) {
        vol = c.volume;
        isUp = c.close >= c.open;
      }
    }
    flush();
    this.fillColumns(up, theme.volumeUp, w);
    this.fillColumns(down, theme.volumeDown, w);
    void pane;
  }

  private drawStudy(s: Scene, pane: PaneScene, st: StudySpec): void {
    const { ctx } = this;
    const y = pane.yScale;
    const r = pane.rect;
    // hline fill (e.g. RSI 30..70)
    if (st.fill && 'hlines' in st.fill && st.hlines && st.hlines.length >= 2) {
      const a = y.toPx((st.hlines[0] as { value: number }).value);
      const b = y.toPx((st.hlines[1] as { value: number }).value);
      ctx.fillStyle = st.fill.color;
      ctx.fillRect(r.x, Math.min(a, b), r.w, Math.abs(b - a));
    }
    if (st.fill && 'a' in st.fill) {
      const pa = st.plots.find((p) => p.key === (st.fill as { a: string }).a);
      const pb = st.plots.find((p) => p.key === (st.fill as { b: string }).b);
      if (pa && pb) this.fillBetween(s, pane, pa, pb, st.fill.color);
    }
    for (const h of st.hlines ?? []) {
      ctx.strokeStyle = h.color;
      ctx.lineWidth = 1 / this.dpr;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      const yy = this.snap(y.toPx(h.value));
      ctx.moveTo(r.x, yy);
      ctx.lineTo(r.x + r.w, yy);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const p of st.plots) {
      if (p.kind === 'line') this.drawPlotLine(s, pane, p);
      else this.drawHistogram(s, pane, p);
    }
  }

  private drawPlotLine(s: Scene, pane: PaneScene, p: PlotSpec): void {
    const { ctx } = this;
    const { candles, visible } = s;
    const y = pane.yScale;
    const start = Math.max(0, visible.start - 1);
    const end = Math.min(candles.length, p.values.length, visible.end + 1);
    if (this.dense(s) && !p.dashed) {
      const at = (i: number) => p.values[i] as number;
      this.drawDenseLine(s, y, start, end, at, p.color, p.lineWidth ?? 1.5);
      return;
    }
    ctx.beginPath();
    let pen = false;
    this.forEachPoint(
      s,
      start,
      end,
      (i) => p.values[i] as number,
      (x, v) => {
        const yy = y.toPx(v);
        if (pen) ctx.lineTo(x, yy);
        else ctx.moveTo(x, yy);
        pen = true;
      },
      () => {
        pen = false;
      },
    );
    ctx.strokeStyle = p.color;
    ctx.lineWidth = p.lineWidth ?? 1.5;
    if (p.dashed) ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawHistogram(s: Scene, pane: PaneScene, p: PlotSpec): void {
    const { dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    const { bodyDev, candleDev } = this.bodyWidthDev(s);
    const w = candleDev < 3 ? Math.max(1, Math.floor(candleDev)) : bodyDev;
    const half = Math.floor((w - 1) / 2);
    const base = Math.round(y.toPx(0) * dpr);
    const pos: number[] = [];
    const neg: number[] = [];
    const end = Math.min(visible.end, p.values.length);
    let col = NaN;
    let val = 0;
    let isPos = true;
    const flush = () => {
      if (Number.isNaN(col)) return;
      const top = Math.round(y.toPx(val) * dpr);
      const y0 = Math.min(top, base);
      const h = Math.max(1, Math.abs(base - top));
      (isPos ? pos : neg).push(col - half, y0, h);
    };
    // dense views keep the largest magnitude per pixel column
    for (let i = visible.start; i < end; i++) {
      const v = p.values[i] as number;
      if (!Number.isFinite(v)) continue;
      const c = candles[i] as Candle;
      const cx = this.centerDev(s, c.time);
      if (cx !== col || Math.abs(v) > Math.abs(val)) {
        if (cx !== col) flush();
        col = cx;
        val = v;
        isPos = p.kind === 'volume' ? c.close >= c.open : v >= 0;
      }
    }
    flush();
    const vol = p.kind === 'volume';
    this.fillColumns(pos, vol ? theme.volumeUp : p.color, w);
    this.fillColumns(neg, vol ? theme.volumeDown : (p.colorNeg ?? p.color), w);
  }

  private fillBetween(s: Scene, pane: PaneScene, a: PlotSpec, b: PlotSpec, color: string): void {
    const { ctx } = this;
    const { candles, visible } = s;
    const y = pane.yScale;
    const start = Math.max(0, visible.start - 1);
    const end = Math.min(candles.length, a.values.length, b.values.length, visible.end + 1);
    ctx.fillStyle = color;
    // Dense views need one point per pixel column: the outer edge of both lines there.
    const dense = this.dense(s);
    let xs: number[] = [];
    let tops: number[] = [];
    let bottoms: number[] = [];
    const flush = () => {
      if (xs.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(xs[0] as number, tops[0] as number);
        for (let k = 1; k < xs.length; k++) ctx.lineTo(xs[k] as number, tops[k] as number);
        for (let k = xs.length - 1; k >= 0; k--) ctx.lineTo(xs[k] as number, bottoms[k] as number);
        ctx.closePath();
        ctx.fill();
      }
      xs = [];
      tops = [];
      bottoms = [];
    };
    let col = NaN;
    for (let i = start; i < end; i++) {
      const va = a.values[i] as number;
      const vb = b.values[i] as number;
      if (!Number.isFinite(va) || !Number.isFinite(vb)) {
        flush();
        col = NaN;
        continue;
      }
      const x = s.xScale.toPx((candles[i] as Candle).time + s.interval / 2);
      const ya = y.toPx(va);
      const yb = y.toPx(vb);
      const c = dense ? Math.floor(x * this.dpr) : NaN;
      if (c === col) {
        const k = xs.length - 1;
        tops[k] = Math.min(tops[k] as number, ya, yb);
        bottoms[k] = Math.max(bottoms[k] as number, ya, yb);
        continue;
      }
      col = c;
      xs.push(x);
      tops.push(dense ? Math.min(ya, yb) : ya);
      bottoms.push(dense ? Math.max(ya, yb) : yb);
    }
    flush();
  }

  // ------------------------------------------------------------------ drawings & markers

  /**
   * A line of a drawing, only as far as it can be seen. Zoomed in, a drawing can be a million pixels long, and the browser
   * works out every single dash of it, also the ones outside.
   */
  private strokeVisible(pts: readonly Pt[], view: Rect): void {
    const { ctx } = this;
    let done = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] as Pt;
      const b = pts[i] as Pt;
      const c = clipLine(a, b, view);
      if (c) {
        ctx.lineDashOffset = done + c.skipped;
        ctx.beginPath();
        ctx.moveTo(c.a.x, c.a.y);
        ctx.lineTo(c.b.x, c.b.y);
        ctx.stroke();
      }
      done += Math.hypot(b.x - a.x, b.y - a.y);
    }
    ctx.lineDashOffset = 0;
  }

  private drawDrawing(s: Scene, g: DrawingGeom, pane: Rect): void {
    const { ctx } = this;
    const t = s.theme;
    const d = g.drawing;
    const active = g.selected || g.hovered;
    const dash = d.dash === 'dashed' ? [6, 4] : d.dash === 'dotted' ? [1.5, 4] : [];
    // A bit larger than what can be seen, so that the ends are not visible.
    const view = { x: pane.x - 32, y: pane.y - 32, w: pane.w + 64, h: pane.h + 64 };
    const inside = (p: Pt) =>
      p.x >= view.x && p.x <= view.x + view.w && p.y >= view.y && p.y <= view.y + view.h;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'middle';
    for (const sh of g.shapes) {
      const color = sh.color ?? d.color;
      const alpha = sh.alpha ?? 1;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = (sh.width ?? d.width ?? 1.5) + (active && sh.k !== 'label' ? 0.5 : 0);
      const dashes = sh.dash ?? dash;
      ctx.setLineDash(dashes);
      if (sh.k === 'line') {
        ctx.globalAlpha = alpha;
        this.strokeVisible([sh.a, sh.b], view);
      } else if (sh.k === 'poly') {
        if (sh.pts.length === 0) continue;
        ctx.beginPath();
        sh.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        if (sh.closed) ctx.closePath();
        if (sh.fill) {
          ctx.globalAlpha = Math.min(1, sh.fill * alpha);
          ctx.fill();
        }
        if (!sh.noStroke) {
          ctx.globalAlpha = alpha;
          if (dashes.length && !sh.pts.every(inside))
            this.strokeVisible(sh.closed ? [...sh.pts, sh.pts[0] as Pt] : sh.pts, view);
          else ctx.stroke();
        }
      } else {
        const box = sh.box;
        if (!box) continue;
        ctx.globalAlpha = 1;
        ctx.setLineDash([]);
        const size = sh.size ?? t.fontSize;
        ctx.font = `500 ${size}px ${t.fontFamily}`;
        ctx.textAlign = 'left';
        if (sh.bg) {
          ctx.fillStyle = sh.bg;
          this.roundRect(box.x, box.y, box.w, box.h, 4);
          ctx.fill();
        } else if (sh.halo) {
          // subtle backing so level text stays legible over candles
          ctx.globalAlpha = 0.7;
          ctx.fillStyle = t.background;
          this.roundRect(box.x, box.y, box.w, box.h, 3);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = sh.fg ?? (sh.bg ? '#ffffff' : color);
        ctx.fillText(sh.text, box.x + (sh.bg ? 6 : 2), box.y + box.h / 2 + 0.5);
        if (active && !sh.bg) {
          ctx.globalAlpha = 0.6;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.strokeRect(box.x, box.y, box.w, box.h);
        }
      }
    }
    ctx.restore();
    ctx.font = `${t.fontSize}px ${t.fontFamily}`;
    if (active && d.type !== 'measure') {
      g.pts.forEach((p, i) => {
        const on = g.activeHandle === i;
        ctx.beginPath();
        ctx.arc(p.x, p.y, g.touch ? (on ? 7 : 6) : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = on ? (g.selected ? t.selection : d.color) : t.background;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = g.selected ? t.selection : d.color;
        ctx.stroke();
      });
    }
  }

  private arrowHead(x: number, y: number, angle: number, color: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-7, -4);
    ctx.lineTo(-7, 4);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private drawMarker(s: Scene, m: MarkerGeom): void {
    const { ctx } = this;
    const t = s.theme;
    const side = m.marker.side;
    const color = side === 'buy' ? t.buy : side === 'sell' ? t.sell : t.close;
    if (m.hovered) {
      const right = s.axisX;
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      const line = (y: number | null, c: string, label: string) => {
        if (y === null) return;
        ctx.strokeStyle = c;
        ctx.beginPath();
        ctx.moveTo(m.x, y);
        ctx.lineTo(right, y);
        ctx.stroke();
        ctx.fillStyle = c;
        ctx.textAlign = 'right';
        ctx.fillText(label, right - 6, y - 8);
      };
      line(m.entryY, t.textMuted, 'Entry');
      line(m.stopY, t.sell, 'Stop');
      line(m.targetY, t.buy, 'Target');
      ctx.setLineDash([]);
    }
    const sz = m.hovered ? 7 : 6;
    ctx.fillStyle = color;
    ctx.beginPath();
    if (side === 'buy') {
      ctx.moveTo(m.x, m.y - sz);
      ctx.lineTo(m.x + sz, m.y + sz * 0.75);
      ctx.lineTo(m.x - sz, m.y + sz * 0.75);
    } else if (side === 'sell') {
      ctx.moveTo(m.x, m.y + sz);
      ctx.lineTo(m.x + sz, m.y - sz * 0.75);
      ctx.lineTo(m.x - sz, m.y - sz * 0.75);
    } else {
      ctx.arc(m.x, m.y, sz * 0.7, 0, Math.PI * 2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = t.background;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  private drawMarkerTooltip(s: Scene, m: MarkerGeom): void {
    const { ctx } = this;
    const t = s.theme;
    const mk = m.marker;
    const lines = [
      `${mk.side.toUpperCase()}  ${formatValue(mk.price, s.precision)}`,
      ...(mk.label ? [mk.label] : []),
      ...(mk.text ? [mk.text] : []),
      ...(mk.stop != null ? [`Stop ${formatValue(mk.stop, s.precision)}`] : []),
      ...(mk.target != null ? [`Target ${formatValue(mk.target, s.precision)}`] : []),
    ];
    const w = Math.max(...lines.map((l) => this.measureText(l))) + 20;
    const h = lines.length * 16 + 10;
    let x = m.x + 12;
    if (x + w > s.axisX - 4) x = m.x - 12 - w;
    let y = m.y - h / 2;
    y = Math.max(4, Math.min(y, s.timeAxis.y - h - 4));
    ctx.fillStyle = t.tooltipBg;
    ctx.strokeStyle = t.axisBorder;
    ctx.lineWidth = 1;
    this.roundRect(x, y, w, h, 6);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'left';
    lines.forEach((l, i) => {
      ctx.fillStyle =
        i === 0
          ? mk.side === 'buy'
            ? t.buy
            : mk.side === 'sell'
              ? t.sell
              : t.close
          : t.tooltipText;
      ctx.fillText(l, x + 10, y + 13 + i * 16);
    });
  }

  // ------------------------------------------------------------------ axes

  private drawPriceAxes(s: Scene): void {
    const { ctx, dpr } = this;
    const t = s.theme;
    const x0 = s.axisX;
    ctx.fillStyle = t.background;
    ctx.fillRect(x0, 0, s.width - x0, s.timeAxis.y);
    ctx.fillStyle = t.axisBorder;
    ctx.fillRect(Math.round(x0 * dpr) / dpr, 0, 1 / dpr, s.timeAxis.y);
    for (const pane of s.panes) {
      const r = pane.rect;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, r.y, s.width - x0, r.h);
      ctx.clip();
      ctx.textAlign = 'left';
      ctx.fillStyle = t.textMuted;
      for (const tick of pane.ticks) {
        const y = pane.yScale.toPx(tick.value);
        if (y < r.y + 6 || y > r.y + r.h - 6) continue;
        ctx.fillText(tick.label, x0 + 8, Math.round(y * dpr) / dpr);
      }
      for (const tag of pane.tags) {
        if (tag.hideOffscreen && (tag.y < r.y || tag.y > r.y + r.h)) continue;
        this.tag(s, pane, tag);
      }
      if (pane.main) {
        for (const g of s.drawings) {
          for (const a of g.axis) {
            if (a.y < r.y || a.y > r.y + r.h) continue;
            this.tag(s, pane, { y: a.y, text: a.text, bg: g.drawing.color, fg: '#fff' });
          }
        }
      }
      ctx.restore();
    }
  }

  private tag(s: Scene, pane: PaneScene, tag: AxisTag): void {
    const { ctx } = this;
    const fs = s.theme.fontSize;
    const h = fs + 8 + (tag.sub ? fs + 2 : 0);
    const r = pane.rect;
    const top = tag.y - (fs + 8) / 2;
    const yy = Math.max(r.y, Math.min(top, r.y + r.h - h));
    const x = s.axisX + 1;
    ctx.fillStyle = tag.bg;
    this.roundRect(x, yy, s.width - x - 2, h, 2);
    ctx.fill();
    ctx.fillStyle = tag.fg;
    ctx.textAlign = 'left';
    let tx = x + 7;
    if (tag.icon === 'bell') {
      // tiny bell glyph, 9px wide
      const cy = yy + (fs + 8) / 2;
      ctx.beginPath();
      ctx.moveTo(tx, cy + 3);
      ctx.lineTo(tx + 1.2, cy + 3);
      ctx.quadraticCurveTo(tx + 1.5, cy - 4, tx + 4.5, cy - 4);
      ctx.quadraticCurveTo(tx + 7.5, cy - 4, tx + 7.8, cy + 3);
      ctx.lineTo(tx + 9, cy + 3);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(tx + 4.5, cy + 4.6, 1.3, 0, Math.PI * 2);
      ctx.fill();
      tx += 14;
    }
    ctx.fillText(tag.text, tx, yy + (fs + 8) / 2);
    if (tag.sub) {
      ctx.globalAlpha = 0.85;
      ctx.fillText(tag.sub, x + 7, yy + (fs + 8) / 2 + fs + 2);
      ctx.globalAlpha = 1;
    }
  }

  private drawTimeAxis(s: Scene): void {
    const { ctx, dpr } = this;
    const t = s.theme;
    const ax = s.timeAxis;
    ctx.fillStyle = t.background;
    ctx.fillRect(0, ax.y, s.width, ax.h);
    ctx.fillStyle = t.axisBorder;
    ctx.fillRect(0, Math.round(ax.y * dpr) / dpr, s.width, 1 / dpr);
    const mid = ax.y + ax.h / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, ax.y, s.axisX, ax.h);
    ctx.clip();
    ctx.textAlign = 'center';
    for (const tick of s.timeTicks) {
      const x = s.xScale.toPx(tick.value);
      ctx.fillStyle = tick.major ? t.text : t.textMuted;
      ctx.font = tick.major
        ? `600 ${t.fontSize}px ${t.fontFamily}`
        : `${t.fontSize}px ${t.fontFamily}`;
      ctx.fillText(tick.label, Math.round(x * dpr) / dpr, mid);
    }
    ctx.restore();
  }

  private drawTimeLabel(s: Scene, c: NonNullable<Scene['crosshair']>): void {
    const { ctx } = this;
    const t = s.theme;
    const ax = s.timeAxis;
    const mid = ax.y + ax.h / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, ax.y, s.axisX, ax.h);
    ctx.clip();
    ctx.textAlign = 'center';
    const w = this.measureText(c.timeLabel) + 16;
    const h = ax.h - 6;
    let x = c.x - w / 2;
    x = Math.max(0, Math.min(x, s.axisX - w));
    ctx.fillStyle = t.crosshairLabel;
    this.roundRect(x, ax.y + 3, w, h, 2);
    ctx.fill();
    ctx.fillStyle = t.onCrosshairLabel;
    ctx.fillText(c.timeLabel, x + w / 2, mid);
    ctx.restore();
  }

  destroy(): void {
    this.canvas.remove();
  }
}
