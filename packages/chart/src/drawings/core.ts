import type { Anchor, Candle, Drawing } from '../types';
import type { Rect } from '../renderer';
import type { YScale } from '../math/price-scale';
import type { LinearScale } from '../math/scale';
import { extendRay, type Pt } from '../math/geometry';

/** Style fields every shape can override; unset fields fall back to the drawing's own settings. */
export interface ShapeStyle {
  color?: string;
  /** Stroke/fill opacity multiplier 0..1. */
  alpha?: number;
  /** Stroke width in px. */
  width?: number;
  dash?: number[];
  /** Not hit-testable (decorations such as huge fills). */
  noHit?: boolean;
}

export interface LineShape extends ShapeStyle {
  k: 'line';
  a: Pt;
  b: Pt;
}

export interface PolyShape extends ShapeStyle {
  k: 'poly';
  pts: Pt[];
  closed?: boolean;
  /** Fill opacity (0 = none). Filled closed polygons are also hit-testable inside. */
  fill?: number;
  /** Skip the outline. */
  noStroke?: boolean;
}

export interface LabelShape extends ShapeStyle {
  k: 'label';
  x: number;
  y: number;
  text: string;
  align?: 'left' | 'center' | 'right';
  /** Vertical anchor of y: the text sits above (`bottom`), below (`top`) or centred on y. */
  base?: 'top' | 'middle' | 'bottom';
  /** Pill background colour. */
  bg?: string;
  fg?: string;
  size?: number;
  /** Paint a translucent theme-background backing behind the text (no pill colour). */
  halo?: boolean;
  /** Computed by the resolver (CSS px), used for painting the pill and hit-testing. */
  box?: { x: number; y: number; w: number; h: number };
}

export type Shape = LineShape | PolyShape | LabelShape;

export interface ResolveCtx {
  plot: Rect;
  xScale: LinearScale;
  yScale: YScale;
  interval: number;
  precision: number;
  measureText(text: string): number;
  fontSize: number;
  candles: readonly Candle[];
  up: string;
  down: string;
}

/** Everything a tool's resolver needs. */
export interface ToolEnv {
  d: Drawing;
  /** Anchors in data space. */
  pts: Anchor[];
  /** The same anchors in CSS px (index-aligned with `pts`). */
  px: Pt[];
  ctx: ResolveCtx;
  bounds: { x0: number; y0: number; x1: number; y1: number };
  x(time: number): number;
  y(price: number): number;
  price(py: number): number;
  time(pxX: number): number;
}

export interface ToolResult {
  shapes: Shape[];
  /** Replace the draggable handle positions (default: the anchors). */
  handles?: Pt[];
  /** Price-axis tags (e.g. horizontal lines). */
  axis?: { y: number; text: string }[];
}

export type AnchorSpec = number | 'free' | 'poly';

export interface ToolDef {
  type: string;
  label: string;
  group: ToolGroup;
  /** Fixed anchor count, 'free' (press-drag-release freehand) or 'poly' (click per point, double-click to finish). */
  anchors: AnchorSpec;
  /** The tool asks the user for text after creation. */
  needsText?: boolean;
  /** Anchors the user places; the tool derives the remaining ones (`complete`). */
  place?: number;
  complete?(placed: Anchor[]): Anchor[];
  /** Selectable fib-like levels (value list) and the default enabled subset. */
  levels?: { all: readonly number[]; defaults: readonly number[] };
  /** Honours the drawing's extendLeft / extendRight. */
  extend?: boolean;
  resolve(env: ToolEnv): ToolResult;
}

export type ToolGroup =
  | 'lines'
  | 'channels'
  | 'pitchfork'
  | 'fib'
  | 'gann'
  | 'patterns'
  | 'elliott'
  | 'cycles'
  | 'projection'
  | 'brushes'
  | 'arrows'
  | 'shapes'
  | 'text';

export const GROUP_LABEL: Record<ToolGroup, string> = {
  lines: 'Lines',
  channels: 'Channels',
  pitchfork: 'Pitchforks',
  fib: 'Fibonacci',
  gann: 'Gann',
  patterns: 'Chart patterns',
  elliott: 'Elliott waves',
  cycles: 'Cycles',
  projection: 'Projection & measure',
  brushes: 'Brushes & curves',
  arrows: 'Arrows',
  shapes: 'Shapes',
  text: 'Text & notes',
};

// ------------------------------------------------------------------ small helpers

export const line = (a: Pt, b: Pt, s: ShapeStyle = {}): LineShape => ({ k: 'line', a, b, ...s });
export const poly = (pts: Pt[], o: Omit<PolyShape, 'k' | 'pts'> = {}): PolyShape => ({
  k: 'poly',
  pts,
  ...o,
});
export const label = (
  x: number,
  y: number,
  text: string,
  o: Omit<LabelShape, 'k' | 'x' | 'y' | 'text'> = {},
): LabelShape => ({ k: 'label', x, y, text, ...o });

export const DASH = [5, 4];
export const DOT = [1.5, 4];

/** Line through a and b, optionally extended to the plot edge on either side. */
export function extendedSegment(
  a: Pt,
  b: Pt,
  bounds: ToolEnv['bounds'],
  left: boolean,
  right: boolean,
): [Pt, Pt] {
  if (a.x === b.x && a.y === b.y) return [a, b];
  const far = (p: Pt, q: Pt) => extendRay(p, q, bounds);
  return [left ? far(b, a) : a, right ? far(a, b) : b];
}

/** A line honouring the drawing's extend flags (and forced flags for ray-like tools). */
export function lineExt(
  env: ToolEnv,
  a: Pt,
  b: Pt,
  force: { left?: boolean; right?: boolean } = {},
  s: ShapeStyle = {},
): LineShape {
  const [p, q] = extendedSegment(
    a,
    b,
    env.bounds,
    force.left ?? !!env.d.extendLeft,
    force.right ?? !!env.d.extendRight,
  );
  return line(p, q, s);
}

export function mid(a: Pt, b: Pt): Pt {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function lerp(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export const angleOf = (a: Pt, b: Pt): number => Math.atan2(b.y - a.y, b.x - a.x);

/** Filled triangular arrow head at `tip` pointing along `angle`. */
export function arrowHead(tip: Pt, angle: number, size = 9, s: ShapeStyle = {}): PolyShape {
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  const back = (d: number, w: number): Pt => ({
    x: tip.x - c * d - sn * w,
    y: tip.y - sn * d + c * w,
  });
  return poly([tip, back(size, size * 0.45), back(size, -size * 0.45)], {
    closed: true,
    fill: 1,
    noHit: true,
    ...s,
  });
}

/** Sample an elliptical arc (angles in radians, y down). */
export function arcPoints(c: Pt, rx: number, ry: number, a0: number, a1: number, steps = 48): Pt[] {
  const out: Pt[] = [];
  const n = Math.max(2, Math.ceil((steps * Math.abs(a1 - a0)) / (Math.PI * 2)) + 2);
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push({ x: c.x + Math.cos(a) * rx, y: c.y + Math.sin(a) * ry });
  }
  return out;
}

export const circlePoints = (c: Pt, rx: number, ry = rx): Pt[] =>
  arcPoints(c, rx, ry, 0, Math.PI * 2, 72);

/** Level list for a drawing: its own selection or the tool defaults. */
export function levelsOf(d: Drawing, def: ToolDef['levels'] | undefined): number[] {
  if (!def) return [];
  const on = d.levels && d.levels.length ? d.levels : def.defaults;
  return def.all.filter((l) => on.includes(l));
}

/** Palette used for fibonacci-like levels, keyed by value so toggling levels keeps colours stable. */
export const LEVEL_COLORS: Record<string, string> = {
  '0': '#8b93a7',
  '0.236': '#ff6b6b',
  '0.382': '#ffa94d',
  '0.5': '#5fd38d',
  '0.618': '#4fc3f7',
  '0.786': '#5d9cff',
  '1': '#8b93a7',
  '1.272': '#b197fc',
  '1.382': '#e599f7',
  '1.618': '#f783ac',
  '2': '#8b93a7',
  '2.618': '#ff8787',
  '3.618': '#ffc078',
  '4.236': '#da77f2',
};
export const levelColor = (l: number): string => LEVEL_COLORS[String(l)] ?? '#8b93a7';
/** Level colour honouring the drawing's per-level overrides. */
export const levelColorOf = (d: Drawing, l: number): string =>
  d.levelColors?.[String(l)] ?? levelColor(l);
export const FIB_COLORS = Object.values(LEVEL_COLORS);

/** Standard fib level sets. */
export const FIB_RETRACE_LEVELS = {
  all: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.618, 3.618, 4.236],
  defaults: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1],
} as const;
export const FIB_EXT_LEVELS = {
  all: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2, 2.618, 3.618, 4.236],
  defaults: [0, 0.382, 0.618, 1, 1.618, 2.618, 4.236],
} as const;
export const FIB_TIME_LEVELS = {
  all: [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.382, 2.618, 3, 4.236],
  defaults: [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.618],
} as const;
export const FIB_RADIAL_LEVELS = {
  all: [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2, 2.618],
  defaults: [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618],
} as const;
