/** Glue between the Studio, the engine and the backtester (no React). */
import type { Candle } from '@openwick/chart';
import type { RunInput, RunResult } from '@openwick/engine';
import type { ParamValue } from '../scripts/types';
import {
  backtest,
  indexSignals,
  type BtBar,
  type BtOptions,
  type BtResult,
  type BtStats,
} from './backtest';
import type { StudioEngine } from './engine';
import type { Files } from './project';

export interface MarketSlice {
  candles: readonly Candle[];
  symbol: string;
  interval: string;
}

export const toBars = (candles: readonly Candle[]): BtBar[] =>
  candles.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));

export function toRunInput(
  candles: readonly Candle[],
  meta: { symbol: string; interval: string },
  params: Record<string, ParamValue>,
): RunInput {
  return {
    bars: candles.map((c) => ({
      t: c.time,
      o: c.open,
      h: c.high,
      l: c.low,
      c: c.close,
      v: c.volume,
    })),
    symbol: meta.symbol,
    interval: meta.interval,
    kind: 'strategy',
    params,
  };
}

export interface RunOutcome {
  run: RunResult;
  bt: BtResult | null;
}

/** Run the project over `candles` and backtest the signals. `bt` is null when the script failed. */
export async function runAndBacktest(
  engine: StudioEngine,
  files: Files,
  candles: readonly Candle[],
  meta: { symbol: string; interval: string },
  params: Record<string, ParamValue>,
  bt: Partial<BtOptions>,
  signal?: AbortSignal,
): Promise<RunOutcome> {
  const run = await engine.run(files, toRunInput(candles, meta, params), signal);
  if (run.error) return { run, bt: null };
  const bars = toBars(candles);
  return { run, bt: backtest(bars, indexSignals(run.signals, bars), bt) };
}

/** Stats only, for optimisation loops. */
export async function evaluateStats(
  engine: StudioEngine,
  files: Files,
  candles: readonly Candle[],
  meta: { symbol: string; interval: string },
  params: Record<string, ParamValue>,
  bt: Partial<BtOptions>,
  signal?: AbortSignal,
): Promise<BtStats | { error: string }> {
  const r = await runAndBacktest(engine, files, candles, meta, params, bt, signal);
  if (!r.bt) return { error: r.run.error?.message ?? 'Script failed' };
  return r.bt.stats;
}

/** Bars per year from an interval in ms (24/7 markets). */
export const barsPerYear = (intervalMs: number): number =>
  intervalMs > 0 ? (365.25 * 86_400_000) / intervalMs : 365.25 * 24;
