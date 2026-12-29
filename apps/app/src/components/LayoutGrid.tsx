import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { displaySymbol } from '../data';
import {
  measure,
  setRatio,
  type Box,
  type Divider,
  type LayoutTree,
  type Side,
} from '../state/layoutTree';
import type { Cell } from '../state/useCell';
import { Icon } from './icons';

/** The smallest useful chart, in pixels. */
export const MIN_W = 160;
export const MIN_H = 120;
type Zone = Side | 'center';

/** Whether half of this chart is still a useful size. */
export const canSplit = (cell: Cell, side: 'right' | 'bottom'): boolean => {
  const l = cell.layout;
  if (!l) return false;
  return side === 'right' ? l.width >= 2 * MIN_W : l.height >= 2 * MIN_H;
};

/** The space a part needs along one direction. */
function least(t: LayoutTree, dir: 'row' | 'col'): number {
  if ('slot' in t) return dir === 'row' ? MIN_W : MIN_H;
  const [a, b] = [least(t.a, dir), least(t.b, dir)];
  // Inner splits keep their proportions, so the tighter side decides.
  return t.dir === dir ? Math.max(a / t.ratio, b / (1 - t.ratio)) : Math.max(a, b);
}
const nodeAt = (t: LayoutTree, path: string): LayoutTree =>
  'slot' in t || path === '' ? t : nodeAt(path[0] === 'a' ? t.a : t.b, path.slice(1));

/** Where a chart lands when it is dropped at (x, y) of another one: next to it, or in its place. */
function dropZone(x: number, y: number, w: number, h: number): Zone {
  const sides: [Side, number, boolean][] = [
    ['left', x / w, w >= 2 * MIN_W],
    ['right', 1 - x / w, w >= 2 * MIN_W],
    ['top', y / h, h >= 2 * MIN_H],
    ['bottom', 1 - y / h, h >= 2 * MIN_H],
  ];
  const near = sides.filter(([, d, fits]) => fits && d < 0.25).sort((a, b) => a[1] - b[1]);
  return near[0]?.[0] ?? 'center';
}
/** The chart next to this one in the direction of an arrow key. */
function neighbour(slots: Map<number, Box>, slot: number, key: string): number | undefined {
  const o = slots.get(slot) as Box;
  const [x, y] = [o.x + o.w / 2, o.y + o.h / 2];
  const e = 0.001;
  return [...slots].find(([, b]) =>
    key === 'ArrowLeft'
      ? Math.abs(b.x + b.w - o.x) < e && b.y <= y && y <= b.y + b.h
      : key === 'ArrowRight'
        ? Math.abs(b.x - o.x - o.w) < e && b.y <= y && y <= b.y + b.h
        : key === 'ArrowUp'
          ? Math.abs(b.y + b.h - o.y) < e && b.x <= x && x <= b.x + b.w
          : key === 'ArrowDown' && Math.abs(b.y - o.y - o.h) < e && b.x <= x && x <= b.x + b.w,
  )?.[0];
}
const zoneBox = (b: Box, z: Zone): Box =>
  z === 'left'
    ? { ...b, w: b.w / 2 }
    : z === 'right'
      ? { ...b, x: b.x + b.w / 2, w: b.w / 2 }
      : z === 'top'
        ? { ...b, h: b.h / 2 }
        : z === 'bottom'
          ? { ...b, y: b.y + b.h / 2, h: b.h / 2 }
          : b;

const GAP = 3;
/** A fraction of the grid in CSS, with half a gap off every inner edge. */
const place = (b: Box) => {
  const edge = (v: number) => (v > 0.0001 && v < 0.9999 ? GAP / 2 : 0);
  const [l, t, r, d] = [edge(b.x), edge(b.y), edge(b.x + b.w), edge(b.y + b.h)];
  return {
    left: `calc(${b.x * 100}% + ${l}px)`,
    top: `calc(${b.y * 100}% + ${t}px)`,
    width: `calc(${b.w * 100}% - ${l + r}px)`,
    height: `calc(${b.h * 100}% - ${t + d}px)`,
  };
};

/** What the pointer is doing: resizing (the sizes so far) or moving a chart (and where it would land). */
type Drag = { tree: LayoutTree } | { slot: number; to: { target: number; zone: Zone } | null };
/** Handlers for the button that moves a chart. */
export interface Grip {
  onPointerDown(e: PointerEvent): void;
  onKeyDown(e: KeyboardEvent): void;
}

/**
 * The charts of the layout and the handles between them. The charts are one flat list, positioned over the grid:
 * nested elements would rebuild a chart (and reload its data) whenever the arrangement changes.
 */
export function LayoutGrid(p: {
  tree: LayoutTree;
  onTree(t: LayoutTree): void;
  onMove(slot: number, target: number, zone: Zone): void;
  render(slot: number, grip: Grip): ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  // Lives here while the pointer is down; the workspace (and the disk) gets the result.
  const [drag, setDrag] = useState<Drag | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  // Also when the charts change under the pointer, for example because an agent closed one.
  useEffect(() => () => cancel.current?.(), [p.tree]);
  const { slots, dividers } = measure(drag && 'tree' in drag ? drag.tree : p.tree);
  const moving = drag && 'slot' in drag ? drag : null;
  const landing = moving?.to && slots.get(moving.to.target);

  /** Follow the pointer until it is released; Escape, a lost pointer or a lost window cancels. */
  const follow = (
    e: PointerEvent,
    start: Drag,
    at: (fx: number, fy: number, box: DOMRect) => Drag,
    done: (d: Drag) => void,
  ) => {
    if (e.button !== 0 || !host.current) return;
    e.preventDefault();
    e.stopPropagation();
    cancel.current?.();
    const box = host.current.getBoundingClientRect();
    const id = e.pointerId;
    const off = new AbortController();
    let now = start;
    const end = () => {
      off.abort();
      cancel.current = null;
      setDrag(null);
    };
    const on = { signal: off.signal, capture: true };
    window.addEventListener(
      'pointermove',
      (ev) => {
        if (ev.pointerId !== id) return;
        now = at((ev.clientX - box.left) / box.width, (ev.clientY - box.top) / box.height, box);
        setDrag(now);
      },
      on,
    );
    window.addEventListener(
      'pointerup',
      (ev) => {
        if (ev.pointerId !== id) return;
        end();
        if (now !== start) done(now);
      },
      on,
    );
    window.addEventListener('pointercancel', (ev) => ev.pointerId === id && end(), on);
    window.addEventListener('blur', end, on);
    window.addEventListener('keydown', (ev) => ev.key === 'Escape' && end(), on);
    cancel.current = end;
    setDrag(start);
  };

  const resized = (d: Divider, ratio: number): LayoutTree => {
    const node = nodeAt(p.tree, d.path);
    const r = host.current?.getBoundingClientRect();
    if ('slot' in node || !r) return p.tree;
    const px = d.dir === 'row' ? r.width * d.box.w : r.height * d.box.h;
    const lo = least(node.a, d.dir) / px;
    const hi = 1 - least(node.b, d.dir) / px;
    // No room for both: split what there is.
    return setRatio(p.tree, d.path, lo > hi ? 0.5 : Math.min(hi, Math.max(lo, ratio)));
  };
  const resize = (d: Divider) => (e: PointerEvent) =>
    follow(
      e,
      { tree: p.tree },
      (fx, fy) => ({
        tree: resized(d, d.dir === 'row' ? (fx - d.box.x) / d.box.w : (fy - d.box.y) / d.box.h),
      }),
      (end) => 'tree' in end && p.onTree(end.tree),
    );
  const grip = (slot: number): Grip => ({
    onPointerDown: (e) =>
      follow(
        e,
        { slot, to: null },
        (fx, fy, { width, height }) => {
          const over = [...slots].find(
            ([s, b]) => s !== slot && fx >= b.x && fx < b.x + b.w && fy >= b.y && fy < b.y + b.h,
          );
          if (!over) return { slot, to: null };
          const [target, b] = over;
          const zone = dropZone((fx - b.x) * width, (fy - b.y) * height, b.w * width, b.h * height);
          return { slot, to: { target, zone } };
        },
        (end) => 'slot' in end && end.to && p.onMove(slot, end.to.target, end.to.zone),
      ),
    onKeyDown: (e) => {
      const target = neighbour(slots, slot, e.key);
      if (target === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      p.onMove(slot, target, 'center');
    },
  });

  return (
    <div
      ref={host}
      className={`layout-grid${drag ? ' dragging' : ''}${moving ? ' moving' : ''}`}
      data-testid="layout-grid"
    >
      {[...slots.keys()]
        .sort((a, b) => a - b)
        .map((slot) => (
          <div
            key={slot}
            className={`layout-slot${moving?.slot === slot ? ' lifted' : ''}`}
            style={place(slots.get(slot) as Box)}
          >
            {p.render(slot, grip(slot))}
          </div>
        ))}
      {dividers.map((d) => {
        const { x, y, w, h } = d.box;
        const across = d.dir === 'row';
        return (
          <div
            key={d.path}
            className={`layout-divider ${across ? 'col' : 'row'}`}
            data-testid={`layout-divider-${d.path || 'root'}`}
            role="separator"
            tabIndex={0}
            aria-label="Resize charts"
            aria-orientation={across ? 'vertical' : 'horizontal'}
            aria-valuenow={Math.round(d.ratio * 100)}
            style={
              across
                ? { left: `${(x + w * d.ratio) * 100}%`, top: `${y * 100}%`, height: `${h * 100}%` }
                : { top: `${(y + h * d.ratio) * 100}%`, left: `${x * 100}%`, width: `${w * 100}%` }
            }
            onPointerDown={resize(d)}
            onDoubleClick={() => p.onTree(resized(d, 0.5))}
            onKeyDown={(e) => {
              const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
              if (!step) return;
              e.preventDefault();
              p.onTree(resized(d, d.ratio + step * 0.02));
            }}
          />
        );
      })}
      {moving?.to && landing && (
        <div
          className="layout-drop"
          data-testid="layout-drop"
          data-zone={moving.to.zone}
          style={place(zoneBox(landing, moving.to.zone))}
        />
      )}
    </div>
  );
}

/** The buttons of one chart: move, split, close. Shown when the pointer is over the chart. */
export function ChartTools(p: {
  cell: Cell;
  symbol: string;
  /** More than one chart is open. */
  multi: boolean;
  full: boolean;
  grip: Grip;
  onSplit(side: 'right' | 'bottom'): void;
  onClose(): void;
}) {
  const n = p.cell.index + 1;
  const l = p.cell.layout;
  if (!l) return null;
  const name = displaySymbol(p.symbol);
  const btn = (
    id: string,
    icon: 'splitRight' | 'splitDown' | 'close',
    label: string,
    onClick: () => void,
  ) => (
    <button
      type="button"
      className={`icon-btn${id === 'close' ? '' : ' chart-split'}`}
      data-testid={`chart-${id}-${n}`}
      aria-label={`${label}: ${name}`}
      data-tip={label}
      data-tip-side="top"
      onClick={onClick}
    >
      <Icon name={icon} size={15} />
    </button>
  );
  return (
    <div
      className="chart-tools"
      style={
        { '--axis-w': `${l.axisWidth}px`, '--axis-h': `${l.timeAxisHeight}px` } as CSSProperties
      }
      data-testid={`chart-tools-${n}`}
    >
      {p.multi && (
        <button
          type="button"
          className="icon-btn chart-grip"
          data-testid={`chart-move-${n}`}
          aria-label={`Move chart: ${name}`}
          data-tip="Drag to move"
          data-tip-side="top"
          {...p.grip}
        >
          <Icon name="grip" size={15} />
        </button>
      )}
      {!p.full &&
        canSplit(p.cell, 'right') &&
        btn('split-right', 'splitRight', 'Add chart right', () => p.onSplit('right'))}
      {!p.full &&
        canSplit(p.cell, 'bottom') &&
        btn('split-down', 'splitDown', 'Add chart below', () => p.onSplit('bottom'))}
      {p.multi && btn('close', 'close', 'Close chart', p.onClose)}
    </div>
  );
}
