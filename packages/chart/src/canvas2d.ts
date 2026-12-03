import type { AxisTag, MarkerGeom, PaneScene, Renderer, Scene } from './renderer';
import type { Candle, PlotSpec, StudySpec } from './types';
import type { DrawingGeom } from './drawings';
import { formatValue } from './math/format';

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

  constructor(canvas?: HTMLCanvasElement) {
    this.canvas = canvas ?? document.createElement('canvas');
    this.canvas.style.display = 'block';
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
  }

  resize(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  clearTextCache(): void {
    this.textWidths.clear();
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

  render(s: Scene): void {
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
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';

    for (const pane of s.panes) this.drawPane(s, pane);

    // pane separators
    ctx.fillStyle = t.paneSeparator;
    for (let i = 1; i < s.panes.length; i++) {
      const p = s.panes[i] as PaneScene;
      ctx.fillRect(0, Math.round(p.rect.y * dpr) / dpr, s.width, 1 / dpr);
    }

    this.drawPriceAxes(s);
    this.drawTimeAxis(s);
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

    if (pane.main && s.watermark) {
      ctx.save();
      ctx.fillStyle = t.watermark;
      ctx.textAlign = 'center';
      const size = Math.max(24, Math.min(72, r.w / 12));
      ctx.font = `700 ${size}px ${t.fontFamily}`;
      ctx.fillText(s.watermark, r.x + r.w / 2, r.y + r.h / 2);
      ctx.restore();
    }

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
      for (const g of s.drawings) this.drawDrawing(s, g);
      for (const m of s.markers) this.drawMarker(s, m);
    } else {
      // pane title watermark-ish is rendered by the host legend
    }

    // crosshair
    const c = s.crosshair;
    if (c && c.lines) {
      ctx.lineWidth = 1 / this.dpr;
      ctx.strokeStyle = t.crosshair;
      ctx.setLineDash([4, 4]);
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
      ctx.setLineDash([]);
    }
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

  private centerDev(s: Scene, time: number): number {
    return Math.floor(s.xScale.toPx(time + s.interval / 2) * this.dpr);
  }

  private drawSeries(s: Scene, pane: PaneScene): void {
    const dense = this.bodyWidthDev(s).candleDev < 2;
    if (dense && s.chartType !== 'line' && s.chartType !== 'area') {
      this.drawCompressedCandles(s, pane);
      return;
    }
    switch (s.chartType) {
      case 'line':
      case 'area':
        this.drawLineSeries(s, pane, s.chartType === 'area');
        break;
      case 'bars':
        this.drawBars(s, pane);
        break;
      default:
        this.drawCandles(s, pane, s.chartType === 'hollow');
    }
  }

  private drawCandles(s: Scene, pane: PaneScene, hollow: boolean): void {
    const { ctx, dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    if (visible.end <= visible.start) return;
    const { bodyDev } = this.bodyWidthDev(s);
    const up = new Path2D();
    const down = new Path2D();
    const upWick = new Path2D();
    const downWick = new Path2D();
    const half = (bodyDev - 1) / 2;
    for (let i = visible.start; i < visible.end; i++) {
      const c = candles[i] as Candle;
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
    const { ctx, dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    const up = new Path2D();
    const down = new Path2D();
    let col = NaN;
    let hi = 0;
    let lo = 0;
    let open = 0;
    let close = 0;
    const flush = () => {
      if (Number.isNaN(col)) return;
      const top = Math.round(y.toPx(hi) * dpr);
      const bot = Math.round(y.toPx(lo) * dpr);
      (close >= open ? up : down).rect(col / dpr, top / dpr, 1 / dpr, Math.max(1, bot - top) / dpr);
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
    ctx.fillStyle = theme.up;
    ctx.fill(up);
    ctx.fillStyle = theme.down;
    ctx.fill(down);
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

  private drawLineSeries(s: Scene, pane: PaneScene, area: boolean): void {
    const { ctx } = this;
    const { candles, visible, theme } = s;
    const start = Math.max(0, visible.start - 1);
    const end = Math.min(candles.length, visible.end + 1);
    if (end - start < 1) return;
    const y = pane.yScale;
    const path = new Path2D();
    let firstX = 0;
    let lastX = 0;
    let started = false;
    this.forEachPoint(
      s,
      start,
      end,
      (i) => (candles[i] as Candle).close,
      (x, v) => {
        const yy = y.toPx(v);
        if (!started) {
          path.moveTo(x, yy);
          firstX = x;
          started = true;
        } else path.lineTo(x, yy);
        lastX = x;
      },
    );
    if (area) {
      const fill = new Path2D(path);
      const bottom = pane.rect.y + pane.rect.h;
      fill.lineTo(lastX, bottom);
      fill.lineTo(firstX, bottom);
      fill.closePath();
      const grad = ctx.createLinearGradient(0, pane.rect.y, 0, bottom);
      grad.addColorStop(0, theme.areaTop);
      grad.addColorStop(1, theme.areaBottom);
      ctx.fillStyle = grad;
      ctx.fill(fill);
    }
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 2;
    ctx.stroke(path);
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
    if (this.bodyWidthDev(s).candleDev >= 1) {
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

  private drawVolume(s: Scene, pane: PaneScene): void {
    const { ctx, dpr } = this;
    const vs = s.volume;
    if (!vs) return;
    const { candles, visible, theme } = s;
    const { bodyDev, candleDev } = this.bodyWidthDev(s);
    const w = candleDev < 3 ? Math.max(1, Math.floor(candleDev)) : bodyDev;
    const half = Math.floor((w - 1) / 2);
    const base = Math.round(vs.toPx(0) * dpr);
    const up = new Path2D();
    const down = new Path2D();
    let col = NaN;
    let vol = 0;
    let isUp = true;
    const flush = () => {
      if (Number.isNaN(col)) return;
      const top = Math.round(vs.toPx(vol) * dpr);
      if (base - top >= 1)
        (isUp ? up : down).rect((col - half) / dpr, top / dpr, w / dpr, (base - top) / dpr);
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
    ctx.fillStyle = theme.volumeUp;
    ctx.fill(up);
    ctx.fillStyle = theme.volumeDown;
    ctx.fill(down);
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
    const { ctx, dpr } = this;
    const { candles, visible, theme } = s;
    const y = pane.yScale;
    const { bodyDev, candleDev } = this.bodyWidthDev(s);
    const w = candleDev < 3 ? Math.max(1, Math.floor(candleDev)) : bodyDev;
    const half = Math.floor((w - 1) / 2);
    const base = Math.round(y.toPx(0) * dpr);
    const pos = new Path2D();
    const neg = new Path2D();
    const end = Math.min(visible.end, p.values.length);
    let col = NaN;
    let val = 0;
    let isPos = true;
    const flush = () => {
      if (Number.isNaN(col)) return;
      const top = Math.round(y.toPx(val) * dpr);
      const y0 = Math.min(top, base);
      const h = Math.max(1, Math.abs(base - top));
      (isPos ? pos : neg).rect((col - half) / dpr, y0 / dpr, w / dpr, h / dpr);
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
    if (p.kind === 'volume') {
      ctx.fillStyle = theme.volumeUp;
      ctx.fill(pos);
      ctx.fillStyle = theme.volumeDown;
      ctx.fill(neg);
      return;
    }
    ctx.fillStyle = p.color;
    ctx.fill(pos);
    ctx.fillStyle = p.colorNeg ?? p.color;
    ctx.fill(neg);
  }

  private fillBetween(s: Scene, pane: PaneScene, a: PlotSpec, b: PlotSpec, color: string): void {
    const { ctx } = this;
    const { candles, visible } = s;
    const y = pane.yScale;
    const start = Math.max(0, visible.start - 1);
    const end = Math.min(candles.length, a.values.length, b.values.length, visible.end + 1);
    ctx.fillStyle = color;
    let seg: number[] = [];
    const flush = () => {
      if (seg.length >= 2) {
        ctx.beginPath();
        seg.forEach((i, k) => {
          const x = s.xScale.toPx((candles[i] as Candle).time + s.interval / 2);
          const yy = y.toPx(a.values[i] as number);
          if (k === 0) ctx.moveTo(x, yy);
          else ctx.lineTo(x, yy);
        });
        for (let k = seg.length - 1; k >= 0; k--) {
          const i = seg[k] as number;
          ctx.lineTo(
            s.xScale.toPx((candles[i] as Candle).time + s.interval / 2),
            y.toPx(b.values[i] as number),
          );
        }
        ctx.closePath();
        ctx.fill();
      }
      seg = [];
    };
    for (let i = start; i < end; i++) {
      if (Number.isFinite(a.values[i] as number) && Number.isFinite(b.values[i] as number))
        seg.push(i);
      else flush();
    }
    flush();
  }

  // ------------------------------------------------------------------ drawings & markers

  private drawDrawing(s: Scene, g: DrawingGeom): void {
    const { ctx } = this;
    const t = s.theme;
    const d = g.drawing;
    const active = g.selected || g.hovered;
    ctx.strokeStyle = d.color;
    ctx.fillStyle = d.color;
    ctx.lineWidth = active ? 2 : 1.5;
    const a = g.pts[0];
    const b = g.pts[1] ?? a;
    if (!a || !b) return;
    switch (d.type) {
      case 'trend':
      case 'ray':
      case 'hline':
      case 'vline':
        if (g.line) {
          ctx.beginPath();
          ctx.moveTo(g.line[0].x, g.line[0].y);
          ctx.lineTo(g.line[1].x, g.line[1].y);
          ctx.stroke();
        }
        break;
      case 'rect': {
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        const w = Math.abs(a.x - b.x);
        const h = Math.abs(a.y - b.y);
        ctx.globalAlpha = 0.14;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
        ctx.strokeRect(x, y, w, h);
        break;
      }
      case 'fib': {
        const levels = g.fib ?? [];
        for (let i = 0; i < levels.length - 1; i++) {
          const l0 = levels[i]!;
          const l1 = levels[i + 1]!;
          ctx.globalAlpha = 0.07;
          ctx.fillStyle = l1.color;
          ctx.fillRect(l0.x0, Math.min(l0.y, l1.y), l0.x1 - l0.x0, Math.abs(l1.y - l0.y));
        }
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1;
        ctx.textAlign = 'right';
        for (const l of levels) {
          ctx.strokeStyle = l.color;
          ctx.beginPath();
          ctx.moveTo(l.x0, this.snap(l.y));
          ctx.lineTo(l.x1, this.snap(l.y));
          ctx.stroke();
          ctx.fillStyle = l.color;
          ctx.fillText(l.label, l.x0 - 6, l.y);
        }
        ctx.strokeStyle = d.color;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        break;
      }
      case 'text': {
        const box = g.box;
        if (!box) break;
        ctx.font = `500 ${t.fontSize + 2}px ${t.fontFamily}`;
        ctx.textAlign = 'left';
        ctx.fillStyle = d.color;
        ctx.fillText(d.text || 'Text', box.x + 4, box.y + box.h / 2);
        ctx.font = `${t.fontSize}px ${t.fontFamily}`;
        if (active) {
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.strokeRect(box.x, box.y, box.w, box.h);
          ctx.setLineDash([]);
        }
        break;
      }
      case 'measure': {
        const m = g.measure;
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        const w = Math.abs(a.x - b.x);
        const h = Math.abs(a.y - b.y);
        const col = m?.up === false ? t.down : t.line;
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.16;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        const cx = (a.x + b.x) / 2;
        const cy = (a.y + b.y) / 2;
        ctx.beginPath();
        ctx.moveTo(cx, a.y);
        ctx.lineTo(cx, b.y);
        ctx.moveTo(a.x, cy);
        ctx.lineTo(b.x, cy);
        ctx.stroke();
        this.arrowHead(cx, b.y, b.y >= a.y ? Math.PI / 2 : -Math.PI / 2, col);
        this.arrowHead(b.x, cy, b.x >= a.x ? 0 : Math.PI, col);
        if (m) {
          const lw = Math.max(...m.lines.map((l) => this.measureText(l))) + 16;
          const lh = m.lines.length * 15 + 8;
          const below = b.y >= a.y;
          const bx = cx - lw / 2;
          const by = below ? Math.max(a.y, b.y) + 6 : Math.min(a.y, b.y) - 6 - lh;
          ctx.fillStyle = col;
          this.roundRect(bx, by, lw, lh, 4);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          m.lines.forEach((l, i) => ctx.fillText(l, cx, by + 11 + i * 15));
        }
        break;
      }
    }
    if (active && d.type !== 'measure') {
      for (const p of g.pts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = t.background;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = g.selected ? t.selection : d.color;
        ctx.stroke();
      }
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
      for (const tag of pane.tags) this.tag(s, pane, tag);
      if (pane.main) {
        for (const g of s.drawings) {
          if (g.axisLabel && g.pts[0])
            this.tag(s, pane, {
              y: g.pts[0].y,
              text: g.axisLabel,
              bg: g.drawing.color,
              fg: '#fff',
            });
        }
      }
      if (pane.crosshairTag) this.tag(s, pane, pane.crosshairTag);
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
    ctx.fillText(tag.text, x + 7, yy + (fs + 8) / 2);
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
    ctx.font = `${t.fontSize}px ${t.fontFamily}`;
    const c = s.crosshair;
    if (c) {
      const w = this.measureText(c.timeLabel) + 16;
      const h = ax.h - 6;
      let x = c.x - w / 2;
      x = Math.max(0, Math.min(x, s.axisX - w));
      ctx.fillStyle = t.crosshairLabel;
      this.roundRect(x, ax.y + 3, w, h, 2);
      ctx.fill();
      ctx.fillStyle = t.onCrosshairLabel;
      ctx.fillText(c.timeLabel, x + w / 2, mid);
    }
    ctx.restore();
  }

  destroy(): void {
    this.canvas.remove();
  }
}
