import { isDrawingType, type Drawing } from '@openwick/chart';
import { sanitizePresets, type LayoutPreset } from '../state/workspace';
import { packCharts, unpackCharts } from './codec';
import { same } from './json';
import { normalizeSymbolId } from '../data';
import type { DrawingsDoc, LayoutDoc, WatchDoc } from './merge';

/**
 * Records as they travel. What comes in is untrusted. `null` means: made by a newer app, or not in order. Such a record is left
 * alone. This device neither shows it nor writes over it, because it would lose what it does not understand.
 */
const VERSION = 1;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isId = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 64;

const FIELDS: Record<keyof Drawing, (v: unknown) => boolean> = {
  id: isId,
  type: isDrawingType,
  points: (v) =>
    Array.isArray(v) && v.length > 0 && v.every((p) => isObj(p) && isNum(p.time) && isNum(p.price)),
  color: (v) => typeof v === 'string' && v.length <= 64,
  text: (v) => typeof v === 'string',
  hidden: (v) => typeof v === 'boolean',
  width: isNum,
  dash: (v) => v === 'solid' || v === 'dashed' || v === 'dotted',
  extendLeft: (v) => typeof v === 'boolean',
  extendRight: (v) => typeof v === 'boolean',
  levels: (v) => Array.isArray(v) && v.every(isNum),
  levelColors: (v) => isObj(v) && Object.values(v).every((c) => typeof c === 'string'),
  fillAlpha: isNum,
  fontSize: isNum,
  showLabels: (v) => typeof v === 'boolean',
  locked: (v) => typeof v === 'boolean',
};
const isDrawing = (v: unknown): v is Drawing =>
  isObj(v) &&
  ['id', 'type', 'points', 'color'].every((k) => k in v) &&
  Object.entries(v).every(([k, x]) => Object.hasOwn(FIELDS, k) && FIELDS[k as keyof Drawing](x));
function times(v: unknown): Record<string, number> | null {
  if (!isObj(v)) return null;
  return Object.entries(v).every(([id, t]) => isId(id) && isNum(t) && t >= 0)
    ? (v as Record<string, number>)
    : null;
}

export const packDrawings = (d: DrawingsDoc): object => ({ v: VERSION, ...d });
export function readDrawings(raw: unknown): DrawingsDoc | null {
  if (!isObj(raw) || raw.v !== VERSION || !Array.isArray(raw.items)) return null;
  const [t, removed] = [times(raw.t), times(raw.removed)];
  if (!t || !removed || !raw.items.every(isDrawing)) return null;
  if (new Set(raw.items.map((d) => d.id)).size !== raw.items.length) return null;
  return { items: raw.items, t, removed };
}

/** Imported files exist on one device only: their names never leave it. */
export const canSync = (id: string): boolean =>
  isId(id) && normalizeSymbolId(id) === id && !id.startsWith('csv:');
export const packWatch = (d: WatchDoc): object => ({
  v: VERSION,
  ...d,
  items: d.items.map((x) => x.id),
});
export function readWatch(raw: unknown): WatchDoc | null {
  if (!isObj(raw) || raw.v !== VERSION || !Array.isArray(raw.items)) return null;
  const [t, removed] = [times(raw.t), times(raw.removed)];
  const ok = [raw.items, Object.keys(t ?? {}), Object.keys(removed ?? {})].every((l) =>
    l.every((x) => typeof x === 'string' && canSync(x)),
  );
  if (!t || !removed || !ok || new Set(raw.items).size !== raw.items.length) return null;
  return { items: (raw.items as string[]).map((id) => ({ id })), t, removed };
}

/** What the app itself would make of it after a restart, so that both sides compare the same thing. */
export const cleanPreset = (p: unknown): LayoutPreset | null =>
  sanitizePresets([JSON.parse(JSON.stringify(p))])[0] ?? null;

export const packLayout = (d: Extract<LayoutDoc, { layout: unknown }>): object => ({
  v: VERSION,
  t: d.t,
  layout: packCharts(d.layout),
});
export function readLayout(raw: unknown, name: string): LayoutDoc | null {
  if (!isObj(raw) || raw.v !== VERSION || !isNum(raw.t)) return null;
  const plain = unpackCharts(raw.layout);
  const layout = isObj(plain) ? cleanPreset(plain) : null;
  return layout && layout.id === name && same(layout, plain) ? { layout, t: raw.t } : null;
}

/** The paper trading account and the device that runs it: only that one fills its orders. */
export interface PaperDoc {
  account: PaperAccount;
  device: string;
}
/** As `crates/trade` writes it. That checks it as well, before it is used (Host.checkPaper). */
export type PaperAccount = Record<string, unknown>;
export const packPaper = (d: PaperDoc): object => ({
  v: VERSION,
  account: d.account,
  device: d.device,
});
export const readPaper = (raw: unknown): PaperDoc | null =>
  isObj(raw) && raw.v === VERSION && isId(raw.device) && isObj(raw.account)
    ? { account: raw.account, device: raw.device }
    : null;
export function parsePaper(text: string | null): PaperAccount | null {
  try {
    const v = JSON.parse(text ?? 'null') as unknown;
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}
/** Started, but nothing was done with it: it gives way to one that was used. */
export const isUnusedPaper = (a: PaperAccount): boolean =>
  ['open', 'history', 'holdings', 'positions'].every((k) => {
    const v = a[k];
    return v === undefined || (typeof v === 'object' && v !== null && !Object.keys(v).length);
  });

/** The charts that are open on a device. */
export type Setup = Pick<LayoutPreset, 'tree' | 'cells' | 'sync'>;
export const packSetup = (s: Setup): object => ({ v: VERSION, setup: packCharts(s) });
export function readSetup(raw: unknown): Setup | null {
  const plain = isObj(raw) && raw.v === VERSION ? unpackCharts(raw.setup) : null;
  const p = isObj(plain) ? cleanPreset({ ...plain, id: 'setup', name: 'setup' }) : null;
  return p && { tree: p.tree, cells: p.cells, sync: p.sync };
}

/** The version that lost when two devices changed the same thing, or all drawings of a market before an older version was restored. */
export type Kept =
  | { kind: 'drawings'; market: string; items: Drawing[] }
  | { kind: 'drawing'; market: string; drawing: Drawing }
  | { kind: 'layout'; layout: LayoutPreset }
  | { kind: 'paper'; account: PaperAccount };
export const packKept = (k: Kept): object => ({
  v: VERSION,
  ...(k.kind === 'layout' ? { kind: k.kind, layout: packCharts(k.layout) } : k),
});
export function readKept(raw: unknown): Kept | null {
  if (!isObj(raw) || raw.v !== VERSION) return null;
  if (raw.kind === 'paper')
    return isObj(raw.account) ? { kind: 'paper', account: raw.account } : null;
  if (raw.kind === 'drawing')
    return typeof raw.market === 'string' && isDrawing(raw.drawing)
      ? { kind: 'drawing', market: raw.market, drawing: raw.drawing }
      : null;
  if (raw.kind === 'drawings')
    return typeof raw.market === 'string' && Array.isArray(raw.items) && raw.items.every(isDrawing)
      ? { kind: 'drawings', market: raw.market, items: raw.items }
      : null;
  const layout = raw.kind === 'layout' ? cleanPreset(unpackCharts(raw.layout)) : null;
  return layout && { kind: 'layout', layout };
}
