import type { ChartType, ScaleMode } from '@openwick/chart';
import { CHART_TYPES } from '@openwick/chart';
import { getIndicator, sanitizeParams, type IndicatorId, type Params } from '@openwick/indicators';
import { MAX_SOURCE } from '../scripts/files';
import { coerceParams } from '../scripts/params';
import type { ParamDef, ParamValue, ScriptKind } from '../scripts/types';
import { THEME_ID } from '../theme/format';
import { sanitizeEntries, type WatchEntry } from './watchFolders';
import {
  MAX_CELLS,
  isLayoutId,
  leaves,
  sanitizeTree,
  template,
  type LayoutTree,
} from './layoutTree';
import {
  DEFAULT_FAVOURITE_TIMEFRAMES,
  DEFAULT_WATCHLIST,
  coerceTimeframe,
  isTimeframe,
  migrateSymbolList,
  normalizeSymbolId,
  sanitizeFavourites,
  type Timeframe,
  parseSymbolId,
  makeSymbolId,
} from '../data';

/** Phone-sized screen (the sidebar would cover the chart). */
const narrowScreen = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 820px)').matches;

export type SidebarTab = 'watchlist' | 'order' | 'signals' | 'objects' | 'data' | 'alerts';
export type BottomTab = 'trade' | 'signals' | 'strategy' | 'editor';
/** A theme id: a built-in theme (`dark`, `light`) or an installed one (see ../theme). */
export type ThemeName = string;

export interface StudyConfig {
  /** Stable id, also the pane id for separate-pane studies. */
  id: string;
  type: IndicatorId;
  params: Params;
  /** Per-output colour overrides. */
  colors: Record<string, string>;
  visible: boolean;
}

/** A library / user script added to the chart. Carries its own source, so it runs offline after a reload. */
export interface ScriptStudyConfig {
  id: string;
  /** `lib:<catalogue id>` or `my:<id>`. */
  scriptId: string;
  name: string;
  kind: ScriptKind;
  version: string;
  source: string;
  /** Param schema (from the catalogue, or read from the source). */
  schema: ParamDef[];
  params: Record<string, ParamValue>;
  visible: boolean;
}

/** Another market, drawn over the chart as a line. */
export interface CompareConfig {
  symbol: string;
  color: string;
  visible: boolean;
}

/** Per-chart settings. Every layout cell owns one; the focused cell is mirrored into the top-level Workspace fields. */
export interface CellConfig {
  symbol: string;
  timeframe: Timeframe;
  chartType: ChartType;
  scaleMode: ScaleMode;
  studies: StudyConfig[];
  scripts: ScriptStudyConfig[];
  paneWeights: Record<string, number>;
  /** Missing when nothing is compared, so that layouts without it stay as they were. */
  compare?: CompareConfig[];
}
export const CELL_KEYS = [
  'symbol',
  'timeframe',
  'chartType',
  'scaleMode',
  'studies',
  'scripts',
  'paneWeights',
  'compare',
] as const satisfies readonly (keyof CellConfig)[];

export interface LayoutSync {
  crosshair: boolean;
  time: boolean;
  symbol: boolean;
  timeframe: boolean;
}
/** A named, saved arrangement (charts and sync; not the global theme etc.). */
export interface LayoutPreset {
  id: string;
  name: string;
  tree: LayoutTree;
  cells: CellConfig[];
  sync: LayoutSync;
}

export interface Workspace {
  /** Which cells are shown and where; the others stay stored. */
  tree: LayoutTree;
  /** Always MAX_CELLS entries. */
  cells: CellConfig[];
  /** Index of the focused cell: the toolbar, sidebar and bottom panel act on it. */
  focused: number;
  sync: LayoutSync;
  presets: LayoutPreset[];
  // Mirror of cells[focused]; kept in sync by layouts.ts (applyPatch).
  symbol: string;
  timeframe: Timeframe;
  /** Timeframes pinned as buttons in the toolbar. */
  favouriteTimeframes: Timeframe[];
  chartType: ChartType;
  scaleMode: ScaleMode;
  theme: ThemeName;
  showVolume: boolean;
  studies: StudyConfig[];
  scripts: ScriptStudyConfig[];
  paneWeights: Record<string, number>;
  compare?: CompareConfig[];
  watchlist: string[];
  /** Folders of the watchlist, and what is in them (watchFolders.ts). */
  watchFolders: WatchEntry[];
  /** Folders that are closed on this device. */
  watchClosed: string[];
  sidebarTab: SidebarTab | null;
  bottomOpen: boolean;
  bottomTab: BottomTab;
  magnet: boolean;
  /** Keep a drawing tool selected after finishing a drawing. */
  stayInDrawing: boolean;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  /** Marketplace listings shown on the chart (listing id → on). */
  marketOverlays: Record<string, boolean>;
}

export const WORKSPACE_KEY = 'openwick.workspace.v1';
export const SYMBOL_RE = /^[A-Z0-9]{2,20}$/;

let studyCounter = 0;
export function newStudyId(type: string): string {
  studyCounter = (studyCounter + 1) % 1e6;
  return `${type}-${Date.now().toString(36)}${studyCounter.toString(36)}`;
}

export function makeStudy(type: IndicatorId, params?: Params): StudyConfig {
  const def = getIndicator(type);
  return {
    id: newStudyId(type),
    type,
    params: def ? sanitizeParams(def, params) : {},
    colors: {},
    visible: true,
  };
}

export function newScriptStudyId(): string {
  studyCounter = (studyCounter + 1) % 1e6;
  return `sc-${Date.now().toString(36)}${studyCounter.toString(36)}`;
}

export function sanitizeScriptStudies(raw: unknown): ScriptStudyConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: ScriptStudyConfig[] = [];
  for (const s of raw.slice(0, 30)) {
    if (!isObj(s) || typeof s.id !== 'string' || typeof s.source !== 'string') continue;
    if (s.source.length > MAX_SOURCE || typeof s.scriptId !== 'string') continue;
    const schema: ParamDef[] = [];
    if (Array.isArray(s.schema))
      for (const p of s.schema) {
        if (!isObj(p) || typeof p.name !== 'string') continue;
        const d = p.default;
        if (typeof d !== 'number' && typeof d !== 'boolean' && typeof d !== 'string') continue;
        const type =
          p.type === 'int' || p.type === 'bool' || p.type === 'string' ? p.type : 'float';
        schema.push({ name: p.name, default: d, type });
      }
    out.push({
      id: s.id.slice(0, 64),
      scriptId: s.scriptId.slice(0, 80),
      name: typeof s.name === 'string' ? s.name.slice(0, 120) : 'Script',
      kind: s.kind === 'strategy' ? 'strategy' : 'indicator',
      version: typeof s.version === 'string' ? s.version.slice(0, 24) : '',
      source: s.source,
      schema,
      params: coerceParams(schema, isObj(s.params) ? s.params : undefined),
      visible: s.visible !== false,
    });
  }
  return out;
}

const EXTRA_CELL_SYMBOLS = [
  'binance:BTCUSDT',
  'binance:ETHUSDT',
  'binance:SOLUSDT',
  'binance:BNBUSDT',
];
export const DEFAULT_SYNC: LayoutSync = {
  crosshair: false,
  time: false,
  symbol: false,
  timeframe: false,
};

/** Every slot but the first. */
const otherSlots = Array.from({ length: MAX_CELLS - 1 }, (_, i) => i + 1);

export const cellOf = (w: CellConfig): CellConfig => ({
  symbol: w.symbol,
  timeframe: w.timeframe,
  chartType: w.chartType,
  scaleMode: w.scaleMode,
  studies: w.studies,
  scripts: w.scripts,
  paneWeights: w.paneWeights,
  compare: w.compare,
});

/** A fresh cell for slot `i`, based on cell 0 (same timeframe, no indicators). */
export function freshCell(i: number, base: CellConfig): CellConfig {
  return {
    symbol: EXTRA_CELL_SYMBOLS[i] ?? base.symbol,
    timeframe: base.timeframe,
    chartType: 'candles',
    scaleMode: 'linear',
    studies: [],
    scripts: [],
    paneWeights: {},
  };
}

export function defaultWorkspace(): Workspace {
  const top: CellConfig & Pick<Workspace, 'favouriteTimeframes' | 'theme' | 'showVolume'> = {
    symbol: 'binance:BTCUSDT',
    timeframe: '1h',
    favouriteTimeframes: [...DEFAULT_FAVOURITE_TIMEFRAMES],
    chartType: 'candles',
    scaleMode: 'linear',
    theme: 'dark',
    showVolume: true,
    studies: [makeStudy('ema', { length: 21, source: 'close' }), makeStudy('rsi')],
    scripts: [],
    paneWeights: {},
  };
  const c0 = cellOf(top);
  return {
    ...top,
    tree: { slot: 0 },
    cells: [c0, ...otherSlots.map((i) => freshCell(i, c0))],
    focused: 0,
    sync: { ...DEFAULT_SYNC },
    presets: [],
    watchlist: migrateSymbolList(DEFAULT_WATCHLIST),
    watchFolders: [],
    watchClosed: [],
    // phones start with the chart alone; the sidebar and bottom panel are one tap away
    sidebarTab: narrowScreen() ? null : 'watchlist',
    bottomOpen: !narrowScreen(),
    bottomTab: 'signals',
    magnet: false,
    stayInDrawing: true,
    drawingsLocked: false,
    drawingsHidden: false,
    marketOverlays: {},
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const defaultCell = (d: Workspace): CellConfig => cellOf(d);

function sanitizeStudies(raw: unknown): StudyConfig[] | null {
  if (!Array.isArray(raw)) return null;
  const studies: StudyConfig[] = [];
  for (const s of raw) {
    if (!isObj(s) || typeof s.type !== 'string' || typeof s.id !== 'string') continue;
    const def = getIndicator(s.type);
    if (!def) continue;
    const colors: Record<string, string> = {};
    if (isObj(s.colors))
      for (const [k, v] of Object.entries(s.colors))
        if (typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v)) colors[k] = v;
    studies.push({
      id: s.id.slice(0, 64),
      type: def.id,
      params: sanitizeParams(def, isObj(s.params) ? (s.params as Params) : undefined),
      colors,
      visible: s.visible !== false,
    });
  }
  return studies;
}

function sanitizeCompare(raw: unknown): CompareConfig[] {
  const out: CompareConfig[] = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    const symbol = isObj(c) ? normalizeSymbolId(c.symbol) : null;
    // Imported files are only on this device.
    if (!symbol || symbol.startsWith('csv:') || out.some((x) => x.symbol === symbol)) continue;
    const { color, visible } = c as Record<string, unknown>;
    if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) continue;
    out.push({ symbol, color, visible: visible !== false });
    if (out.length === 4) break;
  }
  return out;
}

/** Validate one chart's settings (also used for the legacy top-level workspace fields), falling back to `fb`. */
export function sanitizeCell(raw: unknown, fb: CellConfig): CellConfig {
  if (!isObj(raw)) return fb;
  // Plain legacy symbols (`BTCUSDT`) migrate to `binance:BTCUSDT`.
  const symbol = normalizeSymbolId(raw.symbol) ?? fb.symbol;
  const tf = raw.timeframe;
  const ct = raw.chartType as ChartType;
  const sm = raw.scaleMode;
  const compare = sanitizeCompare(raw.compare);
  const weights: Record<string, number> = {};
  if (isObj(raw.paneWeights))
    for (const [k, v] of Object.entries(raw.paneWeights))
      if (typeof v === 'number' && v > 0 && Number.isFinite(v)) weights[k] = v;
  return {
    symbol,
    timeframe: coerceTimeframe(symbol, isTimeframe(tf) ? tf : fb.timeframe),
    chartType: CHART_TYPES.includes(ct) ? ct : fb.chartType,
    scaleMode: sm === 'log' || sm === 'percent' || sm === 'linear' ? sm : fb.scaleMode,
    studies: sanitizeStudies(raw.studies) ?? fb.studies,
    scripts: Array.isArray(raw.scripts) ? sanitizeScriptStudies(raw.scripts) : fb.scripts,
    paneWeights: weights,
    ...(compare.length && { compare }),
  };
}

export function sanitizeSync(raw: unknown): LayoutSync {
  const o = isObj(raw) ? raw : {};
  const b = (k: keyof LayoutSync) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : false);
  return {
    crosshair: b('crosshair'),
    time: b('time'),
    symbol: b('symbol'),
    timeframe: b('timeframe'),
  };
}

/** The stored arrangement; before 0.7 it was one of five fixed layouts with two divider positions. */
function readTree(raw: Record<string, unknown>): LayoutTree | null {
  const tree = sanitizeTree(raw.tree);
  if (tree || !isLayoutId(raw.layoutId)) return tree;
  const o = isObj(raw.splits) ? raw.splits : {};
  const f = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(0.85, Math.max(0.15, v)) : 0.5;
  return template(raw.layoutId, undefined, { col: f(o.col), row: f(o.row) });
}

export function sanitizePresets(raw: unknown): LayoutPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: LayoutPreset[] = [];
  for (const p of raw.slice(0, 50)) {
    if (!isObj(p) || typeof p.id !== 'string' || typeof p.name !== 'string') continue;
    const tree = readTree(p);
    if (!tree) continue;
    const rc = Array.isArray(p.cells) ? p.cells : [];
    const c0 = sanitizeCell(rc[0], cellOf(defaultWorkspace()));
    out.push({
      id: p.id.slice(0, 64),
      name: p.name.trim().slice(0, 60) || 'Layout',
      tree,
      cells: [c0, ...otherSlots.map((i) => sanitizeCell(rc[i], freshCell(i, c0)))],
      sync: sanitizeSync(p.sync),
    });
  }
  return out;
}

/** Validate a persisted (untrusted) workspace, falling back to defaults field by field. */
export function sanitizeWorkspace(raw: unknown): Workspace {
  const d = defaultWorkspace();
  if (!isObj(raw)) return d;
  const bool = (k: keyof Workspace) =>
    typeof raw[k] === 'boolean' ? (raw[k] as boolean) : (d[k] as boolean);
  const tab = raw.sidebarTab;
  const cellFields = sanitizeCell(raw, defaultCell(d));
  const overlays: Record<string, boolean> = {};
  if (isObj(raw.marketOverlays))
    for (const [k, v] of Object.entries(raw.marketOverlays))
      if (typeof v === 'boolean') overlays[k] = v;
  const watchlist = Array.isArray(raw.watchlist)
    ? migrateSymbolList(raw.watchlist, 500)
    : d.watchlist;
  const watchFolders = sanitizeEntries(raw.watchFolders);
  const closed: unknown[] = Array.isArray(raw.watchClosed) ? raw.watchClosed : [];
  // Layout state. A workspace saved before layouts existed has none: its single chart becomes cell 0 of layout '1'.
  const rawCells = Array.isArray(raw.cells) ? raw.cells : null;
  const c0 = rawCells ? sanitizeCell(rawCells[0], cellFields) : cellFields;
  const cells = [c0, ...otherSlots.map((i) => sanitizeCell(rawCells?.[i], freshCell(i, c0)))];
  const tree = (rawCells && readTree(raw)) ?? { slot: 0 };
  const shown = leaves(tree);
  const rf = raw.focused;
  const focused = typeof rf === 'number' && shown.includes(rf) ? rf : (shown[0] as number);
  // The top-level fields mirror the focused cell (they are what the rest of the app reads).
  const fc = cells[focused] as CellConfig;
  return {
    ...fc,
    tree,
    cells,
    focused,
    sync: sanitizeSync(raw.sync),
    presets: sanitizePresets(raw.presets),
    favouriteTimeframes: sanitizeFavourites(raw.favouriteTimeframes),
    theme: typeof raw.theme === 'string' && THEME_ID.test(raw.theme) ? raw.theme : 'dark',
    showVolume: bool('showVolume'),
    watchlist,
    watchFolders,
    watchClosed: watchFolders.map((e) => e.id).filter((id) => closed.includes(id)),
    sidebarTab:
      tab === null
        ? null
        : tab === 'watchlist' ||
            tab === 'order' ||
            tab === 'signals' ||
            tab === 'objects' ||
            tab === 'data' ||
            tab === 'alerts'
          ? tab
          : d.sidebarTab,
    bottomOpen: bool('bottomOpen'),
    bottomTab:
      raw.bottomTab === 'trade' || raw.bottomTab === 'strategy' || raw.bottomTab === 'editor'
        ? raw.bottomTab
        : 'signals',
    magnet: bool('magnet'),
    stayInDrawing: bool('stayInDrawing'),
    drawingsLocked: bool('drawingsLocked'),
    drawingsHidden: bool('drawingsHidden'),
    marketOverlays: overlays,
  };
}

/** URL params (`?symbol=&tf=`) win over the persisted workspace on load. */
export function applyUrlParams(ws: Workspace, search: string): Workspace {
  const q = new URLSearchParams(search);
  const out = { ...ws };
  const sym = normalizeSymbolId(q.get('symbol'));
  if (sym) out.symbol = sym;
  const tf = q.get('tf');
  if (isTimeframe(tf)) out.timeframe = tf;
  out.timeframe = coerceTimeframe(out.symbol, out.timeframe);
  // keep the focused cell in step with its mirror
  out.cells = ws.cells.map((c, i) => (i === ws.focused ? { ...c, ...cellOf(out) } : c));
  return out;
}

/** Drawings are saved per market, always with its exchange (`binance:BTCUSDT`). Older names: `oldNames.ts`. */
export const DRAWINGS_PREFIX = 'openwick.drawings.';
export const drawingsName = (symbol: string): string => {
  const p = parseSymbolId(symbol);
  return makeSymbolId(p.source, p.symbol);
};
export const drawingsKey = (symbol: string): string => DRAWINGS_PREFIX + drawingsName(symbol);
