/** Studio persistence (localStorage, same conventions as scripts/store.ts). Nothing leaves the device. */
import { readJson, writeJson } from '../lib/storage';
import type { ParamValue } from '../scripts/types';
import { DEFAULT_BT, type BtOptions, type FillMode, type SizeMode } from './backtest';
import { MAX_FILES, MAX_FILE_BYTES, PATH_RE, ENTRY, type Files } from './project';
import { METRICS, type ParamRange } from './optimize';
import { TEMPLATES } from './templates';

export const STUDIO_KEY = 'openwick.studio.v1';
export const MAX_PROJECTS = 40;

export interface StudioProject {
  id: string;
  name: string;
  files: Files;
  active: string;
  params: Record<string, ParamValue>;
  updatedAt: number;
}

export type BtSettings = Pick<
  BtOptions,
  | 'initialCapital'
  | 'feePct'
  | 'slippagePct'
  | 'sizeMode'
  | 'sizeValue'
  | 'fill'
  | 'useStops'
  | 'allowShort'
> & { maxBars: number };

export interface SweepSetting {
  enabled: boolean;
  from: number;
  to: number;
  step: number;
}

export interface OptimizeSettings {
  metric: string;
  minTrades: number;
  sweeps: Record<string, SweepSetting>;
}

export interface WalkForwardSettings {
  folds: number;
  isPct: number;
  anchored: boolean;
}

export interface StudioState {
  v: 1;
  projects: StudioProject[];
  activeId: string;
  settings: BtSettings;
  live: boolean;
  optimize: OptimizeSettings;
  wf: WalkForwardSettings;
}

export const DEFAULT_SETTINGS: BtSettings = {
  initialCapital: DEFAULT_BT.initialCapital,
  feePct: DEFAULT_BT.feePct,
  slippagePct: DEFAULT_BT.slippagePct,
  sizeMode: DEFAULT_BT.sizeMode,
  sizeValue: DEFAULT_BT.sizeValue,
  fill: DEFAULT_BT.fill,
  useStops: DEFAULT_BT.useStops,
  allowShort: DEFAULT_BT.allowShort,
  maxBars: 5000,
};

let counter = 0;
export function newProjectId(): string {
  counter = (counter + 1) % 1e6;
  return `p${Date.now().toString(36)}${counter.toString(36)}`;
}

export function projectFromTemplate(templateId: string): StudioProject {
  const t =
    TEMPLATES.find((x) => x.id === templateId) ?? (TEMPLATES[0] as (typeof TEMPLATES)[number]);
  return {
    id: newProjectId(),
    name: t.name,
    files: { ...t.files },
    active: ENTRY,
    params: {},
    updatedAt: Date.now(),
  };
}

export function defaultState(): StudioState {
  const p = projectFromTemplate('ema-cross');
  return {
    v: 1,
    projects: [p],
    activeId: p.id,
    settings: { ...DEFAULT_SETTINGS },
    live: true,
    optimize: { metric: 'netReturn', minTrades: 3, sweeps: {} },
    wf: { folds: 4, isPct: 70, anchored: false },
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown, d: number, lo = -Infinity, hi = Infinity): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T =>
  typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d;

function sanitizeProject(v: unknown): StudioProject | null {
  if (!isObj(v) || typeof v.id !== 'string' || !isObj(v.files)) return null;
  const files: Files = {};
  for (const [p, src] of Object.entries(v.files)) {
    if (typeof src !== 'string' || !PATH_RE.test(p) || src.length > MAX_FILE_BYTES) continue;
    if (Object.keys(files).length >= MAX_FILES) break;
    files[p] = src;
  }
  if (!(ENTRY in files)) return null;
  const params: Record<string, ParamValue> = {};
  if (isObj(v.params))
    for (const [k, x] of Object.entries(v.params))
      if (
        typeof x === 'number' ? Number.isFinite(x) : typeof x === 'boolean' || typeof x === 'string'
      )
        params[k.slice(0, 64)] = typeof x === 'string' ? x.slice(0, 200) : (x as ParamValue);
  return {
    id: v.id.slice(0, 64),
    name: String(v.name ?? 'Untitled').slice(0, 80) || 'Untitled',
    files,
    active: typeof v.active === 'string' && v.active in files ? v.active : ENTRY,
    params,
    updatedAt: num(v.updatedAt, 0),
  };
}

export function sanitizeStudio(raw: unknown): StudioState {
  const d = defaultState();
  if (!isObj(raw)) return d;
  const projects: StudioProject[] = [];
  if (Array.isArray(raw.projects))
    for (const p of raw.projects) {
      const sp = sanitizeProject(p);
      if (sp && !projects.some((x) => x.id === sp.id)) projects.push(sp);
      if (projects.length >= MAX_PROJECTS) break;
    }
  if (projects.length === 0) return d;
  const s = isObj(raw.settings) ? raw.settings : {};
  const o = isObj(raw.optimize) ? raw.optimize : {};
  const w = isObj(raw.wf) ? raw.wf : {};
  const sweeps: Record<string, SweepSetting> = {};
  if (isObj(o.sweeps))
    for (const [k, x] of Object.entries(o.sweeps)) {
      if (!isObj(x)) continue;
      sweeps[k.slice(0, 64)] = {
        enabled: x.enabled === true,
        from: num(x.from, 1),
        to: num(x.to, 10),
        step: num(x.step, 1, 1e-9),
      };
    }
  return {
    v: 1,
    projects,
    activeId:
      typeof raw.activeId === 'string' && projects.some((p) => p.id === raw.activeId)
        ? raw.activeId
        : (projects[0] as StudioProject).id,
    settings: {
      initialCapital: num(s.initialCapital, d.settings.initialCapital, 1, 1e12),
      feePct: num(s.feePct, d.settings.feePct, 0, 20),
      slippagePct: num(s.slippagePct, d.settings.slippagePct, 0, 20),
      sizeMode: oneOf<SizeMode>(s.sizeMode, ['percent', 'cash', 'units'], 'percent'),
      sizeValue: num(s.sizeValue, d.settings.sizeValue, 0, 1e12),
      fill: oneOf<FillMode>(s.fill, ['close', 'nextOpen'], 'nextOpen'),
      useStops: typeof s.useStops === 'boolean' ? s.useStops : d.settings.useStops,
      allowShort: typeof s.allowShort === 'boolean' ? s.allowShort : d.settings.allowShort,
      maxBars: Math.round(num(s.maxBars, d.settings.maxBars, 50, 5000)),
    },
    live: typeof raw.live === 'boolean' ? raw.live : true,
    optimize: {
      metric: oneOf(
        o.metric,
        METRICS.map((m) => m.id),
        'netReturn',
      ),
      minTrades: Math.round(num(o.minTrades, 3, 0, 1000)),
      sweeps,
    },
    wf: {
      folds: Math.round(num(w.folds, 4, 1, 12)),
      isPct: num(w.isPct, 70, 10, 90),
      anchored: w.anchored === true,
    },
  };
}

export function loadStudio(): StudioState {
  return sanitizeStudio(readJson<unknown>(STUDIO_KEY));
}

export function saveStudio(s: StudioState): void {
  writeJson(STUDIO_KEY, s);
}

export const rangeOf = (name: string, type: 'int' | 'float', s: SweepSetting): ParamRange => ({
  name,
  type,
  from: s.from,
  to: s.to,
  step: s.step,
});
