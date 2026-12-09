import { formatValue } from '../math/format';
import type { Pt } from '../math/geometry';
import {
  DASH,
  DOT,
  FIB_EXT_LEVELS,
  FIB_RADIAL_LEVELS,
  FIB_RETRACE_LEVELS,
  FIB_TIME_LEVELS,
  angleOf,
  arcPoints,
  circlePoints,
  extendedSegment,
  label,
  levelColorOf,
  levelsOf,
  line,
  mid,
  poly,
  type Shape,
  type ToolDef,
  type ToolEnv,
} from './core';

const fmt = (e: ToolEnv, v: number) => formatValue(v, e.ctx.precision);
const LC = (e: ToolEnv, l: number) => levelColorOf(e.d, l);
const lvlText = (l: number) => String(+l.toFixed(3));

/** Horizontal level lines between two x positions with a coloured band between neighbours. */
function horizontalLevels(
  e: ToolEnv,
  levels: { level: number; price: number }[],
  x0: number,
  x1: number,
  withPrice = true,
): Shape[] {
  const out: Shape[] = [];
  const ys = levels.map((l) => e.y(l.price));
  for (let i = 0; i < levels.length - 1; i++) {
    const y0 = ys[i]!;
    const y1 = ys[i + 1]!;
    out.push(
      poly(
        [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ],
        {
          closed: true,
          fill: 0.07,
          noStroke: true,
          color: LC(e, levels[i + 1]!.level),
          noHit: true,
        },
      ),
    );
  }
  levels.forEach((l, i) => {
    const y = ys[i]!;
    const c = LC(e, l.level);
    out.push(line({ x: x0, y }, { x: x1, y }, { color: c, width: 1 }));
    out.push(
      label(x0 - 6, y, withPrice ? `${lvlText(l.level)} (${fmt(e, l.price)})` : lvlText(l.level), {
        align: 'right',
        base: 'middle',
        fg: c,
      }),
    );
  });
  return out;
}

const spanX = (e: ToolEnv, a: Pt, b: Pt): [number, number] => {
  let x0 = Math.min(a.x, b.x);
  let x1 = Math.max(a.x, b.x);
  if (e.d.extendLeft) x0 = e.bounds.x0;
  if (e.d.extendRight) x1 = e.bounds.x1;
  return [x0, x1];
};

export const FIB_TOOLS: ToolDef[] = [
  {
    type: 'fib',
    label: 'Fib retracement',
    group: 'fib',
    anchors: 2,
    extend: true,
    levels: FIB_RETRACE_LEVELS,
    resolve: (e) => {
      const [p0, p1] = [e.pts[0]!, e.pts[1]!];
      const [a, b] = [e.px[0]!, e.px[1]!];
      const [x0, x1] = spanX(e, a, b);
      // level 0 sits on the second anchor, 1 on the first
      const lv = levelsOf(e.d, FIB_RETRACE_LEVELS).map((level) => ({
        level,
        price: p1.price + (p0.price - p1.price) * level,
      }));
      return {
        shapes: [...horizontalLevels(e, lv, x0, x1), line(a, b, { dash: DASH, alpha: 0.8 })],
      };
    },
  },
  {
    type: 'fib-extension',
    label: 'Trend-based fib extension',
    group: 'fib',
    anchors: 3,
    extend: true,
    levels: FIB_EXT_LEVELS,
    resolve: (e) => {
      const [p0, p1, p2] = [e.pts[0]!, e.pts[1]!, e.pts[2]!];
      const [a, b, c] = [e.px[0]!, e.px[1]!, e.px[2]!];
      const lv = levelsOf(e.d, FIB_EXT_LEVELS).map((level) => ({
        level,
        price: p2.price + (p1.price - p0.price) * level,
      }));
      const x0 = c.x;
      const x1 = e.d.extendRight === false ? Math.max(c.x + 40, b.x) : e.bounds.x1;
      return {
        shapes: [
          ...horizontalLevels(e, lv, x0, x1),
          line(a, b, { dash: DASH, alpha: 0.8 }),
          line(b, c, { dash: DASH, alpha: 0.8 }),
        ],
      };
    },
  },
  {
    type: 'fib-channel',
    label: 'Fib channel',
    group: 'fib',
    anchors: 3,
    extend: true,
    levels: FIB_EXT_LEVELS,
    resolve: (e) => {
      const [a, b, c] = [e.px[0]!, e.px[1]!, e.px[2]!];
      const t = b.x === a.x ? 0 : (c.x - a.x) / (b.x - a.x);
      const off = c.y - (a.y + (b.y - a.y) * t);
      const lv = levelsOf(e.d, FIB_EXT_LEVELS);
      const shapes: Shape[] = [];
      const seg = (l: number): [Pt, Pt] =>
        extendedSegment(
          { x: a.x, y: a.y + off * l },
          { x: b.x, y: b.y + off * l },
          e.bounds,
          !!e.d.extendLeft,
          !!e.d.extendRight,
        );
      lv.forEach((l, i) => {
        const [p, q] = seg(l);
        const col = LC(e, l);
        if (i < lv.length - 1) {
          const [p2, q2] = seg(lv[i + 1]!);
          shapes.push(
            poly([p, q, q2, p2], {
              closed: true,
              fill: 0.06,
              noStroke: true,
              color: LC(e, lv[i + 1]!),
              noHit: true,
            }),
          );
        }
        shapes.push(line(p, q, { color: col, width: 1 }));
        shapes.push(label(q.x + 4, q.y, lvlText(l), { align: 'left', base: 'middle', fg: col }));
      });
      shapes.push(line(a, b, { dash: DASH, alpha: 0.6 }));
      return { shapes };
    },
  },
  {
    type: 'fib-time-zones',
    label: 'Fib time zones',
    group: 'fib',
    anchors: 2,
    resolve: (e) => {
      const unit = e.pts[1]!.time - e.pts[0]!.time;
      if (unit === 0) return { shapes: [] };
      const seq = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377];
      const shapes: Shape[] = [];
      let prev: number | null = null;
      for (const n of seq) {
        const x = e.x(e.pts[0]!.time + n * unit);
        if (x < e.bounds.x0 - 1 || x > e.bounds.x1 + 1) continue;
        if (prev !== null) {
          shapes.push(
            poly(
              [
                { x: prev, y: e.bounds.y0 },
                { x, y: e.bounds.y0 },
                { x, y: e.bounds.y1 },
                { x: prev, y: e.bounds.y1 },
              ],
              { closed: true, fill: n % 2 ? 0.04 : 0.0, noStroke: true, noHit: true },
            ),
          );
        }
        prev = x;
        shapes.push(line({ x, y: e.bounds.y0 }, { x, y: e.bounds.y1 }, { width: 1 }));
        shapes.push(label(x + 3, e.bounds.y0 + 8, String(n), { align: 'left', base: 'middle' }));
      }
      shapes.push(line(e.px[0]!, e.px[1]!, { dash: DASH, alpha: 0.6 }));
      return { shapes };
    },
  },
  {
    type: 'fib-time-ext',
    label: 'Trend-based fib time',
    group: 'fib',
    anchors: 3,
    levels: FIB_TIME_LEVELS,
    resolve: (e) => {
      const unit = e.pts[1]!.time - e.pts[0]!.time;
      const shapes: Shape[] = [];
      for (const l of levelsOf(e.d, FIB_TIME_LEVELS)) {
        const x = e.x(e.pts[2]!.time + l * unit);
        if (x < e.bounds.x0 - 1 || x > e.bounds.x1 + 1) continue;
        const c = LC(e, l);
        shapes.push(line({ x, y: e.bounds.y0 }, { x, y: e.bounds.y1 }, { color: c, width: 1 }));
        shapes.push(
          label(x + 3, e.bounds.y0 + 8, lvlText(l), { align: 'left', base: 'middle', fg: c }),
        );
      }
      shapes.push(line(e.px[0]!, e.px[1]!, { dash: DASH, alpha: 0.6 }));
      shapes.push(line(e.px[1]!, e.px[2]!, { dash: DASH, alpha: 0.6 }));
      return { shapes };
    },
  },
  {
    type: 'fib-fan',
    label: 'Fib speed resistance fan',
    group: 'fib',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const Ls = [0.25, 0.382, 0.5, 0.618, 0.75, 1];
      const shapes: Shape[] = [
        poly([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], {
          closed: true,
          fill: 0.03,
          dash: DOT,
          alpha: 0.5,
          width: 1,
          noHit: true,
        }),
      ];
      const ray = (to: Pt, col: string, text: string) => {
        const [, far] = extendedSegment(a, to, e.bounds, false, true);
        shapes.push(line(a, far, { color: col, width: 1 }));
        shapes.push(
          label(to.x, to.y, text, { align: dx >= 0 ? 'left' : 'right', base: 'middle', fg: col }),
        );
      };
      for (const l of Ls) {
        ray({ x: b.x, y: a.y + dy * l }, LC(e, l === 0.25 || l === 0.75 ? 0.5 : l), lvlText(l));
        if (l < 1)
          ray({ x: a.x + dx * l, y: b.y }, LC(e, l === 0.25 || l === 0.75 ? 0.5 : l), lvlText(l));
      }
      return { shapes };
    },
  },
  {
    type: 'fib-circles',
    label: 'Fib circles',
    group: 'fib',
    anchors: 2,
    levels: FIB_RADIAL_LEVELS,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const c = mid(a, b);
      const r0 = Math.hypot(b.x - a.x, b.y - a.y) / 2;
      const shapes: Shape[] = [line(a, b, { dash: DASH, alpha: 0.6 })];
      for (const l of levelsOf(e.d, FIB_RADIAL_LEVELS)) {
        const col = LC(e, l);
        shapes.push(poly(circlePoints(c, r0 * l), { color: col, width: 1, fill: 0.03 }));
        shapes.push(
          label(c.x, c.y - r0 * l, lvlText(l), { align: 'center', base: 'bottom', fg: col }),
        );
      }
      return { shapes };
    },
  },
  {
    type: 'fib-spiral',
    label: 'Fib spiral',
    group: 'fib',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const r0 = Math.hypot(b.x - a.x, b.y - a.y);
      if (r0 < 2) return { shapes: [] };
      const th0 = angleOf(a, b);
      const phi = (1 + Math.sqrt(5)) / 2;
      const k = Math.log(phi) / (Math.PI / 2);
      const pts: Pt[] = [];
      for (let th = -Math.PI * 7; th <= Math.PI; th += 0.05) {
        const r = r0 * Math.exp(k * th);
        if (r < 0.6 || r > 4000) continue;
        pts.push({ x: a.x + Math.cos(th0 + th) * r, y: a.y + Math.sin(th0 + th) * r });
      }
      return { shapes: [poly(pts), line(a, b, { dash: DASH, alpha: 0.6 })] };
    },
  },
  {
    type: 'fib-arcs',
    label: 'Fib speed resistance arcs',
    group: 'fib',
    anchors: 2,
    levels: FIB_RADIAL_LEVELS,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const r0 = Math.hypot(b.x - a.x, b.y - a.y);
      const th = angleOf(a, b);
      const shapes: Shape[] = [line(a, b, { dash: DASH, alpha: 0.6 })];
      for (const l of levelsOf(e.d, FIB_RADIAL_LEVELS)) {
        const col = LC(e, l);
        shapes.push(
          poly(arcPoints(a, r0 * l, r0 * l, th - Math.PI / 2, th + Math.PI / 2), {
            color: col,
            width: 1,
          }),
        );
        shapes.push(
          label(a.x + Math.cos(th) * r0 * l, a.y + Math.sin(th) * r0 * l, lvlText(l), {
            align: 'left',
            base: 'middle',
            fg: col,
          }),
        );
      }
      return { shapes };
    },
  },
  {
    type: 'fib-wedge',
    label: 'Fib wedge',
    group: 'fib',
    anchors: 3,
    levels: FIB_RADIAL_LEVELS,
    resolve: (e) => {
      const [a, b, c] = [e.px[0]!, e.px[1]!, e.px[2]!];
      const r1 = Math.hypot(b.x - a.x, b.y - a.y);
      const a1 = angleOf(a, b);
      let a2 = angleOf(a, c);
      while (a2 - a1 > Math.PI) a2 -= Math.PI * 2;
      while (a2 - a1 < -Math.PI) a2 += Math.PI * 2;
      const lv = levelsOf(e.d, FIB_RADIAL_LEVELS);
      const rMax = r1 * Math.max(1, ...lv);
      const at = (ang: number, r: number): Pt => ({
        x: a.x + Math.cos(ang) * r,
        y: a.y + Math.sin(ang) * r,
      });
      const shapes: Shape[] = [
        poly([a, at(a1, rMax), at(a2, rMax)], {
          closed: true,
          fill: 0.04,
          noStroke: true,
          noHit: true,
        }),
        line(a, at(a1, rMax)),
        line(a, at(a2, rMax)),
      ];
      for (const l of lv) {
        const col = LC(e, l);
        shapes.push(poly(arcPoints(a, r1 * l, r1 * l, a1, a2, 24), { color: col, width: 1 }));
        shapes.push(
          label(at(a1, r1 * l).x, at(a1, r1 * l).y, lvlText(l), {
            align: 'center',
            base: 'bottom',
            fg: col,
          }),
        );
      }
      return { shapes };
    },
  },
];
