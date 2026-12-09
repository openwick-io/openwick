import type { Pt } from '../math/geometry';
import {
  DASH,
  DOT,
  extendedSegment,
  label,
  levelColor,
  line,
  poly,
  type Shape,
  type ToolDef,
  type ToolEnv,
} from './core';

const DIVS = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];

function grid(_e: ToolEnv, a: Pt, b: Pt, divs: number[], diagonals: boolean): Shape[] {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const w = x1 - x0;
  const h = y1 - y0;
  const out: Shape[] = [
    poly(
      [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ],
      { closed: true, fill: 0.05 },
    ),
  ];
  for (const d of divs) {
    if (d === 0 || d === 1) continue;
    const col = levelColor(d === 0.25 || d === 0.75 ? 0.5 : d);
    out.push(
      line(
        { x: x0, y: y0 + h * d },
        { x: x1, y: y0 + h * d },
        { color: col, width: 1, alpha: 0.8 },
      ),
    );
    out.push(
      line(
        { x: x0 + w * d, y: y0 },
        { x: x0 + w * d, y: y1 },
        { color: col, width: 1, alpha: 0.8 },
      ),
    );
  }
  if (diagonals) {
    out.push(line({ x: x0, y: y0 }, { x: x1, y: y1 }, { width: 1, dash: DASH }));
    out.push(line({ x: x0, y: y1 }, { x: x1, y: y0 }, { width: 1, dash: DASH }));
    out.push(
      line({ x: x0, y: y0 + h / 2 }, { x: x0 + w / 2, y: y0 }, { width: 1, dash: DOT, alpha: 0.6 }),
    );
    out.push(
      line({ x: x0 + w / 2, y: y0 }, { x: x1, y: y0 + h / 2 }, { width: 1, dash: DOT, alpha: 0.6 }),
    );
    out.push(
      line({ x: x1, y: y0 + h / 2 }, { x: x0 + w / 2, y: y1 }, { width: 1, dash: DOT, alpha: 0.6 }),
    );
    out.push(
      line({ x: x0 + w / 2, y: y1 }, { x: x0, y: y0 + h / 2 }, { width: 1, dash: DOT, alpha: 0.6 }),
    );
  }
  return out;
}

export const GANN_TOOLS: ToolDef[] = [
  {
    type: 'gann-box',
    label: 'Gann box',
    group: 'gann',
    anchors: 2,
    resolve: (e) => ({ shapes: grid(e, e.px[0]!, e.px[1]!, DIVS, true) }),
  },
  {
    type: 'gann-square',
    label: 'Gann square',
    group: 'gann',
    anchors: 2,
    resolve: (e) => ({
      shapes: grid(
        e,
        e.px[0]!,
        e.px[1]!,
        [0, 1 / 8, 2 / 8, 3 / 8, 4 / 8, 5 / 8, 6 / 8, 7 / 8, 1],
        true,
      ),
    }),
  },
  {
    type: 'gann-square-fixed',
    label: 'Gann square (fixed 1:1)',
    group: 'gann',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const side = Math.abs(b.x - a.x);
      const sy = b.y >= a.y ? 1 : -1;
      const corner = { x: b.x, y: a.y + sy * side };
      return {
        handles: [a, corner],
        shapes: grid(e, a, corner, [0, 1 / 8, 2 / 8, 3 / 8, 4 / 8, 5 / 8, 6 / 8, 7 / 8, 1], true),
      };
    },
  },
  {
    type: 'gann-fan',
    label: 'Gann fan',
    group: 'gann',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (dx === 0) return { shapes: [line(a, b)] };
      const ratios: [string, number][] = [
        ['1x8', 1 / 8],
        ['1x4', 1 / 4],
        ['1x3', 1 / 3],
        ['1x2', 1 / 2],
        ['1x1', 1],
        ['2x1', 2],
        ['3x1', 3],
        ['4x1', 4],
        ['8x1', 8],
      ];
      const shapes: Shape[] = [];
      for (const [name, r] of ratios) {
        const to = { x: a.x + dx, y: a.y + dy * r };
        const [, far] = extendedSegment(a, to, e.bounds, false, true);
        const col = levelColor(name === '1x1' ? 0.618 : r < 1 ? 0.382 : 0.5);
        shapes.push(line(a, far, { color: col, width: name === '1x1' ? 1.6 : 1 }));
        shapes.push(
          label(far.x, far.y, name, { align: dx >= 0 ? 'right' : 'left', base: 'middle', fg: col }),
        );
      }
      return { shapes };
    },
  },
];
