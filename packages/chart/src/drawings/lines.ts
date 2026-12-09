import { formatValue } from '../math/format';
import { formatDuration, measure, type Pt } from '../math/geometry';
import {
  DASH,
  DOT,
  arrowHead,
  label,
  line,
  lineExt,
  mid,
  poly,
  type ToolDef,
  type ToolEnv,
} from './core';

const fmt = (env: ToolEnv, v: number) => formatValue(v, env.ctx.precision);

function infoText(env: ToolEnv): string[] {
  const [p0, p1] = [env.pts[0]!, env.pts[1] ?? env.pts[0]!];
  const m = measure(p0, p1, env.ctx.interval);
  const sign = m.priceDiff >= 0 ? '+' : '';
  const a = env.px[0]!;
  const b = env.px[1] ?? a;
  const deg = (-Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return [
    `${sign}${fmt(env, m.priceDiff)} (${sign}${m.pct.toFixed(2)}%)`,
    `${m.bars} bars, ${formatDuration(m.timeMs)}`,
    `${deg.toFixed(1)}°`,
  ];
}

/** Linear regression of close over the candles between two times: returns px line ends and σ in price. */
export function regression(
  env: ToolEnv,
  t0: number,
  t1: number,
): { a: { t: number; p: number }; b: { t: number; p: number }; sigma: number } | null {
  const lo = Math.min(t0, t1);
  const hi = Math.max(t0, t1);
  const cs = env.ctx.candles.filter((c) => c.time >= lo && c.time <= hi);
  const n = cs.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  let sxx = 0;
  cs.forEach((c, i) => {
    sx += i;
    sy += c.close;
    sxy += i * c.close;
    sxx += i * i;
  });
  const den = n * sxx - sx * sx;
  const slope = den === 0 ? 0 : (n * sxy - sx * sy) / den;
  const icpt = (sy - slope * sx) / n;
  let ss = 0;
  cs.forEach((c, i) => {
    const e = c.close - (icpt + slope * i);
    ss += e * e;
  });
  return {
    a: { t: cs[0]!.time, p: icpt },
    b: { t: cs[n - 1]!.time, p: icpt + slope * (n - 1) },
    sigma: Math.sqrt(ss / n),
  };
}

export const LINE_TOOLS: ToolDef[] = [
  {
    type: 'trend',
    label: 'Trend line',
    group: 'lines',
    anchors: 2,
    extend: true,
    resolve: (e) => ({ shapes: [lineExt(e, e.px[0]!, e.px[1]!)] }),
  },
  {
    type: 'ray',
    label: 'Ray',
    group: 'lines',
    anchors: 2,
    resolve: (e) => ({ shapes: [lineExt(e, e.px[0]!, e.px[1]!, { left: false, right: true })] }),
  },
  {
    type: 'info-line',
    label: 'Info line',
    group: 'lines',
    anchors: 2,
    extend: true,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const lines = infoText(e);
      const m = mid(a, b);
      return {
        shapes: [
          lineExt(e, a, b),
          ...lines.map((t, i) =>
            label(m.x, m.y - 8 - (lines.length - 1 - i) * 17, t, {
              align: 'center',
              base: 'bottom',
              bg: e.d.color,
              fg: '#fff',
            }),
          ),
        ],
      };
    },
  },
  {
    type: 'extended',
    label: 'Extended line',
    group: 'lines',
    anchors: 2,
    resolve: (e) => ({ shapes: [lineExt(e, e.px[0]!, e.px[1]!, { left: true, right: true })] }),
  },
  {
    type: 'trend-angle',
    label: 'Trend angle',
    group: 'lines',
    anchors: 2,
    extend: true,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const deg = (-Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      const r = Math.min(46, Math.hypot(b.x - a.x, b.y - a.y) / 2);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const arc: Pt[] = [];
      const dir = b.x >= a.x ? 0 : Math.PI;
      const n = 16;
      for (let i = 0; i <= n; i++) {
        const t = dir + ((ang - dir) * i) / n;
        arc.push({ x: a.x + Math.cos(t) * r, y: a.y + Math.sin(t) * r });
      }
      return {
        shapes: [
          lineExt(e, a, b),
          line(
            { x: a.x, y: a.y },
            { x: b.x >= a.x ? a.x + Math.max(60, r * 2) : a.x - Math.max(60, r * 2), y: a.y },
            {
              dash: DASH,
              alpha: 0.7,
            },
          ),
          poly(arc, { alpha: 0.9, noHit: true }),
          label(a.x + (b.x >= a.x ? r + 8 : -r - 8), a.y - 6, `${deg.toFixed(1)}°`, {
            align: b.x >= a.x ? 'left' : 'right',
            base: 'bottom',
          }),
        ],
      };
    },
  },
  {
    type: 'hline',
    label: 'Horizontal line',
    group: 'lines',
    anchors: 1,
    resolve: (e) => {
      const a = e.px[0]!;
      const handle = {
        x: Math.min(Math.max(a.x, e.bounds.x0 + 20), e.bounds.x1 - 20),
        y: a.y,
      };
      return {
        shapes: [line({ x: e.bounds.x0, y: a.y }, { x: e.bounds.x1, y: a.y })],
        handles: [handle],
        axis: [{ y: a.y, text: fmt(e, e.pts[0]!.price) }],
      };
    },
  },
  {
    type: 'hray',
    label: 'Horizontal ray',
    group: 'lines',
    anchors: 1,
    resolve: (e) => {
      const a = e.px[0]!;
      return {
        shapes: [line(a, { x: e.bounds.x1, y: a.y })],
        axis: [{ y: a.y, text: fmt(e, e.pts[0]!.price) }],
      };
    },
  },
  {
    type: 'vline',
    label: 'Vertical line',
    group: 'lines',
    anchors: 1,
    resolve: (e) => {
      const a = e.px[0]!;
      return {
        shapes: [line({ x: a.x, y: e.bounds.y0 }, { x: a.x, y: e.bounds.y1 })],
        handles: [{ x: a.x, y: Math.min(Math.max(a.y, e.bounds.y0 + 20), e.bounds.y1 - 20) }],
      };
    },
  },
  {
    type: 'cross',
    label: 'Cross line',
    group: 'lines',
    anchors: 1,
    resolve: (e) => {
      const a = e.px[0]!;
      return {
        shapes: [
          line({ x: e.bounds.x0, y: a.y }, { x: e.bounds.x1, y: a.y }),
          line({ x: a.x, y: e.bounds.y0 }, { x: a.x, y: e.bounds.y1 }),
        ],
        axis: [{ y: a.y, text: fmt(e, e.pts[0]!.price) }],
      };
    },
  },
  // ---------------------------------------------------------------- channels
  {
    type: 'parallel-channel',
    label: 'Parallel channel',
    group: 'channels',
    anchors: 3,
    extend: true,
    resolve: (e) => {
      const [a, b, c] = [e.px[0]!, e.px[1]!, e.px[2]!];
      // second line: parallel to ab, through c (offset measured vertically at c)
      const t = b.x === a.x ? 0 : (c.x - a.x) / (b.x - a.x);
      const off = c.y - (a.y + (b.y - a.y) * t);
      const a2 = { x: a.x, y: a.y + off };
      const b2 = { x: b.x, y: b.y + off };
      return {
        shapes: [
          poly([a, b, b2, a2], { closed: true, fill: 0.1, noStroke: true }),
          lineExt(e, a, b),
          lineExt(e, a2, b2),
          lineExt(e, mid(a, a2), mid(b, b2), {}, { dash: DASH, alpha: 0.7 }),
        ],
      };
    },
  },
  {
    type: 'regression',
    label: 'Regression trend',
    group: 'channels',
    anchors: 2,
    resolve: (e) => {
      const r = regression(e, e.pts[0]!.time, e.pts[1]!.time);
      if (!r) return { shapes: [line(e.px[0]!, e.px[1]!)] };
      const P = (t: number, p: number): Pt => ({ x: e.x(t), y: e.y(p) });
      const k = 2;
      const mk = (m: number) =>
        [P(r.a.t, r.a.p + m * r.sigma), P(r.b.t, r.b.p + m * r.sigma)] as const;
      const [u0, u1] = mk(k);
      const [l0, l1] = mk(-k);
      const [m0, m1] = mk(0);
      return {
        shapes: [
          poly([u0, u1, l1, l0], { closed: true, fill: 0.08, noStroke: true }),
          line(u0, u1, { dash: DASH }),
          line(l0, l1, { dash: DASH }),
          line(m0, m1),
        ],
      };
    },
  },
  {
    type: 'flat-channel',
    label: 'Flat top / bottom',
    group: 'channels',
    anchors: 3,
    resolve: (e) => {
      const [a, b, c] = [e.px[0]!, e.px[1]!, e.px[2]!];
      const a2 = { x: a.x, y: c.y };
      const b2 = { x: b.x, y: c.y };
      return {
        shapes: [
          poly([a, b, b2, a2], { closed: true, fill: 0.1, noStroke: true }),
          line(a, b),
          line(a2, b2),
        ],
      };
    },
  },
  {
    type: 'disjoint-channel',
    label: 'Disjoint channel',
    group: 'channels',
    anchors: 4,
    resolve: (e) => {
      const [a, b, c, d] = [e.px[0]!, e.px[1]!, e.px[2]!, e.px[3]!];
      return {
        shapes: [
          poly([a, b, d, c], { closed: true, fill: 0.1, noStroke: true }),
          line(a, b),
          line(c, d),
          line(a, c, { dash: DOT, alpha: 0.6 }),
          line(b, d, { dash: DOT, alpha: 0.6 }),
        ],
      };
    },
  },
  {
    type: 'arrow',
    label: 'Arrow',
    group: 'arrows',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      return {
        shapes: [
          line(a, { x: b.x - Math.cos(ang) * 6, y: b.y - Math.sin(ang) * 6 }),
          arrowHead(b, ang, 11),
        ],
      };
    },
  },
];
