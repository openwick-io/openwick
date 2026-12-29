import { describe, expect, it } from 'vitest';
import { hitTrade, placeTrades, type TradeLine } from './trade-lines';

const pane = { x: 0, y: 0, w: 1000, h: 500 };
const line = (id: string, price: number, extra: Partial<TradeLine> = {}): TradeLine => ({
  id,
  price,
  color: '#0f0',
  draggable: true,
  chips: [{ text: 'Buy 1' }, { text: '×', action: 'cancel' }],
  ...extra,
});
const place = (lines: TradeLine[], active: string | null = null, p = pane) =>
  placeTrades(
    lines,
    active,
    p,
    (v) => v,
    (t) => t.length * 6,
  );

describe('labels on trade lines', () => {
  it('never cover each other', () => {
    const placed = place([line('a', 100), line('b', 105), line('c', 112), line('d', 300)]);
    const boxes = placed.map((p) => p.label!);
    for (const a of boxes)
      for (const b of boxes)
        if (a !== b)
          expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(
            true,
          );
    expect(boxes[3]!.x).toBe(boxes[0]!.x);
  });

  it('leave out what does not fit, but never the line under the pointer', () => {
    const many = Array.from({ length: 60 }, (_, i) => line(`o${i}`, 100 + i / 4));
    const placed = place(many);
    expect(placed).toHaveLength(60);
    const hidden = placed.find((p) => !p.label)!;
    expect(hidden).toBeTruthy();
    const again = place(many, hidden.line.id);
    expect(again.at(-1)).toMatchObject({ active: true, line: { id: hidden.line.id } });
    expect(again.at(-1)!.label).not.toBeNull();
  });

  it('stay where they are when the pointer comes, so that a button can be clicked', () => {
    const lines = [line('position', 100), line('order', 110)];
    const box = place(lines)[1]!.label!;
    expect(box.x + box.w).toBeLessThan(pane.w - 8);
    const active = place(lines, 'order');
    expect(active.at(-1)!.label).toEqual(box);
    const hit = hitTrade(active, box.x + box.w - 5, 110, false);
    expect(hit).toMatchObject({ chip: { action: 'cancel' }, trade: { line: { id: 'order' } } });
  });

  it('drop the details on a small chart, and lines outside the pane', () => {
    const l = line('a', 100, { chips: [{ text: 'Long 1' }, { text: '+20 USDT', wide: true }] });
    expect(place([l], null, { ...pane, w: 300 })[0]!.label!.chips).toHaveLength(1);
    expect(place([line('a', 700)])).toEqual([]);
  });
});

describe('a grid', () => {
  it('never pushes its labels across the chart, and makes room for the others', () => {
    const rungs = Array.from({ length: 20 }, (_, i) => line(`g${i}`, 100 + i * 5, { quiet: true }));
    const placed = place([...rungs, line('position', 150)]);
    const right = placed.flatMap((p) => (p.label ? [p.label.x + p.label.w] : []));
    expect(new Set(right).size).toBe(1);
    expect(placed.find((p) => p.line.id === 'position')!.label).not.toBeNull();
  });
});

describe('what is under the pointer', () => {
  const placed = place([line('a', 100), line('b', 200)]);
  const b = placed[1]!.label!;
  it('finds buttons, labels and lines', () => {
    expect(hitTrade(placed, b.x + b.w - 5, 200, false)?.chip?.action).toBe('cancel');
    expect(hitTrade(placed, b.x + 5, 200, false)?.chip?.text).toBe('Buy 1');
    expect(hitTrade(placed, 50, 203, false)).toMatchObject({
      chip: null,
      trade: { line: { id: 'b' } },
    });
    expect(hitTrade(placed, 50, 150, false)).toBeNull();
  });
  it('a finger takes labels generously and lines never', () => {
    expect(hitTrade(placed, 50, 200, true)).toBeNull();
    expect(hitTrade(placed, b.x - 6, 216, true)?.trade.line.id).toBe('b');
  });
});
