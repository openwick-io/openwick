import type { ChartType, ScaleMode } from '@openwick/chart';
import { CHART_TYPES } from '@openwick/chart';
import { getIndicator, sanitizeParams, type IndicatorId, type Params } from '@openwick/indicators';
import { coerceParams } from '../scripts/params';
import type { ParamDef, ParamValue, ScriptKind } from '../scripts/types';
import { THEME_ID } from '../theme/format';
import {
  DEFAULT_FAVOURITE_TIMEFRAMES,
  DEFAULT_WATCHLIST,
  coerceTimeframe,
  isTimeframe,
  legacyStorageSymbol,
  migrateSymbolList,
  normalizeSymbolId,
  sanitizeFavourites,
  type Timeframe,
} from '../data';

/** Phone-sized screen (the sidebar would cover the chart). */
const narrowScreen = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 820px)').matches;

export type SidebarTab = 'watchlist' | 'signals' | 'objects' | 'data' | 'alerts';
export type BottomTab = 'signals' | 'strategy' | 'editor';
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

/** Per-chart settings. Every layout cell owns one; the focused cell is mirrored into the top-level Workspace fields. */
export interface CellConfig {
  symbol: string;
  timeframe: Timeframe;
  chartType: ChartType;
  scaleMode: ScaleMode;
  studies: StudyConfig[];
  scripts: ScriptStudyConfig[];
  paneWeights: Record<string, number>;
}
export const CELL_KEYS = [
  'symbol',
  'timeframe',
  'chartType',
  'scaleMode',
  'studies',
  'scripts',
  'paneWeights',
] as const satisfies readonly (keyof CellConfig)[];

export const LAYOUT_IDS = ['1', '2v', '2h', '3', '4'] as const;
export type LayoutId = (typeof LAYOUT_IDS)[number];
export const MAX_CELLS = 4;
export interface LayoutSync {
  crosshair: boolean;
  time: boolean;
  symbol: boolean;
  timeframe: boolean;
}
/** Divider positions as fractions (0..1) of the width / height. */
export interface LayoutSplits {
  col: number;
  row: number;
}
/** A named, saved arrangement (cells, sync and splits; not the global theme etc.). */
export interface LayoutPreset {
  id: string;
  name: string;
  layoutId: LayoutId;
  cells: CellConfig[];
  sync: LayoutSync;
  splits: LayoutSplits;
}

export interface Workspace {
  /** Active layout; cells beyond its cell count stay stored but are not shown. */
  layoutId: LayoutId;
  /** Always MAX_CELLS entries. */
  cells: CellConfig[];
  /** Index of the focused cell: the toolbar, sidebar and bottom panel act on it. */
  focused: number;
  sync: LayoutSync;
  splits: LayoutSplits;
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
  watchlist: string[];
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
    if (s.source.length > 100_000 || typeof s.scriptId !== 'string') continue;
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
export const DEFAULT_SPLITS: LayoutSplits = { col: 0.5, row: 0.5 };

export const cellOf = (w: CellConfig): CellConfig => ({
  symbol: w.symbol,
  timeframe: w.timeframe,
  chartType: w.chartType,
  scaleMode: w.scaleMode,
  studies: w.studies,
  scripts: w.scripts,
  paneWeights: w.paneWeights,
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
    layoutId: '1',
    cells: [c0, ...[1, 2, 3].map((i) => freshCell(i, c0))],
    focused: 0,
    sync: { ...DEFAULT_SYNC },
    splits: { ...DEFAULT_SPLITS },
    presets: [],
    watchlist: migrateSymbolList(DEFAULT_WATCHLIST),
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

export const isLayoutId = (v: unknown): v is LayoutId =>
  typeof v === 'string' && (LAYOUT_IDS as readonly string[]).includes(v);
export function layoutCellCount(id: LayoutId): number {
  return id === '1' ? 1 : id === '2v' || id === '2h' ? 2 : id === '3' ? 3 : 4;
}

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

/** Validate one chart's settings (also used for the legacy top-level workspace fields), falling back to `fb`. */
export function sanitizeCell(raw: unknown, fb: CellConfig): CellConfig {
  if (!isObj(raw)) return fb;
  // Plain legacy symbols (`BTCUSDT`) migrate to `binance:BTCUSDT`.
  const symbol = normalizeSymbolId(raw.symbol) ?? fb.symbol;
  const tf = raw.timeframe;
  const ct = raw.chartType as ChartType;
  const sm = raw.scaleMode;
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

export function sanitizeSplits(raw: unknown): LayoutSplits {
  const o = isObj(raw) ? raw : {};
  const f = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(0.85, Math.max(0.15, v)) : 0.5;
  return { col: f(o.col), row: f(o.row) };
}

export function sanitizePresets(raw: unknown): LayoutPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: LayoutPreset[] = [];
  for (const p of raw.slice(0, 50)) {
    if (
      !isObj(p) ||
      typeof p.id !== 'string' ||
      typeof p.name !== 'string' ||
      !isLayoutId(p.layoutId)
    )
      continue;
    const rc = Array.isArray(p.cells) ? p.cells : [];
    const c0 = sanitizeCell(rc[0], cellOf(defaultWorkspace()));
    out.push({
      id: p.id.slice(0, 64),
      name: p.name.trim().slice(0, 60) || 'Layout',
      layoutId: p.layoutId,
      cells: [c0, ...[1, 2, 3].map((i) => sanitizeCell(rc[i], freshCell(i, c0)))],
      sync: sanitizeSync(p.sync),
      splits: sanitizeSplits(p.splits),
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
  const watchlist = Array.isArray(raw.watchlist) ? migrateSymbolList(raw.watchlist) : d.watchlist;
  // Layout state. A workspace saved before layouts existed has none: its single chart becomes cell 0 of layout '1'.
  const rawCells = Array.isArray(raw.cells) ? raw.cells : null;
  const c0 = rawCells ? sanitizeCell(rawCells[0], cellFields) : cellFields;
  const cells = [c0, ...[1, 2, 3].map((i) => sanitizeCell(rawCells?.[i], freshCell(i, c0)))];
  const layoutId = isLayoutId(raw.layoutId) && rawCells ? raw.layoutId : '1';
  const cellCount = layoutCellCount(layoutId);
  const rf = raw.focused;
  const focused =
    rawCells && typeof rf === 'number' && Number.isInteger(rf) && rf >= 0 && rf < cellCount
      ? rf
      : 0;
  // The top-level fields mirror the focused cell (they are what the rest of the app reads).
  const fc = cells[focused] as CellConfig;
  return {
    ...fc,
    layoutId,
    cells,
    focused,
    sync: sanitizeSync(raw.sync),
    splits: sanitizeSplits(raw.splits),
    presets: sanitizePresets(raw.presets),
    favouriteTimeframes: sanitizeFavourites(raw.favouriteTimeframes),
    theme: typeof raw.theme === 'string' && THEME_ID.test(raw.theme) ? raw.theme : 'dark',
    showVolume: bool('showVolume'),
    watchlist,
    sidebarTab:
      tab === null
        ? null
        : tab === 'watchlist' ||
            tab === 'signals' ||
            tab === 'objects' ||
            tab === 'data' ||
            tab === 'alerts'
          ? tab
          : d.sidebarTab,
    bottomOpen: bool('bottomOpen'),
    bottomTab:
      raw.bottomTab === 'strategy' || raw.bottomTab === 'editor' ? raw.bottomTab : 'signals',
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

export function drawingsKey(symbol: string): string {
  // Binance keeps the pre-sources key, so drawings made before data sources still load.
  return `openwick.drawings.${legacyStorageSymbol(symbol)}`;
}
