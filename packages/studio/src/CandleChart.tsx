import { useEffect, useMemo, useRef, useState } from 'react';
import type { Bar, Pane, Side } from './engine-types';
import { priceNum } from './format';
import './chart.css';

export type ChartPlot = {
  name: string;
  pane: Pane;
  color: string;
  points: [number, number | null][];
};
export type ChartHLine = { name: string; value: number; pane: Pane; color: string };
export type ChartMarker = { t: number; side: Side; price: number; note?: string };

type Props = {
  bars: Bar[];
  plots?: ChartPlot[];
  hlines?: ChartHLine[];
  markers?: ChartMarker[];
  height?: number;
  paneHeight?: number;
  label?: string;
};

const AXIS_W = 64;
const TIME_H = 22;

/**
 * Lightweight canvas candlestick chart: price pane with overlays + markers, optional lower pane for "new" plots,
 * crosshair with a values legend. Not a replacement for the Openwick engine — just enough for previews.
 */
export function CandleChart({
  bars,
  plots = [],
  hlines = [],
  markers = [],
  height = 320,
  paneHeight = 120,
  label = 'Price chart',
}: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const [themeTick, setThemeTick] = useState(0);

  const hasPane = plots.some((p) => p.pane === 'new') || hlines.some((h) => h.pane === 'new');
  const totalH = height + (hasPane ? paneHeight : 0) + TIME_H;

  // Plot values aligned to bar index (plots are keyed by time).
  const aligned = useMemo(() => {
    const idx = new Map(bars.map((b, i) => [b.t, i]));
    return plots.map((p) => {
      const arr: (number | null)[] = new Array(bars.length).fill(null);
      for (const [t, v] of p.points) {
        const i = idx.get(t);
        if (i !== undefined) arr[i] = v;
      }
      return { ...p, values: arr };
    });
  }, [bars, plots]);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    const mo = new MutationObserver(() => setThemeTick((t) => t + 1));
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-theme-id'],
    });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !width || bars.length === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = width * dpr;
    c.height = totalH * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, totalH);
    const s = getComputedStyle(c);
    const col = (n: string, f: string) => s.getPropertyValue(n).trim() || f;
    const UP = col('--up', '#3ddc97'),
      DN = col('--down', '#ff5d6c'),
      GRID = col('--line', '#222'),
      MUTED = col('--muted', '#888'),
      TEXT = col('--text', '#eee'),
      ACC = col('--accent', '#ffb547');
    const plotW = width - AXIS_W;
    const n = bars.length;
    const step = plotW / n;
    const xAt = (i: number) => i * step + step / 2;

    // price range incl. overlays on price pane
    let lo = Infinity,
      hi = -Infinity;
    for (const b of bars) {
      lo = Math.min(lo, b.l);
      hi = Math.max(hi, b.h);
    }
    for (const p of aligned)
      if (p.pane === 'price')
        for (const v of p.values)
          if (v !== null && Number.isFinite(v)) {
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
          }
    const pad = (hi - lo) * 0.08 || 1;
    lo -= pad;
    hi += pad;
    const yP = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (height - 16);

    ctx.font = `11px ${getComputedStyle(document.body).getPropertyValue('--font-mono') || 'monospace'}`;
    ctx.textBaseline = 'middle';
    // grid + axis
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.fillStyle = MUTED;
    const ticks = 5;
    for (let k = 0; k <= ticks; k++) {
      const v = lo + ((hi - lo) * k) / ticks;
      const y = Math.round(yP(v)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.fillText(priceNum(v), plotW + 8, y);
    }
    // time labels
    const tEvery = Math.max(1, Math.round(n / 6));
    ctx.textAlign = 'center';
    for (let i = tEvery; i < n; i += tEvery) {
      const x = Math.round(xAt(i)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, totalH - TIME_H);
      ctx.stroke();
      const d = new Date(bars[i]!.t);
      const span = bars[n - 1]!.t - bars[0]!.t;
      const lbl =
        span > 3 * 86_400_000
          ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
      ctx.fillText(lbl, x, totalH - TIME_H / 2);
    }
    ctx.textAlign = 'left';

    // candles
    const bw = Math.max(1, Math.min(9, step * 0.62));
    bars.forEach((b, i) => {
      const x = Math.round(xAt(i)) + 0.5;
      const up = b.c >= b.o;
      ctx.strokeStyle = up ? UP : DN;
      ctx.fillStyle = up ? UP : DN;
      ctx.beginPath();
      ctx.moveTo(x, yP(b.h));
      ctx.lineTo(x, yP(b.l));
      ctx.stroke();
      const top = yP(Math.max(b.o, b.c));
      const bh = Math.max(1, yP(Math.min(b.o, b.c)) - top);
      if (up && bw > 3) {
        ctx.fillStyle = s.getPropertyValue('--surface').trim() || '#111';
        ctx.fillRect(x - bw / 2, top, bw, bh);
        ctx.strokeRect(x - bw / 2, top, bw, bh);
      } else ctx.fillRect(x - bw / 2, top, bw, bh);
    });

    const drawLine = (values: (number | null)[], y: (v: number) => number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let pen = false;
      values.forEach((v, i) => {
        if (v === null || !Number.isFinite(v)) {
          pen = false;
          return;
        }
        if (pen) ctx.lineTo(xAt(i), y(v));
        else ctx.moveTo(xAt(i), y(v));
        pen = true;
      });
      ctx.stroke();
      ctx.lineWidth = 1;
    };
    for (const p of aligned) if (p.pane === 'price') drawLine(p.values, yP, p.color);
    for (const h of hlines)
      if (h.pane === 'price') {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = h.color;
        ctx.beginPath();
        ctx.moveTo(0, yP(h.value));
        ctx.lineTo(plotW, yP(h.value));
        ctx.stroke();
        ctx.setLineDash([]);
      }

    // markers
    const tIdx = new Map(bars.map((b, i) => [b.t, i]));
    for (const m of markers) {
      let i = tIdx.get(m.t);
      if (i === undefined) {
        if (m.t < bars[0]!.t || m.t > bars[n - 1]!.t + 86_400_000) continue;
        i = bars.findIndex((b) => b.t >= m.t);
        if (i < 0) i = n - 1;
      }
      const x = xAt(i);
      const b = bars[i]!;
      ctx.fillStyle = m.side === 'buy' ? UP : m.side === 'sell' ? DN : MUTED;
      ctx.beginPath();
      if (m.side === 'buy') {
        const y = yP(b.l) + 8;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 5, y + 8);
        ctx.lineTo(x + 5, y + 8);
      } else if (m.side === 'sell') {
        const y = yP(b.h) - 8;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 5, y - 8);
        ctx.lineTo(x + 5, y - 8);
      } else {
        ctx.arc(x, yP(b.h) - 10, 3.5, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // lower pane
    if (hasPane) {
      const top = height + 0.5;
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(0, top);
      ctx.lineTo(width, top);
      ctx.stroke();
      let plo = Infinity,
        phi = -Infinity;
      for (const p of aligned)
        if (p.pane === 'new')
          for (const v of p.values)
            if (v !== null && Number.isFinite(v)) {
              plo = Math.min(plo, v);
              phi = Math.max(phi, v);
            }
      for (const h of hlines)
        if (h.pane === 'new') {
          plo = Math.min(plo, h.value);
          phi = Math.max(phi, h.value);
        }
      if (!Number.isFinite(plo)) {
        plo = 0;
        phi = 1;
      }
      const pp = (phi - plo) * 0.1 || 1;
      plo -= pp;
      phi += pp;
      const yN = (v: number) => top + 6 + (1 - (v - plo) / (phi - plo)) * (paneHeight - 12);
      for (const h of hlines)
        if (h.pane === 'new') {
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = h.color;
          ctx.beginPath();
          ctx.moveTo(0, yN(h.value));
          ctx.lineTo(plotW, yN(h.value));
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = MUTED;
          ctx.fillText(String(h.value), plotW + 8, yN(h.value));
        }
      for (const p of aligned) if (p.pane === 'new') drawLine(p.values, yN, p.color);
    }

    // last price tag
    const last = bars[n - 1]!;
    const ly = yP(last.c);
    ctx.fillStyle = last.c >= last.o ? UP : DN;
    ctx.fillRect(plotW + 2, ly - 9, AXIS_W - 4, 18);
    ctx.fillStyle = '#0b0c0e';
    ctx.fillText(priceNum(last.c), plotW + 8, ly);

    // crosshair
    if (hover !== null && hover >= 0 && hover < n) {
      const x = Math.round(xAt(hover)) + 0.5;
      ctx.strokeStyle = TEXT;
      ctx.globalAlpha = 0.35;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, totalH - TIME_H);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    void ACC;
  }, [
    bars,
    aligned,
    hlines,
    markers,
    width,
    height,
    paneHeight,
    hasPane,
    totalH,
    hover,
    themeTick,
  ]);

  const hb = hover !== null ? bars[hover] : bars[bars.length - 1];
  return (
    <div className="cchart" ref={wrap}>
      {hb && (
        <div className="cchart-legend mono" aria-hidden="true">
          <span>
            {new Date(hb.t).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })}
          </span>
          <span>O {priceNum(hb.o)}</span>
          <span>H {priceNum(hb.h)}</span>
          <span>L {priceNum(hb.l)}</span>
          <span className={hb.c >= hb.o ? 'up' : 'down'}>C {priceNum(hb.c)}</span>
          {aligned.map((p) => {
            const v = p.values[hover ?? bars.length - 1];
            return (
              <span key={p.name} style={{ color: p.color }}>
                {p.name} {v === null || v === undefined ? '–' : priceNum(v)}
              </span>
            );
          })}
        </div>
      )}
      <canvas
        ref={canvas}
        role="img"
        aria-label={`${label}: ${bars.length} bars${markers.length ? `, ${markers.length} signals` : ''}`}
        style={{ width: '100%', height: totalH }}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.floor(((e.clientX - r.left) / (r.width - AXIS_W)) * bars.length);
          setHover(i >= 0 && i < bars.length ? i : null);
        }}
        onPointerLeave={() => setHover(null)}
      />
    </div>
  );
}
