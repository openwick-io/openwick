import {
  lowerBound,
  padFront,
  type Candle,
  type Marker,
  type PlotSpec,
  type Precision,
  type StudySpec,
} from '@openwick/chart';
import { getIndicator, studyTitle, type IndicatorDef } from '@openwick/indicators';
import type { ScriptStudyConfig, StudyConfig } from '../state/workspace';
import type { RunResult } from '../market/types';
import { withAlpha } from '../lib/color';

export interface StudyOutput {
  key: string;
  label: string;
  color: string;
  values: ArrayLike<number>;
}

/** A study as the UI sees it: chart spec + what the legend/data window need. */
export interface ComputedStudy {
  id: string;
  title: string;
  pane: 'price' | 'own';
  visible: boolean;
  precision: Precision;
  outputs: StudyOutput[];
  spec: StudySpec;
  /** Built-in indicator config (null for marketplace overlays). */
  config: StudyConfig | null;
  /** Marketplace listing id for overlays. */
  listingId?: string;
  /** Script study id (library / user scripts). */
  scriptId?: string;
}

/**
 * Indicator outputs by study id. An entry is reused while the study's type and params and the data
 * revision are unchanged, so hiding, recolouring or adding another study doesn't recompute it.
 */
export interface CachedStudy {
  sig: string;
  rev: string;
  /** The market and interval, and the first bar the values belong to. */
  ctx: string;
  first: number;
  values: Record<string, Float64Array>;
}
export type IndicatorCache = Map<string, CachedStudy>;

export const studySig = (cfg: Pick<StudyConfig, 'type' | 'params'>): string =>
  `${cfg.type}|${JSON.stringify(cfg.params)}`;

/** What is known already, moved to where its bars are now. Nothing for another market or other settings. */
function lastValues(
  hit: CachedStudy | undefined,
  sig: string,
  ctx: string,
  candles: readonly Candle[],
): Record<string, Float64Array> {
  if (!hit || hit.sig !== sig || hit.ctx !== ctx) return {};
  const by = lowerBound(candles, hit.first);
  if (candles[by]?.time !== hit.first) return {};
  if (by > 0) {
    hit.values = Object.fromEntries(
      Object.entries(hit.values).map(([k, v]) => [k, padFront(v, by)]),
    );
    hit.first = (candles[0] as Candle).time;
  }
  return hit.values;
}

export function buildIndicatorStudy(
  cfg: StudyConfig,
  candles: readonly Candle[],
  cache?: IndicatorCache,
  /** Identifies the data the candles hold (bump it whenever they change). */
  rev = '',
  /** Market and interval. */
  ctx = '',
  /** Do not calculate: show what is known, and call this when that is not up to date. */
  later?: () => void,
): ComputedStudy | null {
  const def: IndicatorDef | undefined = getIndicator(cfg.type);
  if (!def) return null;
  const sig = studySig(cfg);
  let values: Record<string, Float64Array>;
  const hit = cache?.get(cfg.id);
  if (hit && hit.sig === sig && hit.rev === rev) values = hit.values;
  else if (later) {
    values = lastValues(hit, sig, ctx, candles);
    later();
  } else {
    values = def.compute(candles, cfg.params);
    cache?.set(cfg.id, { sig, rev, ctx, first: candles[0]?.time ?? 0, values });
  }
  const plots: PlotSpec[] = def.outputs.map((o) => ({
    key: o.key,
    label: o.label,
    kind: o.style,
    values: values[o.key] ?? new Float64Array(candles.length).fill(NaN),
    color: cfg.colors[o.key] ?? o.color,
    colorNeg: o.colorNeg,
    lineWidth: o.lineWidth,
  }));
  const first = plots.find((p) => p.kind === 'line') ?? plots[0];
  let fill: StudySpec['fill'];
  if (def.fill?.between === 'outputs') {
    const a = plots.find((p) => p.key === (def.fill as { a: string }).a);
    fill = { a: def.fill.a, b: def.fill.b, color: withAlpha(a?.color ?? '#4f8cff', 0.08) };
  } else if (def.fill?.between === 'hlines') {
    fill = { hlines: true, color: withAlpha(first?.color ?? '#c084fc', 0.07) };
  }
  const pane = def.pane === 'price' ? 'price' : 'own';
  const title = studyTitle(def, cfg.params);
  const spec: StudySpec = {
    id: cfg.id,
    title,
    pane,
    visible: cfg.visible,
    plots,
    hlines: def.hlines?.map((h) => ({ value: h.value, color: '#6b7488', label: h.label })),
    fill,
    range: def.range,
    precision: def.precision,
    ...(def.profile && {
      profile: {
        rows: Number(cfg.params.rows),
        share: Number(cfg.params.area) / 100,
        width: Number(cfg.params.width) / 100,
      },
    }),
  };
  return {
    id: cfg.id,
    title,
    pane,
    visible: cfg.visible,
    precision: def.precision,
    outputs: plots.map((p) => ({ key: p.key, label: p.label, color: p.color, values: p.values })),
    spec,
    config: cfg,
  };
}

/** Map `[time, value]` points onto candle indices (exact bar time match). */
export function alignPoints(
  candles: readonly Candle[],
  points: readonly (readonly [number, number | null])[],
): Float64Array {
  const out = new Float64Array(candles.length).fill(NaN);
  if (!candles.length) return out;
  // Both are sorted by time, so one walk along the bars finds them all.
  let i = 0;
  for (const [t, v] of points) {
    if (i >= candles.length || (candles[i] as Candle).time > t) i = lowerBound(candles, t);
    while (i < candles.length && (candles[i] as Candle).time < t) i++;
    if (candles[i]?.time === t && v !== null && Number.isFinite(v)) out[i] = v;
  }
  return out;
}

/** Plot/hline/marker output of one script run on the chart. */
export function buildScriptStudies(
  cfg: ScriptStudyConfig,
  rr: RunResult | null,
  candles: readonly Candle[],
  suffix = '',
): ComputedStudy[] {
  const out: ComputedStudy[] = [];
  const palette = ['#4f8cff', '#f5a524', '#a78bfa', '#3ddc97', '#ff5d6c'];
  let n = 0;
  for (const pane of ['price', 'new'] as const) {
    const plots = rr?.plots.filter((p) => p.pane === pane) ?? [];
    const hlines = rr?.hlines.filter((h) => h.pane === pane) ?? [];
    if (!plots.length && !hlines.length) continue;
    const id = `sc:${cfg.id}:${pane}`;
    const specPlots: PlotSpec[] = plots.map((p, i) => ({
      key: `p${i}`,
      label: p.name,
      kind: 'line',
      values: alignPoints(candles, p.points),
      color: p.color || (palette[n++ % palette.length] as string),
      lineWidth: 1.5,
    }));
    const precision: Precision = pane === 'price' ? 'price' : 2;
    const spec: StudySpec = {
      id,
      title: cfg.name + suffix,
      pane: pane === 'price' ? 'price' : 'own',
      visible: cfg.visible,
      plots: specPlots,
      hlines: hlines.map((h) => ({ value: h.value, color: h.color || '#6b7488', label: h.name })),
      precision,
    };
    out.push({
      id,
      title: cfg.name + suffix,
      pane: spec.pane,
      visible: cfg.visible,
      precision,
      outputs: specPlots.map((p) => ({
        key: p.key,
        label: p.label,
        color: p.color,
        values: p.values,
      })),
      spec,
      config: null,
      scriptId: cfg.id,
    });
  }
  if (!out.length) {
    // Nothing to draw (still running, failed, or no plots): keep a legend row so it can be removed.
    const id = `sc:${cfg.id}:price`;
    const spec: StudySpec = {
      id,
      title: cfg.name + suffix,
      pane: 'price',
      visible: cfg.visible,
      plots: [],
      precision: 'price',
    };
    out.push({
      id,
      title: cfg.name + suffix,
      pane: 'price',
      visible: cfg.visible,
      precision: 'price',
      outputs: [],
      spec,
      config: null,
      scriptId: cfg.id,
    });
  }
  return out;
}

export function scriptMarkers(cfg: ScriptStudyConfig, rr: RunResult): Marker[] {
  return rr.signals.map((s, i) => ({
    id: `${cfg.id}-${i}`,
    time: s.bar_time,
    side: s.side,
    price: s.price,
    stop: s.stop_loss,
    target: s.take_profit,
    label: cfg.name,
    text: s.note || undefined,
  }));
}

/** Turn a marketplace indicator `RunResult` into a price-pane study and/or a separate pane. */
export function buildMarketStudies(
  listing: { id: string; title: string },
  rr: RunResult,
  candles: readonly Candle[],
): ComputedStudy[] {
  const out: ComputedStudy[] = [];
  for (const pane of ['price', 'new'] as const) {
    const plots = rr.plots.filter((p) => p.pane === pane);
    const hlines = rr.hlines.filter((h) => h.pane === pane);
    if (!plots.length && !hlines.length) continue;
    const id = `mk:${listing.id}:${pane}`;
    const specPlots: PlotSpec[] = plots.map((p, i) => ({
      key: `p${i}`,
      label: p.name,
      kind: 'line',
      values: alignPoints(candles, p.points),
      color: p.color || '#c084fc',
      lineWidth: 1.5,
    }));
    const precision: Precision = pane === 'price' ? 'price' : 2;
    const spec: StudySpec = {
      id,
      title: listing.title,
      pane: pane === 'price' ? 'price' : 'own',
      visible: true,
      plots: specPlots,
      hlines: hlines.map((h) => ({ value: h.value, color: h.color || '#6b7488', label: h.name })),
      precision,
    };
    out.push({
      id,
      title: listing.title,
      pane: spec.pane,
      visible: true,
      precision,
      outputs: specPlots.map((p) => ({
        key: p.key,
        label: p.label,
        color: p.color,
        values: p.values,
      })),
      spec,
      config: null,
      listingId: listing.id,
    });
  }
  return out;
}
