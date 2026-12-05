/** Parameter optimisation: grid generation, metrics, ranking and the (engine-agnostic) grid runner. */
import type { BtStats } from './backtest';
import type { ParamDef, ParamValue } from '../scripts/types';

export interface ParamRange {
  name: string;
  type: 'int' | 'float';
  from: number;
  to: number;
  step: number;
}

/** Hard cap on grid size (keeps the UI honest and the run time bounded). */
export const MAX_GRID = 2000;
export const MAX_SWEEP_PARAMS = 3;

const decimals = (x: number) => {
  const s = String(x);
  const e = /e-(\d+)$/.exec(s);
  if (e) return Number(e[1]);
  const i = s.indexOf('.');
  return i === -1 ? 0 : s.length - i - 1;
};

/** Values `from, from+step, ...` up to and including `to` (inclusive within rounding). Empty if invalid. */
export function rangeValues(r: Pick<ParamRange, 'type' | 'from' | 'to' | 'step'>): number[] {
  const { from, to } = r;
  const step = r.type === 'int' ? Math.max(1, Math.round(r.step)) : r.step;
  if (![from, to, step].every(Number.isFinite) || step <= 0 || to < from) return [];
  const dec = Math.max(decimals(step), decimals(from));
  const out: number[] = [];
  const count = Math.floor((to - from) / step + 1e-9) + 1;
  for (let k = 0; k < Math.min(count, MAX_GRID + 1); k++) {
    const v = from + k * step;
    out.push(r.type === 'int' ? Math.round(v) : Number(v.toFixed(dec)));
  }
  return out;
}

export function gridSize(ranges: readonly ParamRange[]): number {
  if (ranges.length === 0) return 0;
  return ranges.reduce((n, r) => n * rangeValues(r).length, 1);
}

/** Cartesian product of the ranges, first range varying slowest. Throws when it exceeds `MAX_GRID`. */
export function generateGrid(ranges: readonly ParamRange[]): Record<string, number>[] {
  if (ranges.length === 0) return [];
  if (ranges.length > MAX_SWEEP_PARAMS) throw new Error(`At most ${MAX_SWEEP_PARAMS} parameters`);
  const lists = ranges.map(rangeValues);
  const size = lists.reduce((n, l) => n * l.length, 1);
  if (size > MAX_GRID) throw new Error(`Grid has ${size} combinations (max ${MAX_GRID})`);
  let combos: Record<string, number>[] = [{}];
  ranges.forEach((r, k) => {
    const next: Record<string, number>[] = [];
    for (const c of combos) for (const v of lists[k] as number[]) next.push({ ...c, [r.name]: v });
    combos = next;
  });
  return size === 0 ? [] : combos;
}

/** A sensible starting range around a numeric default (50 % to 200 %, about 8 steps). */
export function defaultRange(def: ParamDef): ParamRange | null {
  if (def.type !== 'int' && def.type !== 'float') return null;
  const d = def.default as number;
  if (def.type === 'int') {
    const from = Math.max(1, Math.round(d * 0.5));
    const to = Math.max(from + 1, Math.round(d * 2));
    return {
      name: def.name,
      type: 'int',
      from,
      to,
      step: Math.max(1, Math.round((to - from) / 8)),
    };
  }
  const base = d === 0 ? 1 : Math.abs(d);
  const from = Number((base * 0.5).toPrecision(3));
  const to = Number((base * 2).toPrecision(3));
  return {
    name: def.name,
    type: 'float',
    from,
    to,
    step: Number(((to - from) / 8).toPrecision(2)),
  };
}

// ------------------------------------------------------------------ metrics

export interface MetricDef {
  id: MetricId;
  label: string;
  /** `false` when lower is better (drawdown). */
  higherIsBetter: boolean;
  get(s: BtStats): number | null;
  fmt(v: number): string;
}
export type MetricId =
  'netReturn' | 'sharpe' | 'profitFactor' | 'maxDrawdown' | 'winRate' | 'avgTrade' | 'calmar';

const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '∞');

export const METRICS: MetricDef[] = [
  {
    id: 'netReturn',
    label: 'Net return %',
    higherIsBetter: true,
    get: (s) => s.netReturnPct,
    fmt: f2,
  },
  { id: 'sharpe', label: 'Sharpe', higherIsBetter: true, get: (s) => s.sharpe, fmt: f2 },
  {
    id: 'profitFactor',
    label: 'Profit factor',
    higherIsBetter: true,
    get: (s) => s.profitFactor,
    fmt: f2,
  },
  {
    id: 'maxDrawdown',
    label: 'Max drawdown %',
    higherIsBetter: false,
    get: (s) => s.maxDrawdownPct,
    fmt: f2,
  },
  { id: 'winRate', label: 'Win rate %', higherIsBetter: true, get: (s) => s.winRatePct, fmt: f2 },
  {
    id: 'avgTrade',
    label: 'Avg trade %',
    higherIsBetter: true,
    get: (s) => s.avgTradePct,
    fmt: f2,
  },
  {
    id: 'calmar',
    label: 'Return / drawdown',
    higherIsBetter: true,
    get: (s) =>
      s.maxDrawdownPct > 0
        ? s.netReturnPct / s.maxDrawdownPct
        : s.netReturnPct > 0
          ? Infinity
          : null,
    fmt: f2,
  },
];

export const metricById = (id: string): MetricDef =>
  METRICS.find((m) => m.id === id) ?? (METRICS[0] as MetricDef);

export interface GridResult {
  params: Record<string, number>;
  stats: BtStats | null;
  /** Set when the script failed for this combination. */
  error?: string;
}

/** Sort best-first by a metric; failed runs, missing metrics and runs below `minTrades` go last. */
export function rankResults(
  results: readonly GridResult[],
  metric: MetricDef,
  minTrades = 0,
): GridResult[] {
  const score = (r: GridResult): number | null => {
    if (!r.stats || r.stats.trades < minTrades) return null;
    const v = metric.get(r.stats);
    return v === null || Number.isNaN(v) ? null : v;
  };
  return [...results].sort((a, b) => {
    const x = score(a);
    const y = score(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return metric.higherIsBetter ? y - x : x - y;
  });
}

/** Colour intensity 0..1 of a value within `[min, max]`, flipped for lower-is-better metrics. */
export function heat(v: number, min: number, max: number, higherIsBetter: boolean): number {
  if (!Number.isFinite(v)) return higherIsBetter ? 1 : 0;
  if (max <= min) return 0.5;
  const t = Math.min(1, Math.max(0, (v - min) / (max - min)));
  return higherIsBetter ? t : 1 - t;
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'AbortError';
  }
}

/**
 * Evaluate every combination sequentially through `evaluate` (which does the engine run + backtest, typically in
 * a worker), reporting progress and honouring cancellation between combinations. Resolves with the results done
 * so far when cancelled.
 */
export async function runGrid(a: {
  combos: readonly Record<string, number>[];
  evaluate(params: Record<string, number>): Promise<BtStats | { error: string }>;
  onProgress?(done: number, total: number): void;
  signal?: AbortSignal;
}): Promise<{ results: GridResult[]; cancelled: boolean }> {
  const results: GridResult[] = [];
  for (let k = 0; k < a.combos.length; k++) {
    if (a.signal?.aborted) return { results, cancelled: true };
    const params = a.combos[k] as Record<string, number>;
    try {
      const r = await a.evaluate(params);
      if (a.signal?.aborted) return { results, cancelled: true };
      results.push('error' in r ? { params, stats: null, error: r.error } : { params, stats: r });
    } catch (e) {
      if (a.signal?.aborted) return { results, cancelled: true };
      results.push({ params, stats: null, error: e instanceof Error ? e.message : String(e) });
    }
    a.onProgress?.(k + 1, a.combos.length);
  }
  return { results, cancelled: false };
}

/** Merge a combination into the full parameter set. */
export function applyCombo(
  base: Record<string, ParamValue>,
  combo: Record<string, number>,
): Record<string, ParamValue> {
  return { ...base, ...combo };
}
