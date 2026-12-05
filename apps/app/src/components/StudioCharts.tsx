import { useEffect, useRef, useState } from 'react';
import { fmtMoney, indexAt, niceTicks } from '../studio/chartmath';

export interface EquityChartProps {
  times: readonly number[];
  equity: readonly number[];
  bench: readonly number[];
  /** Percent, 0 or negative. */
  drawdown: readonly number[];
  /** Highlighted index range [from, to] (selected trade). */
  highlight?: { from: number; to: number } | null;
  height?: number;
}

const css = (el: Element, name: string, fallback: string) =>
  getComputedStyle(el).getPropertyValue(name).trim() || fallback;

const date = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

/** Equity curve (with buy-and-hold) over a drawdown pane, drawn on one Canvas2D. */
export function EquityChart(p: EquityChartProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: p.height ?? 260 });
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(200, Math.floor(r.width)), h: Math.max(120, Math.floor(r.height)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = canvas.current;
    const host = wrap.current;
    if (!cv || !host) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.floor(size.w * dpr);
    cv.height = Math.floor(size.h * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const n = p.equity.length;
    if (n < 2) return;
    const up = css(host, '--up', '#3ddc97');
    const down = css(host, '--down', '#ff5d6c');
    const line = css(host, '--line-2', 'rgba(255,255,255,.13)');
    const muted = css(host, '--muted', '#8b9099');
    const accent = css(host, '--accent', '#ffb547');
    const text = css(host, '--text', '#f1efea');
    const mono = css(host, '--font-mono', 'monospace');
    g.font = `10px ${mono}`;

    const R = 52; // right axis
    const T = 6;
    const B = 16; // x labels
    const gap = 8;
    const W = size.w - R;
    const eqH = Math.floor((size.h - T - B - gap) * 0.68);
    const ddTop = T + eqH + gap;
    const ddH = size.h - ddTop - B;
    const X = (i: number) => (i / (n - 1)) * W;

    // equity range
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
      lo = Math.min(lo, p.equity[i] as number, p.bench[i] ?? Infinity);
      hi = Math.max(hi, p.equity[i] as number, p.bench[i] ?? -Infinity);
    }
    const padv = (hi - lo) * 0.06 || 1;
    lo -= padv;
    hi += padv;
    const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * eqH;

    // grid + axis
    g.strokeStyle = line;
    g.lineWidth = 1;
    g.fillStyle = muted;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    for (const t of niceTicks(lo, hi, 4)) {
      const y = Math.round(Y(t)) + 0.5;
      g.globalAlpha = 0.45;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
      g.globalAlpha = 1;
      g.fillText(fmtMoney(t), W + 6, y);
    }
    // x labels
    g.textBaseline = 'top';
    g.textAlign = 'center';
    for (let k = 0; k < 4; k++) {
      const i = Math.round((k / 3) * (n - 1));
      g.fillText(
        date(p.times[i] as number).slice(0, 10),
        Math.min(W - 34, Math.max(34, X(i))),
        size.h - B + 3,
      );
    }

    // highlighted trade
    if (p.highlight) {
      g.fillStyle = accent;
      g.globalAlpha = 0.14;
      const a = X(Math.max(0, p.highlight.from));
      const b = X(Math.min(n - 1, p.highlight.to));
      g.fillRect(a, T, Math.max(2, b - a), eqH + gap + ddH);
      g.globalAlpha = 1;
    }

    const path = (series: readonly number[], map: (v: number) => number) => {
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const x = X(i);
        const y = map(series[i] as number);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
    };
    // buy & hold (dashed)
    g.strokeStyle = muted;
    g.lineWidth = 1;
    g.setLineDash([4, 3]);
    path(p.bench, Y);
    g.stroke();
    g.setLineDash([]);
    // equity
    const end = p.equity[n - 1] as number;
    const startV = p.equity[0] as number;
    const col = end >= startV ? up : down;
    const grad = g.createLinearGradient(0, T, 0, T + eqH);
    grad.addColorStop(0, col + '33');
    grad.addColorStop(1, col + '00');
    path(p.equity, Y);
    g.lineWidth = 1.6;
    g.strokeStyle = col;
    g.stroke();
    g.lineTo(X(n - 1), T + eqH);
    g.lineTo(0, T + eqH);
    g.closePath();
    g.fillStyle = grad;
    g.fill();

    // drawdown
    let ddMin = 0;
    for (const d of p.drawdown) ddMin = Math.min(ddMin, d);
    ddMin = Math.min(ddMin, -0.5) * 1.1;
    const YD = (v: number) => ddTop + (v / ddMin) * ddH;
    g.strokeStyle = line;
    g.globalAlpha = 0.6;
    g.strokeRect(0.5, ddTop + 0.5, W - 1, ddH - 1);
    g.globalAlpha = 1;
    g.beginPath();
    g.moveTo(0, ddTop);
    for (let i = 0; i < n; i++) g.lineTo(X(i), YD(p.drawdown[i] as number));
    g.lineTo(X(n - 1), ddTop);
    g.closePath();
    g.fillStyle = down + '40';
    g.fill();
    g.strokeStyle = down;
    g.lineWidth = 1;
    path(p.drawdown, YD);
    g.stroke();
    g.fillStyle = muted;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(`${ddMin.toFixed(0)}%`, W + 6, ddTop + ddH - 4);
    g.fillText('0%', W + 6, ddTop + 4);

    // hover
    if (hover !== null && hover < n) {
      const x = Math.round(X(hover)) + 0.5;
      g.strokeStyle = muted;
      g.setLineDash([2, 3]);
      g.beginPath();
      g.moveTo(x, T);
      g.lineTo(x, size.h - B);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = col;
      g.beginPath();
      g.arc(x, Y(p.equity[hover] as number), 3, 0, Math.PI * 2);
      g.fill();
      const label = `${date(p.times[hover] as number)}   equity ${(p.equity[hover] as number).toFixed(2)}   B&H ${(p.bench[hover] ?? 0).toFixed(2)}   dd ${(p.drawdown[hover] as number).toFixed(2)}%`;
      const tw = g.measureText(label).width + 12;
      const tx = Math.min(Math.max(2, x - tw / 2), W - tw);
      g.fillStyle = css(host, '--surface-3', '#20232a');
      g.fillRect(tx, T + 2, tw, 18);
      g.fillStyle = text;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(label, tx + 6, T + 11);
    }
  }, [p.times, p.equity, p.bench, p.drawdown, p.highlight, size, hover]);

  return (
    <div
      className="studio-chart"
      ref={wrap}
      data-testid="studio-equity"
      style={{ height: p.height }}
    >
      <canvas
        ref={canvas}
        style={{ width: size.w, height: size.h }}
        role="img"
        aria-label={`Equity curve and drawdown, ${p.equity.length} bars`}
        data-testid="studio-equity-canvas"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const frac = (e.clientX - r.left) / Math.max(1, r.width - 52);
          setHover(frac < 0 || frac > 1 ? null : indexAt(frac, p.equity.length));
        }}
        onPointerLeave={() => setHover(null)}
      />
    </div>
  );
}
