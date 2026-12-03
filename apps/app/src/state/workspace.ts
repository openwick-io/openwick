import type { ChartType, ScaleMode } from '@openwick/chart';
import { CHART_TYPES } from '@openwick/chart';
import { getIndicator, sanitizeParams, type IndicatorId, type Params } from '@openwick/indicators';
import { DEFAULT_WATCHLIST, TIMEFRAMES, type Timeframe } from '../data';

export type SidebarTab = 'watchlist' | 'signals' | 'objects' | 'data';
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

export interface Workspace {
  symbol: string;
  timeframe: Timeframe;
  chartType: ChartType;
  scaleMode: ScaleMode;
  theme: ThemeName;
  showVolume: boolean;
  studies: StudyConfig[];
  paneWeights: Record<string, number>;
  watchlist: string[];
  sidebarTab: SidebarTab | null;
  bottomOpen: boolean;
  bottomTab: 'signals' | 'strategy';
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

export function defaultWorkspace(): Workspace {
  return {
    symbol: 'BTCUSDT',
    timeframe: '1h',
    chartType: 'candles',
    scaleMode: 'linear',
    theme: 'dark',
    showVolume: true,
    studies: [makeStudy('ema', { length: 21, source: 'close' }), makeStudy('rsi')],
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
    paneWeights: weights,
    watchlist,
    sidebarTab:
      tab === null
        ? null
        : tab === 'watchlist' || tab === 'signals' || tab === 'objects' || tab === 'data'
          ? tab
          : d.sidebarTab,
    bottomOpen: bool('bottomOpen'),
    bottomTab: raw.bottomTab === 'strategy' ? 'strategy' : 'signals',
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
