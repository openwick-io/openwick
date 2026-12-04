import type { ChartType, ScaleMode } from '@openwick/chart';
import { CHART_TYPES } from '@openwick/chart';
import { getIndicator, sanitizeParams, type IndicatorId, type Params } from '@openwick/indicators';
import { coerceParams } from '../scripts/params';
import type { ParamDef, ParamValue, ScriptKind } from '../scripts/types';
import { DEFAULT_WATCHLIST, TIMEFRAMES, type Timeframe } from '../data';

export type SidebarTab = 'watchlist' | 'signals' | 'objects' | 'data';
export type BottomTab = 'signals' | 'strategy' | 'editor';
export type ThemeName = 'dark' | 'light';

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

export interface Workspace {
  symbol: string;
  timeframe: Timeframe;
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

export function defaultWorkspace(): Workspace {
  return {
    symbol: 'BTCUSDT',
    timeframe: '1h',
    chartType: 'candles',
    scaleMode: 'linear',
    theme: 'dark',
    showVolume: true,
    studies: [makeStudy('ema', { length: 21, source: 'close' }), makeStudy('rsi')],
    scripts: [],
    paneWeights: {},
    watchlist: [...DEFAULT_WATCHLIST],
    sidebarTab: 'watchlist',
    bottomOpen: true,
    bottomTab: 'signals',
    magnet: false,
    stayInDrawing: true,
    drawingsLocked: false,
    drawingsHidden: false,
    marketOverlays: {},
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Validate a persisted (untrusted) workspace, falling back to defaults field by field. */
export function sanitizeWorkspace(raw: unknown): Workspace {
  const d = defaultWorkspace();
  if (!isObj(raw)) return d;
  const str = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string) : undefined);
  const bool = (k: keyof Workspace) =>
    typeof raw[k] === 'boolean' ? (raw[k] as boolean) : (d[k] as boolean);
  const symbol = str('symbol')?.toUpperCase();
  const tf = str('timeframe') as Timeframe | undefined;
  const ct = str('chartType') as ChartType | undefined;
  const sm = str('scaleMode') as ScaleMode | undefined;
  const tab = raw.sidebarTab;
  const studies: StudyConfig[] = [];
  if (Array.isArray(raw.studies)) {
    for (const s of raw.studies) {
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
  }
  const weights: Record<string, number> = {};
  if (isObj(raw.paneWeights))
    for (const [k, v] of Object.entries(raw.paneWeights))
      if (typeof v === 'number' && v > 0 && Number.isFinite(v)) weights[k] = v;
  const overlays: Record<string, boolean> = {};
  if (isObj(raw.marketOverlays))
    for (const [k, v] of Object.entries(raw.marketOverlays))
      if (typeof v === 'boolean') overlays[k] = v;
  const watchlist = Array.isArray(raw.watchlist)
    ? raw.watchlist
        .filter((s): s is string => typeof s === 'string' && SYMBOL_RE.test(s))
        .slice(0, 100)
    : d.watchlist;
  return {
    symbol: symbol && SYMBOL_RE.test(symbol) ? symbol : d.symbol,
    timeframe: tf && TIMEFRAMES.includes(tf) ? tf : d.timeframe,
    chartType: ct && CHART_TYPES.includes(ct) ? ct : d.chartType,
    scaleMode: sm === 'log' || sm === 'percent' || sm === 'linear' ? sm : d.scaleMode,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    showVolume: bool('showVolume'),
    studies: Array.isArray(raw.studies) ? studies : d.studies,
    scripts: sanitizeScriptStudies(raw.scripts),
    paneWeights: weights,
    watchlist,
    sidebarTab:
      tab === null
        ? null
        : tab === 'watchlist' || tab === 'signals' || tab === 'objects' || tab === 'data'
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
  const sym = q.get('symbol')?.toUpperCase();
  if (sym && SYMBOL_RE.test(sym)) out.symbol = sym;
  const tf = q.get('tf') as Timeframe | null;
  if (tf && TIMEFRAMES.includes(tf)) out.timeframe = tf;
  return out;
}

export function drawingsKey(symbol: string): string {
  return `openwick.drawings.${symbol}`;
}
