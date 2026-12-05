/** Walk-forward analysis: split the bars into rolling in-sample / out-of-sample windows. */
import type { BtStats } from './backtest';
import { rankResults, runGrid, type MetricDef } from './optimize';

export interface WfFold {
  fold: number;
  /** Half-open bar index ranges. */
  isStart: number;
  isEnd: number;
  oosStart: number;
  oosEnd: number;
}

export const MAX_FOLDS = 12;
export const MIN_WINDOW_BARS = 30;

/**
 * `folds` consecutive out-of-sample windows, each preceded by an in-sample window. `isPct` is the in-sample share
 * of one (IS + OOS) pair, so 70 means the training window is 70/30 = 2.33 times the test window. Rolling: both
 * windows slide by one OOS length per fold. Anchored: the in-sample window always starts at bar 0 and grows.
 * Returns an empty list when the windows would be shorter than `MIN_WINDOW_BARS`.
 */
export function walkForwardSplits(
  total: number,
  folds: number,
  isPct: number,
  anchored = false,
): WfFold[] {
  const k = Math.round(folds);
  if (!(total > 0) || k < 1 || k > MAX_FOLDS || !(isPct > 0 && isPct < 100)) return [];
  const ratio = isPct / (100 - isPct);
  const oosLen = Math.floor(total / (ratio + k));
  const isLen = Math.floor(ratio * oosLen);
  if (oosLen < MIN_WINDOW_BARS || isLen < MIN_WINDOW_BARS) return [];
  const out: WfFold[] = [];
  for (let f = 0; f < k; f++) {
    const oosStart = isLen + f * oosLen;
    out.push({
      fold: f + 1,
      isStart: anchored ? 0 : f * oosLen,
      isEnd: oosStart,
      oosStart,
      oosEnd: oosStart + oosLen,
    });
  }
  return out;
}

export interface WfFoldResult {
  fold: WfFold;
  params: Record<string, number> | null;
  isStats: BtStats | null;
  oosStats: BtStats | null;
  error?: string;
}

export interface WfSummary {
  folds: number;
  /** Folds that produced an OOS result. */
  evaluated: number;
  /** OOS returns chained fold after fold, in percent. */
  oosCompoundedPct: number;
  oosMeanReturnPct: number;
  isMeanReturnPct: number;
  /** Share of folds with a positive OOS return. */
  profitableFoldsPct: number;
  oosTrades: number;
  /** Mean OOS return / mean IS return (null when IS mean is not positive). */
  efficiency: number | null;
  worstOosDrawdownPct: number;
}

export function summarizeWalkForward(rs: readonly WfFoldResult[]): WfSummary {
  const ok = rs.filter((r) => r.oosStats);
  const oos = ok.map((r) => (r.oosStats as BtStats).netReturnPct);
  const iss = ok.filter((r) => r.isStats).map((r) => (r.isStats as BtStats).netReturnPct);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const compounded = (oos.reduce((p, r) => p * (1 + r / 100), 1) - 1) * 100;
  const isMean = mean(iss);
  return {
    folds: rs.length,
    evaluated: ok.length,
    oosCompoundedPct: ok.length ? compounded : 0,
    oosMeanReturnPct: mean(oos),
    isMeanReturnPct: isMean,
    profitableFoldsPct: ok.length ? (oos.filter((r) => r > 0).length / ok.length) * 100 : 0,
    oosTrades: ok.reduce((s, r) => s + (r.oosStats as BtStats).trades, 0),
    efficiency: isMean > 0 ? mean(oos) / isMean : null,
    worstOosDrawdownPct: ok.reduce(
      (m, r) => Math.max(m, (r.oosStats as BtStats).maxDrawdownPct),
      0,
    ),
  };
}

// ------------------------------------------------------------------ runner

/**
 * Optimise on each in-sample window, then run the winner on the following out-of-sample window.
 * `evaluate(from, to, params, startIndex)` runs the script over bars `[from, to)` and backtests from
 * `startIndex` (relative to `from`), so the script has its warm-up bars but only OOS trades count.
 */
export async function runWalkForward(a: {
  folds: readonly WfFold[];
  combos: readonly Record<string, number>[];
  metric: MetricDef;
  minTrades: number;
  evaluate(
    from: number,
    to: number,
    params: Record<string, number>,
    startIndex: number,
  ): Promise<BtStats | { error: string }>;
  onProgress?(done: number, total: number): void;
  signal?: AbortSignal;
}): Promise<{ results: WfFoldResult[]; cancelled: boolean }> {
  const results: WfFoldResult[] = [];
  const total = a.folds.length * (a.combos.length + 1);
  let done = 0;
  for (const fold of a.folds) {
    if (a.signal?.aborted) return { results, cancelled: true };
    const base = done;
    const grid = await runGrid({
      combos: a.combos,
      evaluate: (p) => a.evaluate(fold.isStart, fold.isEnd, p, 0),
      onProgress: (d) => a.onProgress?.(base + d, total),
      signal: a.signal,
    });
    if (grid.cancelled) return { results, cancelled: true };
    done += a.combos.length;
    const best = rankResults(grid.results, a.metric, a.minTrades)[0];
    const okBest = best && best.stats && best.stats.trades >= a.minTrades ? best : null;
    if (!okBest) {
      results.push({
        fold,
        params: null,
        isStats: null,
        oosStats: null,
        error: best?.error ?? `No combination reached ${a.minTrades} trades in-sample`,
      });
    } else {
      const oos = await a.evaluate(
        fold.isStart,
        fold.oosEnd,
        okBest.params,
        fold.oosStart - fold.isStart,
      );
      if (a.signal?.aborted) return { results, cancelled: true };
      results.push({
        fold,
        params: okBest.params,
        isStats: okBest.stats,
        oosStats: 'error' in oos ? null : oos,
        error: 'error' in oos ? oos.error : undefined,
      });
    }
    done += 1;
    a.onProgress?.(done, total);
  }
  return { results, cancelled: false };
}
