import type { Anchor, Drawing, DrawingType } from './types';
import type { Rect } from './renderer';
import type { YScale } from './math/price-scale';
import type { LinearScale } from './math/scale';
import {
  distToRay,
  distToRectBorder,
  distToSegment,
  extendRay,
  fibLevels,
  formatDuration,
  measure,
  pointInRect,
  type Pt,
} from './math/geometry';
import { formatValue } from './math/format';

/** Number of anchors each drawing type needs. */
export const ANCHOR_COUNT: Record<DrawingType, number> = {
  trend: 2,
  ray: 2,
  hline: 1,
  vline: 1,
  rect: 2,
  fib: 2,
  text: 1,
  measure: 2,
};

export const FIB_COLORS = [
  '#8b93a7',
  '#ff6b6b',
  '#ffa94d',
  '#5fd38d',
  '#4fc3f7',
  '#5d9cff',
  '#8b93a7',
];

/** Pixel geometry for one drawing, ready to paint and hit-test. */
export interface DrawingGeom {
  drawing: Drawing;
  /** Anchor positions in CSS px (also the drag handles). */
  pts: Pt[];
  /** Drawn segment for line-like tools (ray is extended to the plot edge). */
  line?: [Pt, Pt];
  fib?: { y: number; x0: number; x1: number; label: string; color: string }[];
  measure?: { lines: string[]; up: boolean };
  /** Text bounding box for text drawings. */
  box?: { x: number; y: number; w: number; h: number };
  /** Price label shown on the price axis (horizontal lines). */
  axisLabel?: string;
  selected: boolean;
  hovered: boolean;
}

export interface ResolveCtx {
  plot: Rect;
  xScale: LinearScale;
  yScale: YScale;
  interval: number;
  precision: number;
  measureText(text: string): number;
  fontSize: number;
}

export function resolveDrawing(
  d: Drawing,
  ctx: ResolveCtx,
  selected: boolean,
  hovered: boolean,
): DrawingGeom {
  const { plot, xScale, yScale } = ctx;
  const pts = d.points.map((p) => ({ x: xScale.toPx(p.time), y: yScale.toPx(p.price) }));
  const g: DrawingGeom = { drawing: d, pts, selected, hovered };
  const a = pts[0];
  const b = pts[1] ?? a;
  if (!a || !b) return g;
  const bounds = { x0: plot.x, y0: plot.y, x1: plot.x + plot.w, y1: plot.y + plot.h };
  switch (d.type) {
    case 'trend':
      g.line = [a, b];
      break;
    case 'ray':
      g.line = [a, extendRay(a, b, bounds)];
      break;
    case 'hline':
      g.line = [
        { x: plot.x, y: a.y },
        { x: plot.x + plot.w, y: a.y },
      ];
      pts[0] = { x: Math.min(Math.max(a.x, plot.x + 20), plot.x + plot.w - 20), y: a.y };
      g.axisLabel = formatValue((d.points[0] as Anchor).price, ctx.precision);
      break;
    case 'vline':
      g.line = [
        { x: a.x, y: plot.y },
        { x: a.x, y: plot.y + plot.h },
      ];
      pts[0] = { x: a.x, y: Math.min(Math.max(a.y, plot.y + 20), plot.y + plot.h - 20) };
      break;
    case 'fib': {
      const p0 = d.points[0] as Anchor;
      const p1 = (d.points[1] ?? p0) as Anchor;
      const x0 = Math.min(a.x, b.x);
      const x1 = Math.max(a.x, b.x);
      g.fib = fibLevels(p0.price, p1.price).map((l, i) => ({
        y: yScale.toPx(l.price),
        x0,
        x1,
        label: `${l.level} (${formatValue(l.price, ctx.precision)})`,
        color: FIB_COLORS[i % FIB_COLORS.length] as string,
      }));
      break;
    }
    case 'measure': {
      const p0 = d.points[0] as Anchor;
      const p1 = (d.points[1] ?? p0) as Anchor;
      const m = measure(p0, p1, ctx.interval);
      const sign = m.priceDiff >= 0 ? '+' : '';
      g.measure = {
        up: m.priceDiff >= 0,
        lines: [
          `${sign}${formatValue(m.priceDiff, ctx.precision)} (${sign}${m.pct.toFixed(2)}%)`,
          `${m.bars} bars, ${formatDuration(m.timeMs)}`,
        ],
      };
      break;
    }
    case 'text': {
      const text = d.text || 'Text';
      const fs = ctx.fontSize + 2;
      const w = ctx.measureText(text) * ((ctx.fontSize + 2) / ctx.fontSize) + 8;
      g.box = { x: a.x, y: a.y - fs - 4, w, h: fs + 8 };
      break;
    }
    default:
      break;
  }
  return g;
}

export type DrawingHit = { kind: 'handle'; index: number } | { kind: 'body' };

const HANDLE_R = 7;
const LINE_TOL = 6;

/** Hit-test one drawing at point p. Handles only count for the selected drawing. */
export function hitTestDrawing(g: DrawingGeom, p: Pt, withHandles: boolean): DrawingHit | null {
  if (withHandles) {
    for (let i = 0; i < g.pts.length; i++) {
      const h = g.pts[i] as Pt;
      if (Math.hypot(h.x - p.x, h.y - p.y) <= HANDLE_R) return { kind: 'handle', index: i };
    }
  }
  const a = g.pts[0];
  const b = g.pts[1] ?? a;
  if (!a || !b) return null;
  switch (g.drawing.type) {
    case 'trend':
    case 'hline':
    case 'vline':
      return g.line && distToSegment(p, g.line[0], g.line[1]) <= LINE_TOL ? { kind: 'body' } : null;
    case 'ray':
      return distToRay(p, a, b) <= LINE_TOL ? { kind: 'body' } : null;
    case 'rect':
      return distToRectBorder(p, a, b) <= LINE_TOL || pointInRect(p, a, b)
        ? { kind: 'body' }
        : null;
    case 'measure':
      return pointInRect(p, a, b) ? { kind: 'body' } : null;
    case 'fib':
      if (g.fib?.some((l) => p.x >= l.x0 - 4 && p.x <= l.x1 + 4 && Math.abs(p.y - l.y) <= 4))
        return { kind: 'body' };
      return distToSegment(p, a, b) <= LINE_TOL ? { kind: 'body' } : null;
    case 'text': {
      const box = g.box;
      return box && p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h
        ? { kind: 'body' }
        : null;
    }
    default:
      return null;
  }
}

/** Translate every anchor of a drawing by a time/price delta. */
export function moveDrawing(d: Drawing, dt: number, dp: number): Drawing {
  return { ...d, points: d.points.map((p) => ({ time: p.time + dt, price: p.price + dp })) };
}

let idCounter = 0;
export function newDrawingId(): string {
  idCounter = (idCounter + 1) % 1e6;
  return `d${Date.now().toString(36)}${idCounter.toString(36)}`;
}
