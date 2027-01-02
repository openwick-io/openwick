import { describe, expect, it } from 'vitest';
import { LinearScale } from '../math/scale';
import type { Candle, Drawing } from '../types';
import { DRAWING_TYPES, styleOf } from '../types';
import { STICKERS } from './shapes';
import { TOOLS, anchorCount, hitTestDrawing, resolveDrawing, toolDef, toolGroups } from './index';
import type { ResolveCtx } from './core';

const candles: Candle[] = Array.from({ length: 200 }, (_, i) => {
  const base = 100 + Math.sin(i / 9) * 10;
  return {
    time: i * 60_000,
    open: base,
    high: base + 2,
    low: base - 2,
    close: base + 1,
    volume: 10 + (i % 7),
  };
});

const ctx: ResolveCtx = {
  plot: { x: 0, y: 0, w: 800, h: 400 },
  xScale: new LinearScale(0, 200 * 60_000, 0, 800),
  yScale: new LinearScale(130, 70, 0, 400) as unknown as ResolveCtx['yScale'],
  interval: 60_000,
  precision: 2,
  measureText: (s) => s.length * 6,
  fontSize: 12,
  candles,
  up: '#0f0',
  down: '#f00',
};

const anchors = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    time: (30 + i * 17) * 60_000,
    price: 100 + (i % 2 ? 8 : -6) + i,
  }));

function make(type: (typeof DRAWING_TYPES)[number]): Drawing {
  const def = toolDef(type);
  const n = typeof def.anchors === 'number' ? def.anchors : 6;
  return { id: type, type, points: anchors(n), color: '#5d9cff', text: 'hi' };
}

describe('drawing registry', () => {
  it('has a tool for every drawing type and no extras', () => {
    expect(TOOLS.map((t) => t.type).sort()).toEqual([...DRAWING_TYPES].sort());
  });

  it('groups every tool exactly once', () => {
    const all = toolGroups().flatMap((g) => g.tools.map((t) => t.type));
    expect(all.sort()).toEqual([...DRAWING_TYPES].sort());
  });

  it.each(DRAWING_TYPES)('%s resolves to finite geometry', (type) => {
    const g = resolveDrawing(make(type), ctx, false, false);
    expect(g.shapes.length).toBeGreaterThan(0);
    const nums: number[] = [];
    for (const s of g.shapes) {
      if (s.k === 'line') nums.push(s.a.x, s.a.y, s.b.x, s.b.y);
      else if (s.k === 'poly') s.pts.forEach((p) => nums.push(p.x, p.y));
      else nums.push(s.x, s.y);
    }
    for (const v of nums) expect(Number.isFinite(v)).toBe(true);
  });

  it.each(DRAWING_TYPES)('%s survives a half-placed drawing', (type) => {
    const def = toolDef(type);
    if (typeof def.anchors !== 'number') return;
    const d = { ...make(type), points: anchors(1) };
    expect(() => resolveDrawing(d, ctx, false, false)).not.toThrow();
  });

  it('hit-tests a line tool on its body and handles', () => {
    const d = make('trend');
    const g = resolveDrawing(d, ctx, true, false);
    const [a, b] = g.pts as [{ x: number; y: number }, { x: number; y: number }];
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    expect(hitTestDrawing(g, m, true)).toEqual({ kind: 'body' });
    expect(hitTestDrawing(g, a, true)).toEqual({ kind: 'handle', index: 0 });
    expect(hitTestDrawing(g, { x: m.x, y: m.y + 60 }, true)).toBeNull();
  });

  it('hit-tests inside a filled shape', () => {
    const g = resolveDrawing(make('rect'), ctx, false, false);
    const [a, b] = g.pts as [{ x: number; y: number }, { x: number; y: number }];
    expect(hitTestDrawing(g, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, false)).toEqual({
      kind: 'body',
    });
  });

  it('long/short derive a stop mirrored around the entry', () => {
    const def = toolDef('long');
    const [entry, target, stop] = def.complete!([
      { time: 0, price: 100 },
      { time: 10, price: 110 },
    ]);
    expect(entry!.price).toBe(100);
    expect(target!.price).toBe(110);
    expect(stop!.price).toBe(90);
  });

  it('honours fib level selection', () => {
    const d: Drawing = { ...make('fib'), levels: [0, 0.5, 1] };
    const g = resolveDrawing(d, ctx, false, false);
    const labels = g.shapes.filter((s) => s.k === 'label').map((s) => (s as { text: string }).text);
    expect(labels).toHaveLength(3);
    expect(labels[1]).toContain('0.5');
  });

  it('reports variable-anchor tools as 0', () => {
    expect(anchorCount('brush')).toBe(0);
    expect(anchorCount('xabcd')).toBe(5);
  });
});

describe('drawing polish', () => {
  const texts = (g: ReturnType<typeof resolveDrawing>) =>
    g.shapes.filter((s) => s.k === 'label').length;

  it('per-level colours override the default palette', () => {
    const d: Drawing = { ...make('fib'), levels: [0, 0.5, 1], levelColors: { '0.5': '#123456' } };
    const g = resolveDrawing(d, ctx, false, false);
    const colours = g.shapes.map((s) => s.color);
    expect(colours).toContain('#123456');
  });

  it('fillAlpha sets the fill of filled shapes', () => {
    const g = resolveDrawing({ ...make('rect'), fillAlpha: 0.6 }, ctx, false, false);
    expect(g.shapes.some((s) => s.k === 'poly' && s.fill === 0.6)).toBe(true);
  });

  it('showLabels=false hides level labels and axis tags but keeps text content', () => {
    const fib = resolveDrawing({ ...make('fib'), showLabels: false }, ctx, false, false);
    expect(texts(fib)).toBe(0);
    const h = resolveDrawing({ ...make('hline'), showLabels: false }, ctx, false, false);
    expect(h.axis).toHaveLength(0);
    const t = resolveDrawing({ ...make('text'), showLabels: false }, ctx, false, false);
    expect(texts(t)).toBe(1);
  });

  it('fontSize applies to labels', () => {
    const g = resolveDrawing({ ...make('text'), fontSize: 30 }, ctx, false, false);
    const l = g.shapes.find((s) => s.k === 'label');
    expect(l && l.k === 'label' && l.size).toBe(30);
  });

  it('bars pattern projects the copied candles from the third anchor', () => {
    const d: Drawing = {
      ...make('bars-pattern'),
      points: [
        { time: 20 * 60_000, price: 100 },
        { time: 30 * 60_000, price: 100 },
        { time: 100 * 60_000, price: 110 },
      ],
    };
    const g = resolveDrawing(d, ctx, false, false);
    // 11 candles, three lines each, plus the range band, connector and hit target
    expect(g.shapes.length).toBeGreaterThan(11 * 3);
    const xs = g.shapes.flatMap((s) => (s.k === 'line' ? [s.a.x] : []));
    expect(Math.max(...xs)).toBeGreaterThan(ctx.xScale.toPx(100 * 60_000));
    const ghost = resolveDrawing({ ...d, type: 'ghost-feed' }, ctx, false, false);
    expect(ghost.shapes.some((s) => s.k === 'poly' && s.alpha === 0.45)).toBe(true);
  });

  it('sticker draws its emoji', () => {
    const g = resolveDrawing({ ...make('sticker'), text: STICKERS[3] }, ctx, false, false);
    const l = g.shapes.find((s) => s.k === 'label');
    expect(l && l.k === 'label' && l.text).toBe(STICKERS[3]);
  });

  it('styleOf copies only style fields', () => {
    const st = styleOf({ ...make('fib'), width: 3, levels: [0, 1], fillAlpha: 0.2 });
    expect(st).toEqual({ color: '#5d9cff', width: 3, levels: [0, 1], fillAlpha: 0.2 });
  });
});

describe('label placement', () => {
  it('clamps label boxes into the plot and gives fib labels a halo', () => {
    // circles large enough that the outer labels would leave the plot at the top
    const d: Drawing = {
      ...make('fib-circles'),
      points: [
        { time: 60 * 60_000, price: 75 },
        { time: 100 * 60_000, price: 125 },
      ],
    };
    const g = resolveDrawing(d, ctx, false, false);
    const boxes = g.shapes.flatMap((s) => (s.k === 'label' && s.box ? [s] : []));
    expect(boxes.length).toBeGreaterThan(0);
    for (const s of boxes) {
      const b = s.box!;
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.h).toBeLessThanOrEqual(400);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(800);
      expect(s.halo).toBe(true);
    }
    const t = resolveDrawing(make('text'), ctx, false, false);
    expect(t.shapes.some((s) => s.k === 'label' && s.halo)).toBe(false);
  });
});

describe('tool icons', () => {
  it('every tool has a distinct, non-empty icon', async () => {
    const { toolIconSvg } = await import('./toolIcons');
    const seen = new Map<string, string>();
    for (const t of DRAWING_TYPES) {
      const svg = toolIconSvg(t);
      expect(svg.length, t).toBeGreaterThan(10);
      expect(svg).not.toMatch(/NaN|Infinity/);
      const dup = seen.get(svg);
      expect(dup, `${t} duplicates ${dup}`).toBeUndefined();
      seen.set(svg, t);
    }
  });
});
