import { formatValue } from '../math/format';
import type { Pt } from '../math/geometry';
import type { Anchor } from '../types';
import { arcPoints, arrowHead, circlePoints, label, line, mid, poly, type ToolDef } from './core';

/** Circle through three points (px); null when they are collinear. */
function circumcircle(a: Pt, b: Pt, c: Pt): { c: Pt; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { c: { x: ux, y: uy }, r: Math.hypot(a.x - ux, a.y - uy) };
}

const rectPts = (a: Pt, b: Pt): Pt[] => [
  { x: a.x, y: a.y },
  { x: b.x, y: a.y },
  { x: b.x, y: b.y },
  { x: a.x, y: b.y },
];

/** Third anchor halfway between and offset, so 2 clicks give a visible curve/arc. */
const bulge =
  (k: number) =>
  (placed: Anchor[]): Anchor[] => {
    const [a, b] = placed as [Anchor, Anchor];
    return [
      a,
      {
        time: (a.time + b.time) / 2,
        price: (a.price + b.price) / 2 + Math.abs(b.price - a.price) * k + 1e-9,
      },
      b,
    ];
  };

/** Curated sticker set (plain emoji: no external assets). */
export const STICKERS = [
  '🚀',
  '🔥',
  '💎',
  '🐂',
  '🐻',
  '👀',
  '⚠️',
  '✅',
  '❌',
  '💰',
  '📈',
  '📉',
  '🎯',
  '⭐',
  '❤️',
  '🤔',
];

export const SHAPE_TOOLS: ToolDef[] = [
  // ---------------------------------------------------------------- brushes & curves
  {
    type: 'brush',
    label: 'Brush',
    group: 'brushes',
    anchors: 'free',
    resolve: (e) => ({ shapes: [poly(e.px)], handles: [] }),
  },
  {
    type: 'highlighter',
    label: 'Highlighter',
    group: 'brushes',
    anchors: 'free',
    resolve: (e) => ({ shapes: [poly(e.px, { width: 14, alpha: 0.3 })], handles: [] }),
  },
  {
    type: 'polyline',
    label: 'Polyline',
    group: 'brushes',
    anchors: 'poly',
    resolve: (e) => ({ shapes: [poly(e.px, { fill: 0.0 })] }),
  },
  {
    type: 'path',
    label: 'Path',
    group: 'brushes',
    anchors: 'poly',
    resolve: (e) => {
      const n = e.px.length;
      const last = e.px[n - 1]!;
      const prev = e.px[n - 2];
      const shapes = [poly(e.px)];
      if (prev && (prev.x !== last.x || prev.y !== last.y)) {
        shapes.push(arrowHead(last, Math.atan2(last.y - prev.y, last.x - prev.x), 11));
      }
      return { shapes };
    },
  },
  {
    type: 'curve',
    label: 'Curve',
    group: 'brushes',
    anchors: 3,
    place: 2,
    complete: bulge(0.4),
    resolve: (e) => {
      const [a, m, b] = [e.px[0]!, e.px[1]!, e.px[2]!];
      // control point so the curve passes through m at t = 0.5
      const c = { x: 2 * m.x - (a.x + b.x) / 2, y: 2 * m.y - (a.y + b.y) / 2 };
      const pts: Pt[] = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const u = 1 - t;
        pts.push({
          x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
          y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
        });
      }
      return { shapes: [poly(pts)] };
    },
  },
  // ---------------------------------------------------------------- arrows
  {
    type: 'arrow-marker',
    label: 'Arrow marker',
    group: 'arrows',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 2) return { shapes: [] };
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const head = Math.min(len * 0.45, 26);
      const w = Math.min(Math.max(len * 0.12, 3), 9);
      const hw = w * 2.4;
      const P = (d: number, off: number): Pt => ({
        x: a.x + c * d - s * off,
        y: a.y + s * d + c * off,
      });
      return {
        shapes: [
          poly(
            [
              P(0, -w / 2),
              P(len - head, -w / 2),
              P(len - head, -hw),
              P(len, 0),
              P(len - head, hw),
              P(len - head, w / 2),
              P(0, w / 2),
            ],
            {
              closed: true,
              fill: 0.85,
            },
          ),
        ],
      };
    },
  },
  ...(['up', 'down'] as const).map((dir): ToolDef => ({
    type: `arrow-${dir}`,
    label: dir === 'up' ? 'Arrow mark up' : 'Arrow mark down',
    group: 'arrows',
    anchors: 1,
    resolve: (e) => {
      const p = e.px[0]!;
      const s = dir === 'up' ? 1 : -1;
      const T = (x: number, y: number): Pt => ({ x: p.x + x, y: p.y + s * y });
      return {
        shapes: [
          poly([T(0, 0), T(10, 12), T(4, 12), T(4, 26), T(-4, 26), T(-4, 12), T(-10, 12)], {
            closed: true,
            fill: 0.9,
            color: dir === 'up' ? e.ctx.up : e.ctx.down,
          }),
        ],
      };
    },
  })),
  // ---------------------------------------------------------------- shapes
  {
    type: 'rect',
    label: 'Rectangle',
    group: 'shapes',
    anchors: 2,
    resolve: (e) => ({ shapes: [poly(rectPts(e.px[0]!, e.px[1]!), { closed: true, fill: 0.14 })] }),
  },
  {
    type: 'rotated-rect',
    label: 'Rotated rectangle',
    group: 'shapes',
    anchors: 3,
    resolve: (e) => {
      const [a, b, c] = [e.px[0]!, e.px[1]!, e.px[2]!];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const w = (c.x - a.x) * nx + (c.y - a.y) * ny;
      const off = { x: nx * w, y: ny * w };
      return {
        shapes: [
          poly([a, b, { x: b.x + off.x, y: b.y + off.y }, { x: a.x + off.x, y: a.y + off.y }], {
            closed: true,
            fill: 0.14,
          }),
        ],
      };
    },
  },
  {
    type: 'circle',
    label: 'Circle',
    group: 'shapes',
    anchors: 2,
    resolve: (e) => {
      const [c, p] = [e.px[0]!, e.px[1]!];
      return {
        shapes: [
          poly(circlePoints(c, Math.hypot(p.x - c.x, p.y - c.y)), { closed: true, fill: 0.14 }),
          line(c, p, { width: 1, dash: [3, 3], alpha: 0.5, noHit: true }),
        ],
      };
    },
  },
  {
    type: 'ellipse',
    label: 'Ellipse',
    group: 'shapes',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const c = mid(a, b);
      return {
        shapes: [
          poly(circlePoints(c, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2), {
            closed: true,
            fill: 0.14,
          }),
        ],
      };
    },
  },
  {
    type: 'triangle',
    label: 'Triangle',
    group: 'shapes',
    anchors: 3,
    resolve: (e) => ({ shapes: [poly(e.px, { closed: true, fill: 0.14 })] }),
  },
  {
    type: 'arc',
    label: 'Arc',
    group: 'shapes',
    anchors: 3,
    place: 2,
    complete: bulge(0.5),
    resolve: (e) => {
      const [a, m, b] = [e.px[0]!, e.px[1]!, e.px[2]!];
      const cc = circumcircle(a, m, b);
      if (!cc) return { shapes: [line(a, b)] };
      const a0 = Math.atan2(a.y - cc.c.y, a.x - cc.c.x);
      const am = Math.atan2(m.y - cc.c.y, m.x - cc.c.x);
      let a1 = Math.atan2(b.y - cc.c.y, b.x - cc.c.x);
      const norm = (v: number) => ((v % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      // go from a to b through m: pick the direction that passes m
      const ccw = norm(am - a0) < norm(a1 - a0);
      a1 = ccw ? a0 + norm(a1 - a0) : a0 - norm(a0 - a1);
      return {
        shapes: [poly(arcPoints(cc.c, cc.r, cc.r, a0, a1, 72), { closed: true, fill: 0.1 })],
      };
    },
  },
  // ---------------------------------------------------------------- text & notes
  {
    type: 'text',
    label: 'Text',
    group: 'text',
    anchors: 1,
    needsText: true,
    resolve: (e) => ({
      shapes: [
        label(e.px[0]!.x, e.px[0]!.y, e.d.text || 'Text', {
          align: 'left',
          base: 'middle',
          size: e.ctx.fontSize + 2,
        }),
      ],
    }),
  },
  {
    type: 'note',
    label: 'Note',
    group: 'text',
    anchors: 1,
    needsText: true,
    resolve: (e) => {
      const p = e.px[0]!;
      return {
        shapes: [
          poly(circlePoints(p, 3), { closed: true, fill: 1, noHit: true }),
          label(p.x + 8, p.y - 8, e.d.text || 'Note', {
            align: 'left',
            base: 'bottom',
            bg: '#f0c64a',
            fg: '#1a1a1a',
          }),
        ],
      };
    },
  },
  {
    type: 'callout',
    label: 'Callout',
    group: 'text',
    anchors: 2,
    needsText: true,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      return {
        shapes: [
          line(a, b, { width: 1 }),
          poly(circlePoints(a, 3), { closed: true, fill: 1, noHit: true }),
          label(b.x, b.y, e.d.text || 'Callout', {
            align: 'center',
            base: 'middle',
            bg: e.d.color,
            fg: '#fff',
          }),
        ],
      };
    },
  },
  {
    type: 'comment',
    label: 'Comment',
    group: 'text',
    anchors: 1,
    needsText: true,
    resolve: (e) => {
      const p = e.px[0]!;
      return {
        shapes: [
          poly([p, { x: p.x + 4, y: p.y - 8 }, { x: p.x + 14, y: p.y - 8 }], {
            closed: true,
            fill: 1,
            noHit: true,
          }),
          label(p.x + 4, p.y - 8, e.d.text || 'Comment', {
            align: 'left',
            base: 'bottom',
            bg: e.d.color,
            fg: '#fff',
          }),
        ],
      };
    },
  },
  {
    type: 'price-label',
    label: 'Price label',
    group: 'text',
    anchors: 1,
    resolve: (e) => {
      const p = e.px[0]!;
      return {
        shapes: [
          poly([p, { x: p.x + 8, y: p.y - 8 }, { x: p.x + 8, y: p.y + 8 }], {
            closed: true,
            fill: 1,
            noHit: true,
          }),
          label(p.x + 8, p.y, formatValue(e.pts[0]!.price, e.ctx.precision), {
            align: 'left',
            base: 'middle',
            bg: e.d.color,
            fg: '#fff',
          }),
        ],
      };
    },
  },
  {
    type: 'flag',
    label: 'Flag mark',
    group: 'text',
    anchors: 1,
    resolve: (e) => {
      const p = e.px[0]!;
      return {
        shapes: [
          line(p, { x: p.x, y: p.y - 26 }),
          poly(
            [
              { x: p.x, y: p.y - 26 },
              { x: p.x + 16, y: p.y - 20 },
              { x: p.x, y: p.y - 13 },
            ],
            { closed: true, fill: 0.95 },
          ),
        ],
      };
    },
  },
  {
    type: 'signpost',
    label: 'Signpost',
    group: 'text',
    anchors: 1,
    needsText: true,
    resolve: (e) => {
      const p = e.px[0]!;
      return {
        shapes: [
          line(p, { x: p.x, y: p.y - 30 }),
          label(p.x, p.y - 30, e.d.text || 'Signpost', {
            align: 'center',
            base: 'bottom',
            bg: e.d.color,
            fg: '#fff',
          }),
        ],
      };
    },
  },
  {
    type: 'sticker',
    label: 'Emoji sticker',
    group: 'text',
    anchors: 1,
    resolve: (e) => {
      const p = e.px[0]!;
      const size = e.d.fontSize ?? 26;
      return {
        shapes: [
          poly(circlePoints(p, size * 0.75), { closed: true, fill: 0.14, width: 1, alpha: 0.7 }),
          label(p.x, p.y, e.d.text || STICKERS[0]!, {
            align: 'center',
            base: 'middle',
            size,
            fg: '#ffffff',
          }),
        ],
      };
    },
  },
];
