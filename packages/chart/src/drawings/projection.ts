import { formatValue } from '../math/format';
import { formatDuration, measure } from '../math/geometry';
import type { Anchor } from '../types';
import { lowerBound } from '../math/range';
import {
  DASH,
  arrowHead,
  label,
  line,
  mid,
  poly,
  type Shape,
  type ToolDef,
  type ToolEnv,
} from './core';

/** Copy the candles between anchors 0 and 1 and project them from anchor 2 (its price = the first copied close). */
function projectBars(e: ToolEnv, ghost: boolean): Shape[] {
  const [p0, p1, p2] = [e.pts[0]!, e.pts[1]!, e.pts[2]!];
  const t0 = Math.min(p0.time, p1.time);
  const t1 = Math.max(p0.time, p1.time);
  const cs = e.ctx.candles;
  const i0 = lowerBound(cs, t0);
  const i1 = Math.min(lowerBound(cs, t1 + 1), i0 + 500);
  const shapes: Shape[] = [];
  const [a, b, c] = [e.px[0]!, e.px[1]!, e.px[2]!];
  shapes.push(
    poly(
      [
        { x: a.x, y: e.bounds.y0 },
        { x: b.x, y: e.bounds.y0 },
        { x: b.x, y: e.bounds.y1 },
        { x: a.x, y: e.bounds.y1 },
      ],
      { closed: true, fill: 0.05, noStroke: true, noHit: true },
    ),
    line(a, c, { dash: DASH, alpha: 0.5, width: 1 }),
  );
  const first = cs[i0];
  if (!first || i1 <= i0) return shapes;
  const dt = p2.time - first.time;
  const dp = p2.price - first.close;
  const bw = Math.max(1, Math.abs(e.x(e.ctx.interval) - e.x(0)) * 0.7);
  for (let i = i0; i < i1; i++) {
    const k = cs[i]!;
    const x = e.x(k.time + dt + e.ctx.interval / 2);
    const [yo, yh, yl, yc] = [k.open, k.high, k.low, k.close].map((v) => e.y(v + dp)) as [
      number,
      number,
      number,
      number,
    ];
    const col = k.close >= k.open ? e.ctx.up : e.ctx.down;
    if (ghost) {
      const o = { color: col, alpha: 0.45, width: 1, noHit: true };
      shapes.push(line({ x, y: yh }, { x, y: yl }, o));
      shapes.push(
        poly(
          [
            { x: x - bw / 2, y: yo },
            { x: x + bw / 2, y: yo },
            { x: x + bw / 2, y: yc },
            { x: x - bw / 2, y: yc },
          ],
          { closed: true, fill: 0.9, ...o },
        ),
      );
    } else {
      const o = { alpha: 1, width: 1.2, noHit: true };
      shapes.push(line({ x, y: yh }, { x, y: yl }, o));
      shapes.push(line({ x: x - bw / 2, y: yo }, { x, y: yo }, o));
      shapes.push(line({ x, y: yc }, { x: x + bw / 2, y: yc }, o));
    }
  }
  // a hit target covering the projected span
  const xs = cs.slice(i0, i1).map((k) => e.x(k.time + dt));
  if (xs.length)
    shapes.push(
      line({ x: Math.min(...xs), y: c.y }, { x: Math.max(...xs), y: c.y }, { alpha: 0, width: 1 }),
    );
  return shapes;
}

const pct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;

function position(e: ToolEnv, title: 'Long' | 'Short') {
  const [entry, target, stop] = [e.pts[0]!, e.pts[1]!, e.pts[2] ?? e.pts[0]!];
  const x0 = e.x(entry.time);
  const x1 = e.x(target.time);
  const yE = e.y(entry.price);
  const yT = e.y(target.price);
  const yS = e.y(stop.price);
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const rect = (ya: number, yb: number) => [
    { x: left, y: ya },
    { x: right, y: ya },
    { x: right, y: yb },
    { x: left, y: yb },
  ];
  const up = e.ctx.up;
  const down = e.ctx.down;
  const reward = Math.abs(target.price - entry.price);
  const risk = Math.abs(entry.price - stop.price);
  const f = (v: number) => formatValue(v, e.ctx.precision);
  const dT = ((target.price - entry.price) / entry.price) * 100;
  const dS = ((stop.price - entry.price) / entry.price) * 100;
  const shapes: Shape[] = [
    poly(rect(yE, yT), { closed: true, fill: 0.2, color: up, noStroke: true }),
    poly(rect(yE, yS), { closed: true, fill: 0.2, color: down, noStroke: true }),
    line({ x: left, y: yT }, { x: right, y: yT }, { color: up, width: 1 }),
    line({ x: left, y: yS }, { x: right, y: yS }, { color: down, width: 1 }),
    line({ x: left, y: yE }, { x: right, y: yE }, { width: 1.2 }),
    label((left + right) / 2, yT + (yT <= yE ? -4 : 4), `Target: ${f(target.price)} (${pct(dT)})`, {
      align: 'center',
      base: yT <= yE ? 'bottom' : 'top',
      bg: up,
      fg: '#fff',
    }),
    label((left + right) / 2, yS + (yS <= yE ? -4 : 4), `Stop: ${f(stop.price)} (${pct(dS)})`, {
      align: 'center',
      base: yS <= yE ? 'bottom' : 'top',
      bg: down,
      fg: '#fff',
    }),
    label((left + right) / 2, yE, `${title}  R/R ${risk > 0 ? (reward / risk).toFixed(2) : '∞'}`, {
      align: 'center',
      base: 'middle',
      bg: e.d.color,
      fg: '#fff',
    }),
  ];
  return {
    shapes,
    handles: [
      { x: x0, y: yE },
      { x: x1, y: yT },
      { x: x1, y: yS },
    ],
  };
}

const completeStop = (placed: Anchor[]): Anchor[] => {
  const [entry, target] = placed as [Anchor, Anchor];
  return [entry, target, { time: target.time, price: entry.price - (target.price - entry.price) }];
};

function rangeBox(e: ToolEnv, kind: 'date' | 'price' | 'both', outline = true) {
  const [a, b] = [e.px[0]!, e.px[1]!];
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const m = measure(e.pts[0]!, e.pts[1]!, e.ctx.interval);
  const f = (v: number) => formatValue(v, e.ctx.precision);
  const col = m.priceDiff >= 0 ? e.ctx.up : e.ctx.down;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const shapes: Shape[] = [];
  if (kind === 'both') {
    shapes.push(
      poly(
        [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ],
        { closed: true, fill: 0.14, color: col, noStroke: !outline },
      ),
    );
  } else if (kind === 'date') {
    shapes.push(
      poly(
        [
          { x: x0, y: e.bounds.y0 },
          { x: x1, y: e.bounds.y0 },
          { x: x1, y: e.bounds.y1 },
          { x: x0, y: e.bounds.y1 },
        ],
        { closed: true, fill: 0.08, color: col, noStroke: true },
      ),
    );
    shapes.push(
      line({ x: x0, y: e.bounds.y0 }, { x: x0, y: e.bounds.y1 }, { color: col, width: 1 }),
    );
    shapes.push(
      line({ x: x1, y: e.bounds.y0 }, { x: x1, y: e.bounds.y1 }, { color: col, width: 1 }),
    );
  } else {
    shapes.push(
      poly(
        [
          { x: e.bounds.x0, y: y0 },
          { x: e.bounds.x1, y: y0 },
          { x: e.bounds.x1, y: y1 },
          { x: e.bounds.x0, y: y1 },
        ],
        { closed: true, fill: 0.08, color: col, noStroke: true },
      ),
    );
    shapes.push(
      line({ x: e.bounds.x0, y: y0 }, { x: e.bounds.x1, y: y0 }, { color: col, width: 1 }),
    );
    shapes.push(
      line({ x: e.bounds.x0, y: y1 }, { x: e.bounds.x1, y: y1 }, { color: col, width: 1 }),
    );
  }
  const lines: string[] = [];
  if (kind !== 'date')
    lines.push(`${m.priceDiff >= 0 ? '+' : ''}${f(m.priceDiff)} (${pct(m.pct)})`);
  if (kind !== 'price') lines.push(`${m.bars} bars, ${formatDuration(m.timeMs)}`);
  const ay = kind === 'date' ? (e.bounds.y0 + e.bounds.y1) / 2 : cy;
  const ax = kind === 'price' ? (e.bounds.x0 + e.bounds.x1) / 2 : cx;
  if (kind !== 'price') {
    const dir = b.x >= a.x ? 0 : Math.PI;
    shapes.push(line({ x: a.x, y: ay }, { x: b.x, y: ay }, { color: col, width: 1 }));
    shapes.push(arrowHead({ x: b.x, y: ay }, dir, 8, { color: col }));
  }
  if (kind !== 'date') {
    const dir = b.y >= a.y ? Math.PI / 2 : -Math.PI / 2;
    shapes.push(line({ x: ax, y: a.y }, { x: ax, y: b.y }, { color: col, width: 1 }));
    shapes.push(arrowHead({ x: ax, y: b.y }, dir, 8, { color: col }));
  }
  const below = b.y >= a.y;
  lines.forEach((t, i) =>
    shapes.push(
      label(ax, (below ? y1 + 6 : y0 - 6) + (below ? i * 17 : -(lines.length - 1 - i) * 17), t, {
        align: 'center',
        base: below ? 'top' : 'bottom',
        bg: col,
        fg: '#fff',
      }),
    ),
  );
  return { shapes };
}

export const PROJECTION_TOOLS: ToolDef[] = [
  {
    type: 'long',
    label: 'Long position',
    group: 'projection',
    anchors: 3,
    place: 2,
    complete: completeStop,
    resolve: (e) => position(e, 'Long'),
  },
  {
    type: 'short',
    label: 'Short position',
    group: 'projection',
    anchors: 3,
    place: 2,
    complete: completeStop,
    resolve: (e) => position(e, 'Short'),
  },
  {
    type: 'forecast',
    label: 'Forecast',
    group: 'projection',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const m = measure(e.pts[0]!, e.pts[1]!, e.ctx.interval);
      const col = m.priceDiff >= 0 ? e.ctx.up : e.ctx.down;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const c = mid(a, b);
      return {
        shapes: [
          line(
            a,
            { x: b.x - Math.cos(ang) * 6, y: b.y - Math.sin(ang) * 6 },
            { dash: DASH, color: col },
          ),
          arrowHead(b, ang, 11, { color: col }),
          label(a.x, a.y, formatValue(e.pts[0]!.price, e.ctx.precision), {
            align: 'center',
            base: 'middle',
            bg: e.d.color,
            fg: '#fff',
          }),
          label(
            c.x,
            c.y - 10,
            `${m.priceDiff >= 0 ? '+' : ''}${formatValue(m.priceDiff, e.ctx.precision)} (${pct(m.pct)}) · ${m.bars} bars`,
            {
              align: 'center',
              base: 'bottom',
              bg: col,
              fg: '#fff',
            },
          ),
        ],
      };
    },
  },
  {
    type: 'anchored-vwap',
    label: 'Anchored VWAP',
    group: 'projection',
    anchors: 1,
    resolve: (e) => {
      const t0 = e.pts[0]!.time;
      let pv = 0;
      let v = 0;
      const pts: { x: number; y: number }[] = [];
      for (const c of e.ctx.candles) {
        if (c.time < t0 - e.ctx.interval / 2) continue;
        const tp = (c.high + c.low + c.close) / 3;
        pv += tp * c.volume;
        v += c.volume;
        if (v > 0) pts.push({ x: e.x(c.time + e.ctx.interval / 2), y: e.y(pv / v) });
      }
      const last = pts[pts.length - 1];
      return {
        shapes: [
          ...(pts.length > 1 ? [poly(pts)] : []),
          ...(last
            ? [
                label(last.x + 6, last.y, 'VWAP', {
                  align: 'left',
                  base: 'middle',
                  bg: e.d.color,
                  fg: '#fff',
                }),
              ]
            : []),
        ],
      };
    },
  },
  {
    type: 'volume-profile',
    label: 'Fixed range volume profile',
    group: 'projection',
    anchors: 2,
    resolve: (e) => {
      const lo = Math.min(e.pts[0]!.time, e.pts[1]!.time);
      const hi = Math.max(e.pts[0]!.time, e.pts[1]!.time);
      const cs = e.ctx.candles.filter((c) => c.time >= lo && c.time <= hi);
      if (cs.length === 0) return { shapes: [] };
      let pMin = Infinity;
      let pMax = -Infinity;
      for (const c of cs) {
        pMin = Math.min(pMin, c.low);
        pMax = Math.max(pMax, c.high);
      }
      const rows = 24;
      const step = (pMax - pMin) / rows || 1;
      const vol = new Array<number>(rows).fill(0);
      for (const c of cs) {
        const tp = (c.high + c.low + c.close) / 3;
        const i = Math.min(rows - 1, Math.max(0, Math.floor((tp - pMin) / step)));
        vol[i] = (vol[i] ?? 0) + c.volume;
      }
      const vMax = Math.max(...vol, 1e-9);
      const poc = vol.indexOf(vMax);
      const x0 = Math.min(e.px[0]!.x, e.px[1]!.x);
      const x1 = Math.max(e.px[0]!.x, e.px[1]!.x);
      const maxW = Math.max(30, (x1 - x0) * 0.8);
      const shapes: Shape[] = [];
      vol.forEach((v, i) => {
        const ya = e.y(pMin + i * step);
        const yb = e.y(pMin + (i + 1) * step);
        const w = (v / vMax) * maxW;
        shapes.push(
          poly(
            [
              { x: x0, y: ya - 0.5 },
              { x: x0 + w, y: ya - 0.5 },
              { x: x0 + w, y: yb + 0.5 },
              { x: x0, y: yb + 0.5 },
            ],
            {
              closed: true,
              fill: i === poc ? 0.7 : 0.35,
              noStroke: true,
              color: i === poc ? '#ffa94d' : undefined,
            },
          ),
        );
      });
      const yPoc = e.y(pMin + (poc + 0.5) * step);
      shapes.push(
        line(
          { x: x0, y: yPoc },
          { x: e.bounds.x1, y: yPoc },
          { color: '#ffa94d', width: 1, dash: DASH },
        ),
      );
      shapes.push(
        line(
          { x: x0, y: e.bounds.y0 },
          { x: x0, y: e.bounds.y1 },
          { width: 1, alpha: 0.5, dash: DASH },
        ),
        line(
          { x: x1, y: e.bounds.y0 },
          { x: x1, y: e.bounds.y1 },
          { width: 1, alpha: 0.5, dash: DASH },
        ),
      );
      return { shapes };
    },
  },
  {
    type: 'date-range',
    label: 'Date range',
    group: 'projection',
    anchors: 2,
    resolve: (e) => rangeBox(e, 'date'),
  },
  {
    type: 'price-range',
    label: 'Price range',
    group: 'projection',
    anchors: 2,
    resolve: (e) => rangeBox(e, 'price'),
  },
  {
    type: 'date-price-range',
    label: 'Date and price range',
    group: 'projection',
    anchors: 2,
    resolve: (e) => rangeBox(e, 'both'),
  },
  {
    type: 'bars-pattern',
    label: 'Bars pattern',
    group: 'projection',
    anchors: 3,
    resolve: (e) => ({ shapes: projectBars(e, false) }),
  },
  {
    type: 'ghost-feed',
    label: 'Ghost feed',
    group: 'projection',
    anchors: 3,
    resolve: (e) => ({ shapes: projectBars(e, true) }),
  },
  {
    type: 'measure',
    label: 'Measure',
    group: 'projection',
    anchors: 2,
    resolve: (e) => rangeBox(e, 'both', false),
  },
];
