import type { Candle, PlotSpec, Precision, StudySpec } from '@openwick/chart';
import { getIndicator, studyTitle, type IndicatorDef } from '@openwick/indicators';
import type { StudyConfig } from '../state/workspace';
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
}

export function buildIndicatorStudy(
  cfg: StudyConfig,
  candles: readonly Candle[],
): ComputedStudy | null {
  const def: IndicatorDef | undefined = getIndicator(cfg.type);
  if (!def) return null;
  const values = def.compute(candles, cfg.params);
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
  const index = new Map<number, number>();
  for (let i = 0; i < candles.length; i++) index.set((candles[i] as Candle).time, i);
  for (const [t, v] of points) {
    const i = index.get(t);
    if (i !== undefined && v !== null && Number.isFinite(v)) out[i] = v;
  }
  return out;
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
