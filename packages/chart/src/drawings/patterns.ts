import type { Pt } from '../math/geometry';
import {
  DASH,
  extendedSegment,
  label,
  line,
  mid,
  poly,
  type Shape,
  type ToolDef,
  type ToolEnv,
} from './core';

const ratio = (a: number, b: number) => (b === 0 ? '—' : (Math.abs(a) / Math.abs(b)).toFixed(3));

/** Pivot label above a swing high, below a swing low. */
function pivotLabels(e: ToolEnv, names: string[], bg?: string): Shape[] {
  return e.px.map((p, i) => {
    const prev = e.px[i - 1];
    const next = e.px[i + 1];
    const neighbours = [prev, next].filter((q): q is Pt => !!q);
    const isLow = neighbours.length > 0 && neighbours.every((q) => q.y < p.y);
    return label(p.x, p.y + (isLow ? 8 : -8), names[i] ?? '', {
      align: 'center',
      base: isLow ? 'top' : 'bottom',
      ...(bg ? { bg, fg: '#fff' } : {}),
    });
  });
}

const price = (e: ToolEnv, i: number) => e.pts[i]!.price;

function harmonic(e: ToolEnv, names: string[], cypher = false) {
  const [X, A, B, C, D] = e.px as [Pt, Pt, Pt, Pt, Pt];
  const pXA = price(e, 1) - price(e, 0);
  const shapes: Shape[] = [
    poly([X, A, B], { closed: true, fill: 0.1, noStroke: true, noHit: true }),
    poly([B, C, D], { closed: true, fill: 0.1, noStroke: true, noHit: true }),
    poly([X, A, B, C, D]),
    line(X, B, { dash: DASH, alpha: 0.7 }),
    line(B, D, { dash: DASH, alpha: 0.7 }),
    // Cypher: C extends beyond A and D retraces the X–C leg; XABCD: D retraces X–A
    cypher ? line(X, C, { dash: DASH, alpha: 0.7 }) : line(A, C, { dash: DASH, alpha: 0.7 }),
    ...(cypher ? [] : [line(X, D, { dash: DASH, alpha: 0.7 })]),
    ...pivotLabels(e, names),
  ];
  const tag = (a: Pt, b: Pt, t: string) => {
    const m = mid(a, b);
    shapes.push(
      label(m.x, m.y, t, {
        align: 'center',
        base: 'middle',
        bg: e.d.color,
        fg: '#fff',
        size: e.ctx.fontSize - 1,
      }),
    );
  };
  tag(X, B, ratio(price(e, 2) - price(e, 1), pXA));
  tag(A, C, ratio(price(e, 3) - price(e, 2), price(e, 2) - price(e, 1)));
  tag(B, D, ratio(price(e, 4) - price(e, 3), price(e, 3) - price(e, 2)));
  if (cypher) tag(X, C, ratio(price(e, 3) - price(e, 0), pXA));
  else tag(X, D, ratio(price(e, 4) - price(e, 1), pXA));
  return { shapes };
}

function polylineWithPivots(e: ToolEnv, names: string[], extra: Shape[] = []) {
  return { shapes: [poly(e.px, { noHit: false }), ...extra, ...pivotLabels(e, names, e.d.color)] };
}

export const PATTERN_TOOLS: ToolDef[] = [
  {
    type: 'xabcd',
    label: 'XABCD pattern',
    group: 'patterns',
    anchors: 5,
    resolve: (e) => harmonic(e, ['X', 'A', 'B', 'C', 'D']),
  },
  {
    type: 'cypher',
    label: 'Cypher pattern',
    group: 'patterns',
    anchors: 5,
    resolve: (e) => harmonic(e, ['X', 'A', 'B', 'C', 'D'], true),
  },
  {
    type: 'abcd',
    label: 'ABCD pattern',
    group: 'patterns',
    anchors: 4,
    resolve: (e) => {
      const [A, B, C, D] = e.px as [Pt, Pt, Pt, Pt];
      const shapes: Shape[] = [
        poly([A, B, C, D]),
        line(A, C, { dash: DASH, alpha: 0.7 }),
        line(B, D, { dash: DASH, alpha: 0.7 }),
        ...pivotLabels(e, ['A', 'B', 'C', 'D']),
      ];
      const tag = (a: Pt, b: Pt, t: string) => {
        const m = mid(a, b);
        shapes.push(
          label(m.x, m.y, t, {
            align: 'center',
            base: 'middle',
            bg: e.d.color,
            fg: '#fff',
            size: e.ctx.fontSize - 1,
          }),
        );
      };
      tag(A, C, ratio(price(e, 2) - price(e, 1), price(e, 1) - price(e, 0)));
      tag(B, D, ratio(price(e, 3) - price(e, 2), price(e, 2) - price(e, 1)));
      return { shapes };
    },
  },
  {
    type: 'triangle-pattern',
    label: 'Triangle pattern',
    group: 'patterns',
    anchors: 4,
    resolve: (e) => {
      const [A, B, C, D] = e.px as [Pt, Pt, Pt, Pt];
      const l1 = extendedSegment(A, C, e.bounds, false, true);
      const l2 = extendedSegment(B, D, e.bounds, false, true);
      return {
        shapes: [
          poly([A, B, D, C], { closed: true, fill: 0.08, noStroke: true, noHit: true }),
          poly([A, B, C, D]),
          line(l1[0], l1[1], { dash: DASH }),
          line(l2[0], l2[1], { dash: DASH }),
          ...pivotLabels(e, ['A', 'B', 'C', 'D']),
        ],
      };
    },
  },
  {
    type: 'head-shoulders',
    label: 'Head and shoulders',
    group: 'patterns',
    anchors: 7,
    resolve: (e) => {
      const p = e.px as Pt[];
      const neck = extendedSegment(p[2]!, p[4]!, e.bounds, false, true);
      const names = ['', 'Left shoulder', 'Left neck', 'Head', 'Right neck', 'Right shoulder', ''];
      return polylineWithPivots(e, names, [
        poly([p[2]!, p[3]!, p[4]!], { closed: true, fill: 0.1, noStroke: true, noHit: true }),
        line(neck[0], neck[1], { dash: DASH }),
      ]);
    },
  },
  {
    type: 'three-drives',
    label: 'Three drives pattern',
    group: 'patterns',
    anchors: 7,
    resolve: (e) => {
      const p = e.px as Pt[];
      const shapes: Shape[] = [];
      const tag = (a: Pt, b: Pt, t: string) => {
        const m = mid(a, b);
        shapes.push(
          label(m.x, m.y, t, {
            align: 'center',
            base: 'middle',
            bg: e.d.color,
            fg: '#fff',
            size: e.ctx.fontSize - 1,
          }),
        );
      };
      for (const i of [2, 4, 6]) {
        tag(
          p[i - 1]!,
          p[i]!,
          ratio(price(e, i) - price(e, i - 1), price(e, i - 1) - price(e, i - 2)),
        );
      }
      return polylineWithPivots(e, ['0', '1', 'A', '2', 'B', '3', 'C'].slice(0, 7), shapes);
    },
  },
  // ---------------------------------------------------------------- elliott
  {
    type: 'elliott-impulse',
    label: 'Elliott impulse wave (12345)',
    group: 'elliott',
    anchors: 6,
    resolve: (e) => polylineWithPivots(e, ['0', '1', '2', '3', '4', '5']),
  },
  {
    type: 'elliott-correction',
    label: 'Elliott correction wave (ABC)',
    group: 'elliott',
    anchors: 4,
    resolve: (e) => polylineWithPivots(e, ['0', 'A', 'B', 'C']),
  },
  {
    type: 'elliott-triangle',
    label: 'Elliott triangle wave (ABCDE)',
    group: 'elliott',
    anchors: 6,
    resolve: (e) => polylineWithPivots(e, ['0', 'A', 'B', 'C', 'D', 'E']),
  },
  {
    type: 'elliott-double',
    label: 'Elliott double combo (WXY)',
    group: 'elliott',
    anchors: 4,
    resolve: (e) => polylineWithPivots(e, ['0', 'W', 'X', 'Y']),
  },
  {
    type: 'elliott-triple',
    label: 'Elliott triple combo (WXYXZ)',
    group: 'elliott',
    anchors: 6,
    resolve: (e) => polylineWithPivots(e, ['0', 'W', 'X', 'Y', 'X', 'Z']),
  },
];
