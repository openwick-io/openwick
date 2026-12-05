import type { Pt } from '../math/geometry';
import { DASH, extendedSegment, line, mid, poly, type ToolDef, type ToolEnv } from './core';

/** Median line origin per pitchfork variant. */
type Origin = (p0: Pt, p1: Pt) => Pt;

function pitchfork(e: ToolEnv, origin: Origin, bounded: boolean) {
  const [p0, p1, p2] = [e.px[0]!, e.px[1]!, e.px[2]!];
  const o = origin(p0, p1);
  const m = mid(p1, p2);
  const dir = { x: m.x - o.x, y: m.y - o.y };
  const ray = (from: Pt) => {
    const to = { x: from.x + dir.x, y: from.y + dir.y };
    if (bounded) return [from, to] as [Pt, Pt];
    return extendedSegment(from, to, e.bounds, false, true);
  };
  const [mo, mf] = ray(o);
  const [u0, uf] = ray(p1);
  const [l0, lf] = ray(p2);
  return {
    shapes: [
      poly([u0, uf, lf, l0], { closed: true, fill: 0.06, noStroke: true, noHit: true }),
      line(mo, mf),
      line(u0, uf),
      line(l0, lf),
      line(p1, p2, { dash: DASH, alpha: 0.7 }),
      line(p0, p1, { dash: DASH, alpha: 0.5 }),
    ],
  };
}

export const PITCHFORK_TOOLS: ToolDef[] = [
  {
    type: 'pitchfork',
    label: "Andrews' pitchfork",
    group: 'pitchfork',
    anchors: 3,
    resolve: (e) => pitchfork(e, (p0) => p0, false),
  },
  {
    type: 'schiff',
    label: 'Schiff pitchfork',
    group: 'pitchfork',
    anchors: 3,
    resolve: (e) => pitchfork(e, (p0, p1) => ({ x: p0.x, y: (p0.y + p1.y) / 2 }), false),
  },
  {
    type: 'mod-schiff',
    label: 'Modified Schiff pitchfork',
    group: 'pitchfork',
    anchors: 3,
    resolve: (e) => pitchfork(e, (p0, p1) => mid(p0, p1), false),
  },
  {
    type: 'inside-pitchfork',
    label: 'Inside pitchfork',
    group: 'pitchfork',
    anchors: 3,
    resolve: (e) => pitchfork(e, (p0) => p0, true),
  },
];
