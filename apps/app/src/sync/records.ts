import { anchorCount, isDrawingType, type Drawing } from '@openwick/chart';
import type { LayoutPreset } from '../state/workspace';
import { packCharts, unpackCharts } from './codec';
import { isTime, same } from './json';
import { MAX_REMOVED, type DrawingsDoc, type FoldersDoc, type WatchDoc } from './merge';
import { marketName } from '../state/oldNames';
import { cleanEntry, isFolder, MAX_ENTRIES, ordered, type WatchEntry } from '../state/watchFolders';
import { cleanPreset, ITEMS, okCharts, type Items } from './items';
import { checkThemePack, type ThemePack } from '../theme';
import { DEFAULT_WATCHLIST, isUsual, migrateSymbolList, normalizeSymbolId } from '../data';

/**
 * Records as they travel. What comes in is untrusted. `null` means: made by a newer app, or not in order. Such a record is left
 * alone. This device neither shows it nor writes over it, because it would lose what it does not understand. The limits are far
 * above what people do, and below what would make the app slow.
 */
const VERSION = 1;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Ids are used as keys of objects. */
const isId = (v: unknown): v is string =>
  typeof v === 'string' && !!v && v.length <= 64 && !(v in {});
const between = (min: number, max: number) => (v: unknown) => isNum(v) && v >= min && v <= max;
const isText = (max: number) => (v: unknown) => typeof v === 'string' && v.length <= max;
export const MAX_DRAWINGS = 2000;
/** Only what is drawn freely or point by point has more. */
const MAX_POINTS = 200;
const MAX_FREE_POINTS = 20_000;

const FIELDS: Record<keyof Drawing, (v: unknown) => boolean> = {
  id: isId,
  type: isDrawingType,
  points: (v) =>
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= MAX_FREE_POINTS &&
    v.every((p) => isObj(p) && isNum(p.time) && isNum(p.price)),
  color: isText(64),
  text: isText(10_000),
  hidden: (v) => typeof v === 'boolean',
  width: between(0.1, 50),
  dash: (v) => v === 'solid' || v === 'dashed' || v === 'dotted',
  extendLeft: (v) => typeof v === 'boolean',
  extendRight: (v) => typeof v === 'boolean',
  levels: (v) => Array.isArray(v) && v.length <= 100 && v.every(isNum),
  levelColors: (v) =>
    isObj(v) && Object.keys(v).length <= 100 && Object.values(v).every(isText(64)),
  fillAlpha: between(0, 1),
  fontSize: between(1, 500),
  showLabels: (v) => typeof v === 'boolean',
  locked: (v) => typeof v === 'boolean',
};
const isDrawing = (v: unknown): v is Drawing =>
  isObj(v) &&
  ['id', 'type', 'points', 'color'].every((k) => k in v) &&
  Object.entries(v).every(([k, x]) => Object.hasOwn(FIELDS, k) && FIELDS[k as keyof Drawing](x)) &&
  ((v as unknown as Drawing).points.length <= MAX_POINTS ||
    anchorCount((v as unknown as Drawing).type) === 0);
function times(v: unknown): Record<string, number> | null {
  if (!isObj(v)) return null;
  const all = Object.entries(v);
  return all.length <= 2 * MAX_REMOVED && all.every(([id, t]) => isId(id) && isTime(t))
    ? (v as Record<string, number>)
    : null;
}

export const packDrawings = (d: DrawingsDoc): object => ({ v: VERSION, ...d });
export function readDrawings(raw: unknown): DrawingsDoc | null {
  if (!isObj(raw) || raw.v !== VERSION || !Array.isArray(raw.items)) return null;
  const [t, removed] = [times(raw.t), times(raw.removed)];
  if (raw.items.length > MAX_DRAWINGS) return null;
  if (!t || !removed || !raw.items.every(isDrawing)) return null;
  if (new Set(raw.items.map((d) => d.id)).size !== raw.items.length) return null;
  return { items: raw.items, t, removed };
}

/** Imported files exist on one device only, so they are in no watchlist and no drawings. A saved layout that shows one contains its name. */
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

/** The same for the folders: the place of an imported file stays here. */
export const canSyncEntry = (e: WatchEntry): boolean => isFolder(e) || canSync(e.id);
/** An own record, because apps before 0.9 write the watchlist without anything they do not know. */
export const packFolders = (d: FoldersDoc): object => ({ v: VERSION, ...d });
export function readFolders(raw: unknown): FoldersDoc | null {
  if (!isObj(raw) || raw.v !== VERSION || !Array.isArray(raw.items)) return null;
  const [t, removed] = [times(raw.t), times(raw.removed)];
  if (!t || !removed || raw.items.length > MAX_ENTRIES) return null;
  const items: WatchEntry[] = [];
  for (const v of raw.items as unknown[]) {
    const e = cleanEntry(v);
    // Something it does not know would be lost, so it is left alone.
    if (!e || !canSyncEntry(e) || !same(e, v)) return null;
    items.push(e);
  }
  if (new Set(items.map((e) => e.id)).size !== items.length) return null;
  return { items: ordered(items), t, removed };
}

/** The theme of the app, with its file: the other device may not have it. `t`: when it was chosen, 0 if before sync. */
export interface ThemeDoc {
  theme: ThemePack;
  t: number;
}
export const packThemeDoc = (d: ThemeDoc): object => ({ v: VERSION, ...d });
export function readThemeDoc(raw: unknown): ThemeDoc | null {
  if (!isObj(raw) || raw.v !== VERSION || !isTime(raw.t)) return null;
  const theme = checkThemePack(raw.theme);
  return theme && { theme, t: raw.t };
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

const TYPES_0_10 = ['candles', 'hollow', 'bars', 'line', 'area', 'heikin-ashi'];
/** 0.10.0 and older do not notice what they don't know in open charts and would show something else. They refuse version 2. */
const newCharts = (cells: Setup['cells']): boolean =>
  cells.some(
    (c) =>
      !isUsual(c.timeframe) ||
      !TYPES_0_10.includes(c.chartType) ||
      c.symbol.startsWith('hyperliquid:') ||
      !!c.compare?.length ||
      c.studies.some((s) => s.type === 'vpvr'),
  );

/** The charts that are open on a device. */
export type Setup = Pick<LayoutPreset, 'tree' | 'cells' | 'sync'>;
export const packSetup = (s: Setup): object => {
  const [other] = migrateSymbolList(DEFAULT_WATCHLIST) as [string];
  const cells = s.cells.map((c) => (c.symbol.startsWith('csv:') ? { ...c, symbol: other } : c));
  return { v: newCharts(cells) ? 2 : VERSION, setup: packCharts({ ...s, cells }) };
};
export function readSetup(raw: unknown): Setup | null {
  const plain = isObj(raw) && (raw.v === VERSION || raw.v === 2) ? unpackCharts(raw.setup) : null;
  const p = isObj(plain) ? cleanPreset({ ...plain, id: 'setup', name: 'setup' }) : null;
  const s = p && { tree: p.tree, cells: p.cells, sync: p.sync };
  // Charts with something this app does not know would look different here.
  return s && okCharts(s) && same(s, plain) ? s : null;
}

/** The version that lost when two devices changed the same thing, or all drawings of a market before an older version was restored. */
export type Kept =
  | { kind: 'drawings'; market: string; items: Drawing[] }
  | { kind: 'drawing'; market: string; drawing: Drawing }
  | { kind: 'layout'; layout: LayoutPreset }
  | { kind: 'script'; script: Items['script'] }
  | { kind: 'project'; project: Items['project'] }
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
      ? { kind: 'drawing', market: marketName(raw.market), drawing: raw.drawing }
      : null;
  if (raw.kind === 'drawings')
    return typeof raw.market === 'string' &&
      Array.isArray(raw.items) &&
      raw.items.length <= MAX_DRAWINGS &&
      raw.items.every(isDrawing)
      ? { kind: 'drawings', market: marketName(raw.market), items: raw.items }
      : null;
  if (raw.kind === 'script') {
    const script = ITEMS.script.clean(raw.script);
    return script && { kind: 'script', script };
  }
  if (raw.kind === 'project') {
    const project = ITEMS.project.clean(raw.project);
    return project && { kind: 'project', project };
  }
  const layout = raw.kind === 'layout' ? ITEMS.layout.clean(unpackCharts(raw.layout)) : null;
  return layout && { kind: 'layout', layout };
}
