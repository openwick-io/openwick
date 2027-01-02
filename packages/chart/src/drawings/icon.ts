import { LinearScale } from '../math/scale';
import type { Anchor, Candle, Drawing, DrawingType } from '../types';
import type { ResolveCtx } from './core';
import { resolveDrawing } from './index';
import { toolDef } from './tools';

/** Each tool is resolved on a tiny 24x24 chart with representative anchors, to see what it paints. */
const SIZE = 24;
const candles: Candle[] = Array.from({ length: 25 }, (_, i) => {
  const c = 12 + Math.sin(i / 3) * 5 + i * 0.1;
  return { time: i, open: c, high: c + 1.5, low: c - 1.5, close: c + 0.5, volume: 4 + (i % 5) };
});

const ctx: ResolveCtx = {
  plot: { x: 1, y: 1, w: SIZE - 2, h: SIZE - 2 },
  // time = x px, price = (24 - y) px
  xScale: new LinearScale(0, SIZE, 0, SIZE),
  yScale: new LinearScale(SIZE, 0, 0, SIZE) as unknown as ResolveCtx['yScale'],
  interval: 1,
  precision: 2,
  measureText: () => 8,
  fontSize: 4,
  candles,
  up: 'currentColor',
  down: 'currentColor',
};

const ZIG: [number, number][] = [
  [3, 18],
  [8, 7],
  [12, 15],
  [16, 5],
  [19, 14],
  [21, 8],
  [22, 16],
];

/** Tools whose generic zig-zag would look identical to a sibling get their own sample anchors. */
const WAVE: [number, number][] = Array.from({ length: 12 }, (_, i) => [
  3 + i * 1.7,
  12 - Math.sin(i * 0.9) * 6,
]);

const OVERRIDE: Partial<Record<DrawingType, [number, number][]>> = {
  'bars-pattern': [
    [2, 12],
    [9, 12],
    [14, 12],
  ],
  'ghost-feed': [
    [2, 12],
    [9, 12],
    [14, 12],
  ],
  brush: WAVE,
  highlighter: WAVE,
  'elliott-triangle': [
    [3, 16],
    [7, 6],
    [11, 15],
    [14, 9],
    [17, 14],
    [21, 11],
  ],
  'elliott-triple': [
    [3, 17],
    [7, 9],
    [10, 14],
    [14, 6],
    [17, 12],
    [21, 8],
  ],
  'elliott-double': [
    [3, 17],
    [9, 7],
    [14, 14],
    [21, 5],
  ],
  short: [
    [4, 8],
    [20, 18],
  ],
  'elliott-correction': [
    [3, 6],
    [9, 17],
    [14, 10],
    [21, 19],
  ],
};

function sample(type: DrawingType): Anchor[] {
  const def = toolDef(type);
  const o = OVERRIDE[type];
  const n = typeof def.anchors === 'number' ? (def.place ?? def.anchors) : 6;
  let pts: [number, number][];
  if (o) pts = o;
  else if (n === 1) pts = [[12, 12]];
  else if (n === 2)
    pts = [
      [4, 18],
      [20, 6],
    ];
  else if (n === 3)
    pts = [
      [4, 18],
      [11, 6],
      [20, 14],
    ];
  else pts = ZIG.slice(0, n);
  // 7-point patterns need a 7th anchor beyond the zigzag
  while (pts.length < n) pts.push([22, 10]);
  let a = pts.map(([x, y]) => ({ time: x, price: SIZE - y }));
  if (def.complete) a = def.complete(a);
  return a;
}

const fillCache = new Map<string, boolean>();
/** Whether a tool paints a tunable fill (drives the fill-opacity setting). */
export function toolFillable(type: DrawingType): boolean {
  let v = fillCache.get(type);
  if (v === undefined) {
    const d: Drawing = { id: 'icon', type, points: sample(type), color: 'currentColor', text: 'T' };
    v = resolveDrawing(d, ctx, false, false).shapes.some(
      (s) => s.k === 'poly' && !!s.closed && !!s.fill && s.fill < 0.9,
    );
    fillCache.set(type, v);
  }
  return v;
}

const labelCache = new Map<string, boolean>();
/** Whether a tool paints level / price labels the user can hide (text tools do not count). */
export function toolHasLabels(type: DrawingType): boolean {
  let v = labelCache.get(type);
  if (v === undefined) {
    const d: Drawing = { id: 'icon', type, points: sample(type), color: 'currentColor', text: 'T' };
    const g = resolveDrawing(d, ctx, false, false);
    v =
      !toolDef(type).needsText &&
      type !== 'sticker' &&
      (g.axis.length > 0 || g.shapes.some((s) => s.k === 'label'));
    labelCache.set(type, v);
  }
  return v;
}
