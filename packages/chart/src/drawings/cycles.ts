import type { Pt } from '../math/geometry';
import { DASH, arcPoints, line, poly, type Shape, type ToolDef } from './core';

export const CYCLE_TOOLS: ToolDef[] = [
  {
    type: 'cyclic-lines',
    label: 'Cyclic lines',
    group: 'cycles',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const step = b.x - a.x;
      if (Math.abs(step) < 3) return { shapes: [] };
      const shapes: Shape[] = [];
      const from = Math.ceil((e.bounds.x0 - a.x) / step);
      const to = Math.floor((e.bounds.x1 - a.x) / step);
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      for (let k = lo; k <= hi && k - lo < 300; k++) {
        const x = a.x + k * step;
        shapes.push(
          line(
            { x, y: e.bounds.y0 },
            { x, y: e.bounds.y1 },
            { width: 1, alpha: k === 0 ? 1 : 0.6 },
          ),
        );
      }
      return { shapes };
    },
  },
  {
    type: 'time-cycles',
    label: 'Time cycles',
    group: 'cycles',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const w = b.x - a.x;
      if (Math.abs(w) < 3) return { shapes: [] };
      const h = Math.max(12, Math.abs(b.y - a.y));
      const shapes: Shape[] = [];
      const lo = Math.min(
        Math.ceil((e.bounds.x0 - a.x) / w) - 1,
        Math.floor((e.bounds.x1 - a.x) / w),
      );
      const hi = Math.max(
        Math.ceil((e.bounds.x0 - a.x) / w) - 1,
        Math.floor((e.bounds.x1 - a.x) / w),
      );
      for (let k = lo; k <= hi && k - lo < 300; k++) {
        const x0 = a.x + k * w;
        shapes.push(
          poly(arcPoints({ x: x0 + w / 2, y: a.y }, Math.abs(w) / 2, h, Math.PI, Math.PI * 2, 24), {
            fill: 0.08,
            closed: true,
          }),
        );
      }
      shapes.push(
        line(
          { x: e.bounds.x0, y: a.y },
          { x: e.bounds.x1, y: a.y },
          { dash: DASH, alpha: 0.5, width: 1 },
        ),
      );
      return { shapes };
    },
  },
  {
    type: 'sine-line',
    label: 'Sine line',
    group: 'cycles',
    anchors: 2,
    resolve: (e) => {
      const [a, b] = [e.px[0]!, e.px[1]!];
      const half = b.x - a.x;
      if (Math.abs(half) < 3) return { shapes: [line(a, b)] };
      const amp = (b.y - a.y) / 2;
      const midY = (a.y + b.y) / 2;
      const pts: Pt[] = [];
      for (let x = e.bounds.x0; x <= e.bounds.x1; x += 3) {
        pts.push({ x, y: midY - amp * Math.cos((Math.PI * (x - a.x)) / half) });
      }
      return { shapes: [poly(pts), line(a, b, { dash: DASH, alpha: 0.5, width: 1 })] };
    },
  },
];
