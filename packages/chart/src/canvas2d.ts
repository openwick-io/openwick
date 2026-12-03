import type { Renderer, Scene } from './renderer';

/**
 * Canvas2D backend. Works in device pixels for crisp output: 1px lines are snapped to the
 * device pixel grid (+0.5 centre) and candle bodies to whole device pixels.
 */
export class Canvas2DRenderer implements Renderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;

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

  render(s: Scene): void {
    const { ctx, dpr } = this;
    const t = s.theme;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = t.background;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    // Draw in CSS px coordinates; helpers below snap to device pixels.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const px = 1 / dpr;
    /** Snap a CSS coordinate to the centre of a device pixel (for 1 device px lines). */
    const snap = (v: number) => (Math.floor(v * dpr) + 0.5) / dpr;
    const { plot } = s;
    const right = plot.x + plot.w;
    const bottom = plot.y + plot.h;

    ctx.font = `${t.fontSize}px ${t.fontFamily}`;
    ctx.textBaseline = 'middle';

    // --- grid (clipped to plot)
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    ctx.lineWidth = px;
    ctx.strokeStyle = t.grid;
    ctx.beginPath();
    for (const tick of s.priceTicks) {
      const y = snap(s.yScale.toPx(tick.value));
      ctx.moveTo(plot.x, y);
      ctx.lineTo(right, y);
    }
    for (const tick of s.timeTicks) {
      const x = snap(s.xScale.toPx(tick.value));
      ctx.moveTo(x, plot.y);
      ctx.lineTo(x, bottom);
    }
    ctx.stroke();

    // --- candles
    this.drawCandles(s);

    // --- last price line
    if (s.lastPrice) {
      const y = snap(s.lastPrice.y);
      ctx.strokeStyle = s.lastPrice.color;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(plot.x, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // --- crosshair lines
    if (s.crosshair) {
      const c = s.crosshair;
      ctx.strokeStyle = t.crosshair;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      const x = snap(c.x);
      const y = snap(c.y);
      ctx.moveTo(x, plot.y);
      ctx.lineTo(x, bottom);
      ctx.moveTo(plot.x, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // --- axes
    ctx.fillStyle = t.background;
    ctx.fillRect(right, 0, s.width - right, s.height);
    ctx.fillRect(0, bottom, s.width, s.height - bottom);
    ctx.fillStyle = t.axisBorder;
    ctx.fillRect(right, 0, px, bottom + px);
    ctx.fillRect(0, bottom, right + px, px);

    ctx.textAlign = 'left';
    for (const tick of s.priceTicks) {
      const y = s.yScale.toPx(tick.value);
      ctx.fillStyle = t.textMuted;
      ctx.fillText(tick.label, right + 8, Math.round(y * dpr) / dpr);
    }
    ctx.textAlign = 'center';
    const axisMid = bottom + (s.height - bottom) / 2;
    for (const tick of s.timeTicks) {
      const x = s.xScale.toPx(tick.value);
      ctx.fillStyle = tick.major ? t.text : t.textMuted;
      ctx.fillText(tick.label, Math.round(x * dpr) / dpr, axisMid);
    }

    // --- last price tag
    if (s.lastPrice)
      this.tag(s, right, s.lastPrice.y, s.lastPrice.label, s.lastPrice.color, '#0a0c10');

    // --- crosshair labels
    if (s.crosshair) {
      const c = s.crosshair;
      if (c.y >= plot.y && c.y <= bottom) {
        this.tag(s, right, c.y, c.priceLabel, t.accent, t.onAccent);
      }
      ctx.font = `${t.fontSize}px ${t.fontFamily}`;
      const w = ctx.measureText(c.timeLabel).width + 12;
      const h = s.height - bottom - 4;
      let x = c.x - w / 2;
      x = Math.max(plot.x, Math.min(x, right - w));
      ctx.fillStyle = t.accent;
      ctx.fillRect(x, bottom + 2, w, h);
      ctx.fillStyle = t.onAccent;
      ctx.textAlign = 'center';
      ctx.fillText(c.timeLabel, x + w / 2, axisMid);
    }
  }

  private tag(s: Scene, right: number, y: number, text: string, bg: string, fg: string): void {
    const { ctx } = this;
    const h = s.theme.fontSize + 8;
    const yy = Math.max(s.plot.y, Math.min(y - h / 2, s.plot.y + s.plot.h - h));
    ctx.fillStyle = bg;
    ctx.fillRect(right + 1, yy, s.width - right - 1, h);
    ctx.fillStyle = fg;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, right + 8, yy + h / 2);
  }

  private drawCandles(s: Scene): void {
    const { ctx, dpr } = this;
    const { candles, visible, xScale, yScale, theme } = s;
    if (visible.end <= visible.start) return;

    // Body width in device px, forced odd so the 1px wick centres exactly.
    const candleDev = Math.abs(xScale.toPx(s.interval) - xScale.toPx(0)) * dpr;
    let bodyDev = Math.max(1, Math.floor(candleDev * 0.72));
    if (bodyDev % 2 === 0) bodyDev += 1;
    if (bodyDev > candleDev && candleDev >= 1) bodyDev = Math.max(1, bodyDev - 2);

    const up = new Path2D();
    const down = new Path2D();
    const upWick = new Path2D();
    const downWick = new Path2D();
    const half = (bodyDev - 1) / 2;

    for (let i = visible.start; i < visible.end; i++) {
      const c = candles[i];
      if (!c) continue;
      const isUp = c.close >= c.open;
      const cxDev = Math.floor(xScale.toPx(c.time + s.interval / 2) * dpr);
      const hi = Math.round(yScale.toPx(c.high) * dpr);
      const lo = Math.round(yScale.toPx(c.low) * dpr);
      const top = Math.round(yScale.toPx(Math.max(c.open, c.close)) * dpr);
      // doji / tiny bodies get at least 1 device px
      const bot = Math.max(top + 1, Math.round(yScale.toPx(Math.min(c.open, c.close)) * dpr));
      const wick = isUp ? upWick : downWick;
      const body = isUp ? up : down;
      wick.rect(cxDev / dpr, Math.min(hi, lo) / dpr, 1 / dpr, Math.max(1, lo - hi) / dpr);
      body.rect((cxDev - half) / dpr, top / dpr, bodyDev / dpr, (bot - top) / dpr);
    }
    ctx.fillStyle = theme.up;
    ctx.fill(upWick);
    ctx.fill(up);
    ctx.fillStyle = theme.down;
    ctx.fill(downWick);
    ctx.fill(down);
  }

  destroy(): void {
    this.canvas.remove();
  }
}
