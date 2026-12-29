/**
 * The arrangement of the charts: a tree of splits. A leaf shows one slot (an index into `Workspace.cells`); a split
 * puts two parts side by side (`row`) or on top of each other (`col`). Slots keep their number for good, so a chart
 * is never rebuilt because another one was added, moved or closed.
 */
export type LayoutTree =
  { slot: number } | { dir: 'row' | 'col'; ratio: number; a: LayoutTree; b: LayoutTree };
/** Charts that can be open at the same time. */
export const MAX_CELLS = 8;
export type Side = 'left' | 'right' | 'top' | 'bottom';

export const LAYOUT_IDS = ['1', '2v', '2h', '3', '4'] as const;
/** The ready-made arrangements. */
export type LayoutId = (typeof LAYOUT_IDS)[number];
export const isLayoutId = (v: unknown): v is LayoutId =>
  typeof v === 'string' && (LAYOUT_IDS as readonly string[]).includes(v);

const MIN_RATIO = 0.05;
const clampRatio = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, v))
    : 0.5;

const row = (a: LayoutTree, b: LayoutTree, ratio = 0.5): LayoutTree => ({
  dir: 'row',
  ratio,
  a,
  b,
});
const col = (a: LayoutTree, b: LayoutTree, ratio = 0.5): LayoutTree => ({
  dir: 'col',
  ratio,
  a,
  b,
});

/** A ready-made arrangement. The slots are filled in reading order (a 2x2 grid: top left, top right, ...). */
export function template(
  id: LayoutId,
  slots: readonly number[] = [0, 1, 2, 3],
  splits: { col: number; row: number } = { col: 0.5, row: 0.5 },
): LayoutTree {
  const s = (i: number): LayoutTree => ({ slot: slots[i] as number });
  const { col: c, row: r } = splits;
  if (id === '1') return s(0);
  if (id === '2v') return row(s(0), s(1), c);
  if (id === '2h') return col(s(0), s(1), r);
  if (id === '3') return row(s(0), col(s(1), s(2), r), c);
  return col(row(s(0), s(1), c), row(s(2), s(3), c), r);
}

/** The shown slots, in reading order of the tree. */
export function leaves(t: LayoutTree): number[] {
  return 'slot' in t ? [t.slot] : [...leaves(t.a), ...leaves(t.b)];
}

const shape = (t: LayoutTree): string =>
  'slot' in t ? '.' : `${t.dir}(${shape(t.a)}${shape(t.b)})`;
const SHAPES = new Map(LAYOUT_IDS.map((id) => [shape(template(id)), id]));
/** Which ready-made arrangement this is, whatever the sizes; null for one of the user's own. */
export const templateOf = (t: LayoutTree): LayoutId | null => SHAPES.get(shape(t)) ?? null;

/** Put `added` next to `slot`, sharing its space. */
export function splitLeaf(t: LayoutTree, slot: number, side: Side, added: number): LayoutTree {
  if ('slot' in t) {
    if (t.slot !== slot) return t;
    const make = side === 'left' || side === 'right' ? row : col;
    const neu = { slot: added };
    return side === 'left' || side === 'top' ? make(neu, t) : make(t, neu);
  }
  return { ...t, a: splitLeaf(t.a, slot, side, added), b: splitLeaf(t.b, slot, side, added) };
}

/** Take a chart out; its neighbour gets the space. The last chart stays. */
export function removeLeaf(t: LayoutTree, slot: number): LayoutTree {
  if ('slot' in t) return t;
  if ('slot' in t.a && t.a.slot === slot) return t.b;
  if ('slot' in t.b && t.b.slot === slot) return t.a;
  const a = removeLeaf(t.a, slot);
  const b = removeLeaf(t.b, slot);
  return a === t.a && b === t.b ? t : { ...t, a, b };
}

export function swapLeaves(t: LayoutTree, x: number, y: number): LayoutTree {
  if ('slot' in t) return t.slot === x ? { slot: y } : t.slot === y ? { slot: x } : t;
  return { ...t, a: swapLeaves(t.a, x, y), b: swapLeaves(t.b, x, y) };
}

/** Move a chart next to another one, or swap the two (`center`). */
export function moveLeaf(
  t: LayoutTree,
  slot: number,
  target: number,
  zone: Side | 'center',
): LayoutTree {
  const all = leaves(t);
  if (slot === target || !all.includes(slot) || !all.includes(target)) return t;
  if (zone === 'center') return swapLeaves(t, slot, target);
  return splitLeaf(removeLeaf(t, slot), target, zone, slot);
}

/** `path` leads to a split: 'a' and 'b' steps from the root. */
export function setRatio(t: LayoutTree, path: string, ratio: number): LayoutTree {
  if ('slot' in t) return t;
  if (path === '') return { ...t, ratio: clampRatio(ratio) };
  const k = path[0] === 'a' ? 'a' : 'b';
  return { ...t, [k]: setRatio(t[k], path.slice(1), ratio) };
}

/** Fractions (0..1) of the whole grid. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Divider {
  path: string;
  dir: 'row' | 'col';
  ratio: number;
  /** The area the split divides. */
  box: Box;
}

export function measure(t: LayoutTree): { slots: Map<number, Box>; dividers: Divider[] } {
  const slots = new Map<number, Box>();
  const dividers: Divider[] = [];
  const walk = (n: LayoutTree, box: Box, path: string): void => {
    if ('slot' in n) {
      slots.set(n.slot, box);
      return;
    }
    const { x, y, w, h } = box;
    dividers.push({ path, dir: n.dir, ratio: n.ratio, box });
    if (n.dir === 'row') {
      walk(n.a, { x, y, w: w * n.ratio, h }, `${path}a`);
      walk(n.b, { x: x + w * n.ratio, y, w: w * (1 - n.ratio), h }, `${path}b`);
    } else {
      walk(n.a, { x, y, w, h: h * n.ratio }, `${path}a`);
      walk(n.b, { x, y: y + h * n.ratio, w, h: h * (1 - n.ratio) }, `${path}b`);
    }
  };
  walk(t, { x: 0, y: 0, w: 1, h: 1 }, '');
  return { slots, dividers };
}

/** Validate a stored (untrusted) tree; null when it is not usable. */
export function sanitizeTree(raw: unknown): LayoutTree | null {
  const seen = new Set<number>();
  const walk = (v: unknown, depth: number): LayoutTree | null => {
    if (typeof v !== 'object' || v === null || depth > MAX_CELLS) return null;
    const o = v as Record<string, unknown>;
    if ('slot' in o) {
      const s = o.slot;
      if (typeof s !== 'number' || !Number.isInteger(s) || s < 0 || s >= MAX_CELLS || seen.has(s))
        return null;
      seen.add(s);
      return { slot: s };
    }
    if (o.dir !== 'row' && o.dir !== 'col') return null;
    const a = walk(o.a, depth + 1);
    const b = walk(o.b, depth + 1);
    return a && b ? { dir: o.dir, ratio: clampRatio(o.ratio), a, b } : null;
  };
  return walk(raw, 0);
}

/** The same arrangement with the same sizes. */
export const sameTree = (x: LayoutTree, y: LayoutTree): boolean =>
  'slot' in x || 'slot' in y
    ? 'slot' in x && 'slot' in y && x.slot === y.slot
    : x.dir === y.dir && x.ratio === y.ratio && sameTree(x.a, y.a) && sameTree(x.b, y.b);
