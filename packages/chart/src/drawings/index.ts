import type { Drawing } from '../types';
import { distToSegment, type Pt } from '../math/geometry';
import type { LabelShape, ResolveCtx, Shape, ToolDef, ToolEnv } from './core';
import { toolDef } from './tools';

export { STICKERS } from './shapes';
export { FIB_COLORS, GROUP_LABEL, levelColor, levelsOf } from './core';
export type { ResolveCtx, Shape, ToolDef, ToolGroup } from './core';
export { TOOLS, TOOL_BY_TYPE, anchorCount, toolDef, toolGroups } from './tools';

/** Pixel geometry for one drawing, ready to paint and hit-test. */
export interface DrawingGeom {
  drawing: Drawing;
  /** Handle positions in CSS px (the anchors unless the tool says otherwise). */
  pts: Pt[];
  shapes: Shape[];
  /** Price-axis tags (e.g. horizontal lines). */
  axis: { y: number; text: string }[];
  selected: boolean;
  hovered: boolean;
  /** Touch input: handles are drawn larger. */
  touch?: boolean;
  /** Index of the handle being dragged (drawn filled). */
  activeHandle?: number;
}

function placeLabel(l: LabelShape, ctx: ResolveCtx): void {
  const size = l.size ?? ctx.fontSize;
  const pad = l.bg ? 6 : 2;
  const w = ctx.measureText(l.text) * (size / ctx.fontSize) + pad * 2;
  const h = size + (l.bg ? 8 : 4);
  const x = l.align === 'center' ? l.x - w / 2 : l.align === 'right' ? l.x - w : l.x;
  const y = l.base === 'top' ? l.y : l.base === 'bottom' ? l.y - h : l.y - h / 2;
  // keep the box inside the plot so labels at the edge stay readable
  const { plot } = ctx;
  l.box = {
    x: Math.max(plot.x, Math.min(x, plot.x + plot.w - w)),
    y: Math.max(plot.y, Math.min(y, plot.y + plot.h - h)),
    w,
    h,
  };
}

/** Per-drawing overrides applied on top of what the tool resolved: fill opacity, font size, label visibility. */
function applyDrawingStyle(d: Drawing, def: ToolDef, g: DrawingGeom): void {
  if (d.showLabels === false) {
    g.axis = [];
    if (!def.needsText && d.type !== 'sticker') g.shapes = g.shapes.filter((s) => s.k !== 'label');
  }
  if (d.fillAlpha !== undefined) {
    for (const s of g.shapes)
      if (s.k === 'poly' && s.closed && s.fill && s.fill < 0.9) s.fill = d.fillAlpha;
  }
  if (d.fontSize) {
    for (const s of g.shapes) if (s.k === 'label' && d.type !== 'sticker') s.size = d.fontSize;
  }
}

export function resolveDrawing(
  d: Drawing,
  ctx: ResolveCtx,
  selected: boolean,
  hovered: boolean,
): DrawingGeom {
  const { plot, xScale, yScale } = ctx;
  const px = d.points.map((p) => ({ x: xScale.toPx(p.time), y: yScale.toPx(p.price) }));
  const g: DrawingGeom = { drawing: d, pts: px, shapes: [], axis: [], selected, hovered };
  const def = toolDef(d.type);
  if (px.length === 0) return g;
  const env: ToolEnv = {
    d,
    pts: d.points,
    px,
    ctx,
    bounds: { x0: plot.x, y0: plot.y, x1: plot.x + plot.w, y1: plot.y + plot.h },
    x: (t) => xScale.toPx(t),
    y: (p) => yScale.toPx(p),
    price: (y) => yScale.fromPx(y),
    time: (x) => xScale.fromPx(x),
  };
  // tools still being placed may have fewer anchors than they need: repeat the last one
  if (typeof def.anchors === 'number' && px.length < def.anchors) {
    const lastPx = px[px.length - 1] as Pt;
    const lastPt = d.points[d.points.length - 1] as Drawing['points'][number];
    env.px = [...px];
    env.pts = [...d.points];
    while (env.px.length < def.anchors) {
      env.px.push(lastPx);
      env.pts.push(lastPt);
    }
  }
  const r = def.resolve(env);
  g.shapes = r.shapes;
  g.axis = r.axis ?? [];
  g.pts = r.handles ?? px;
  applyDrawingStyle(d, def, g);
  for (const s of g.shapes) {
    if (s.k !== 'label') continue;
    if (def.group === 'fib' && !s.bg) s.halo = true;
    placeLabel(s, ctx);
  }
  return g;
}

export type DrawingHit = { kind: 'handle'; index: number } | { kind: 'body' };

const HANDLE_R = 7;
const LINE_TOL = 6;
/** A fingertip is far less precise than a mouse. */
const HANDLE_R_TOUCH = 22;
const LINE_TOL_TOUCH = 14;

function inPolygon(p: Pt, pts: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i] as Pt;
    const b = pts[j] as Pt;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}

function hitShape(s: Shape, p: Pt, tol: number): boolean {
  if (s.noHit) return false;
  switch (s.k) {
    case 'line':
      return distToSegment(p, s.a, s.b) <= tol;
    case 'label':
      return (
        !!s.box &&
        p.x >= s.box.x &&
        p.x <= s.box.x + s.box.w &&
        p.y >= s.box.y &&
        p.y <= s.box.y + s.box.h
      );
    case 'poly': {
      if (!s.noStroke) {
        const n = s.pts.length;
        for (let i = 0; i < n - 1; i++) {
          if (
            distToSegment(p, s.pts[i] as Pt, s.pts[i + 1] as Pt) <=
            Math.max(tol, (s.width ?? 0) / 2 + 2)
          )
            return true;
        }
        if (s.closed && n > 2 && distToSegment(p, s.pts[n - 1] as Pt, s.pts[0] as Pt) <= tol)
          return true;
      }
      return !!s.fill && !!s.closed && s.pts.length > 2 && inPolygon(p, s.pts);
    }
  }
}

/** Hit-test one drawing at point p. Handles only count for the selected drawing. */
export function hitTestDrawing(
  g: DrawingGeom,
  p: Pt,
  withHandles: boolean,
  touch = false,
): DrawingHit | null {
  if (withHandles) {
    // the nearest handle wins, so two close handles stay reachable with a finger
    let best = -1;
    let bestD = touch ? HANDLE_R_TOUCH : HANDLE_R;
    for (let i = 0; i < g.pts.length; i++) {
      const h = g.pts[i] as Pt;
      const dist = Math.hypot(h.x - p.x, h.y - p.y);
      if (dist <= bestD) {
        best = i;
        bestD = dist;
      }
    }
    if (best >= 0) return { kind: 'handle', index: best };
  }
  const tol = touch ? LINE_TOL_TOUCH : LINE_TOL;
  for (const s of g.shapes) if (hitShape(s, p, tol)) return { kind: 'body' };
  return null;
}

/** Translate every anchor of a drawing by a time/price delta. */
export function moveDrawing(d: Drawing, dt: number, dp: number): Drawing {
  return { ...d, points: d.points.map((p) => ({ time: p.time + dt, price: p.price + dp })) };
}

export function newDrawingId(): string {
  // Also different on two devices at the same moment (account sync).
  const r = crypto.getRandomValues(new Uint32Array(2));
  return `d${Date.now().toString(36)}${r[0]!.toString(36)}${r[1]!.toString(36)}`;
}
