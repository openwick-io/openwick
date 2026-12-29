import type { Rect } from './renderer';

/** One part of the label on a trade line. */
export interface TradeChip {
  text: string;
  /** Solid background; the text is white then. */
  fill?: string;
  color?: string;
  /** A button: `TradeHandlers.action` is called with this. The text `×` is drawn as a cross. */
  action?: string;
  /** Pulling this part creates the line with this id. */
  drag?: string;
  /** Left out where there is little room (phones, small charts). */
  wide?: boolean;
}

/** A position, an order or an order that is being written. */
export interface TradeLine {
  id: string;
  price: number;
  color: string;
  solid?: boolean;
  draggable?: boolean;
  /** No price tag on the axis unless the pointer is on it. For many lines of one kind. */
  quiet?: boolean;
  chips: TradeChip[];
}

export interface TradeHandlers {
  /** While a line is dragged: what to draw at this price (rounded as the market needs it), or null to refuse. */
  move(id: string, price: number): TradeLine | null;
  /** The line was let go. The chart keeps showing it there until the next `setTradeLines`. */
  drop(id: string, price: number): void;
  action(id: string, action: string): void;
}

export interface PlacedChip {
  x: number;
  w: number;
  chip: TradeChip;
}
export interface PlacedTrade {
  line: TradeLine;
  y: number;
  /** Null when there is no room for the label; it shows when the pointer is on the line. */
  label: (Rect & { chips: PlacedChip[] }) | null;
  active: boolean;
}

const PAD = 7;
const GAP = 4;
const CROSS_W = 20;
/** Charts narrower than this are used with fingers or are one of many. */
const SMALL = 480;
const LINE_HIT = 4;
const TOUCH_HIT = 9;

/** So often a label moves to the left to make room; a quiet line's label never does. */
const MOVES = 3;

/** Labels sit at the right end. Where two would cover each other, the later one moves to the left. */
export function placeTrades(
  lines: readonly TradeLine[],
  active: string | null,
  pane: Rect,
  toY: (price: number) => number,
  measure: (text: string) => number,
): PlacedTrade[] {
  const small = pane.w < SMALL;
  const h = small ? 26 : 20;
  const taken: Rect[] = [];
  const label = (line: TradeLine, y: number, moves: number): PlacedTrade['label'] => {
    const chips = line.chips
      .filter((c) => !(small && c.wide))
      .map((chip) => ({
        x: 0,
        w: chip.text === '×' ? (small ? 28 : CROSS_W) : Math.ceil(measure(chip.text)) + 2 * PAD,
        chip,
      }));
    const w = chips.reduce((s, c) => s + c.w, 0);
    if (w === 0) return null;
    let right = pane.x + pane.w - 8;
    for (let i = 0; i <= moves; i++) {
      const x = right - w;
      if (x < pane.x + 4) return null;
      const hit = taken.find(
        (t) => Math.abs(t.y + t.h / 2 - y) < h + 1 && x < t.x + t.w + GAP && t.x < right + GAP,
      );
      if (!hit) {
        let at = x;
        for (const c of chips) {
          c.x = at;
          at += c.w;
        }
        const box = { x, y: y - h / 2, w, h, chips };
        taken.push(box);
        return box;
      }
      right = hit.x - GAP - 1;
    }
    return null;
  };
  const inside = lines
    .map((line) => ({ line, y: toY(line.price), active: line.id === active }))
    .filter((l) => l.y >= pane.y && l.y <= pane.y + pane.h);
  // The active line gets no better place than before: a label may not run away from the pointer on it.
  const placed = new Map<string, PlacedTrade>();
  for (const l of [...inside].sort((a, b) => Number(!!a.line.quiet) - Number(!!b.line.quiet)))
    placed.set(l.line.id, { ...l, label: label(l.line, l.y, l.line.quiet ? 0 : MOVES) });
  const own = active === null ? undefined : placed.get(active);
  if (own && !own.label) {
    own.label = label(own.line, own.y, Infinity);
    if (!own.label) {
      taken.length = 0; // no room at all: on top of the others
      own.label = label(own.line, own.y, 0);
    }
  }
  // Drawn in the order they came, the active one on top.
  return inside
    .map((l) => placed.get(l.line.id) as PlacedTrade)
    .sort((a, b) => Number(a.active) - Number(b.active));
}

export interface TradeHit {
  trade: PlacedTrade;
  /** Null: on the line itself. */
  chip: TradeChip | null;
}

/** What is under the pointer. Labels win over lines; a finger only takes labels, it would hit lines by accident. */
export function hitTrade(
  placed: readonly PlacedTrade[],
  x: number,
  y: number,
  touch: boolean,
): TradeHit | null {
  const more = touch ? TOUCH_HIT : 0;
  for (let i = placed.length - 1; i >= 0; i--) {
    const trade = placed[i] as PlacedTrade;
    const b = trade.label;
    if (!b || y < b.y - more || y > b.y + b.h + more || x < b.x - more || x > b.x + b.w + more)
      continue;
    const chip =
      b.chips.find((c) => x >= c.x && x < c.x + c.w) ?? (x < b.x ? b.chips[0] : b.chips.at(-1));
    return { trade, chip: chip?.chip ?? null };
  }
  if (touch) return null;
  let best: PlacedTrade | null = null;
  for (const t of placed)
    if (Math.abs(t.y - y) <= LINE_HIT && (!best || Math.abs(t.y - y) <= Math.abs(best.y - y)))
      best = t;
  return best && { trade: best, chip: null };
}
