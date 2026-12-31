import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Candle, Marker } from '@openwick/chart';
import { backtest, type Backtest } from '@openwick/studio/analysis';
import {
  MAX_BARS,
  buildRunInput,
  getRuntime,
  type RunResult,
  type ScriptRuntime,
} from '../scripts/runtime';
import type { ScriptProblem } from '../scripts/files';
import { buildScriptStudies, scriptMarkers, type ComputedStudy } from '../studies/build';
import type { ScriptStudyConfig } from './workspace';

export interface ScriptRun {
  status: 'running' | 'ok' | 'error';
  /** `symbol|interval` the result belongs to. */
  ctx: string;
  key: string;
  /** Number of candles the run saw (replay: results for a longer or shorter history are stale). */
  bars?: number;
  result?: RunResult;
  /** The test of a strategy on these bars, with stops and targets. */
  test?: Backtest;
  error?: ScriptProblem;
}

export const RERUN_DEBOUNCE_MS = 200;

/**
 * Runs the scripts on the chart through the ScriptRuntime. Re-runs on symbol/interval change, on a changed
 * script/params and when a new bar opens (`barCount`), debounced. Never on every tick. The runtime (and so the
 * engine) is only touched once at least one script exists.
 */
export function useScripts(opts: {
  scripts: ScriptStudyConfig[];
  candlesRef: MutableRefObject<Candle[]>;
  symbol: string;
  timeframe: string;
  barCount: number;
  /** Time of the first bar: the plots move when older ones come. */
  start?: number;
  /** Changes when bars were filled in between: scripts have to run again. */
  filled?: number;
  ready: boolean;
  runtime?: ScriptRuntime;
}) {
  const { scripts, candlesRef, symbol, timeframe, barCount, ready } = opts;
  const [runs, setRuns] = useState<Record<string, ScriptRun>>({});
  const doneKeys = useRef(new Map<string, string>());
  const ctx = `${symbol}|${timeframe}`;
  // Visibility is a chart concern: it must not trigger a re-run.
  const runKey = useMemo(
    () => JSON.stringify(scripts.map((s) => [s.id, s.source, s.params, s.kind])),
    [scripts],
  );

  useEffect(() => {
    const live = new Set(scripts.map((s) => s.id));
    for (const id of [...doneKeys.current.keys()]) if (!live.has(id)) doneKeys.current.delete(id);
    setRuns((r) => {
      const stale = Object.keys(r).filter((id) => !live.has(id));
      if (!stale.length) return r;
      const next = { ...r };
      stale.forEach((id) => delete next[id]);
      return next;
    });
    if (!ready || scripts.length === 0) return;

    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      const candles = candlesRef.current;
      if (candles.length === 0) return;
      const runtime = opts.runtime ?? getRuntime();
      for (const s of scripts) {
        if (ctrl.signal.aborted) return;
        // A script sees the newest bars only, so older ones in front of them change nothing.
        const seen = [
          Math.min(candles.length, MAX_BARS),
          candles[candles.length - 1]?.time,
          opts.filled,
        ];
        const key = JSON.stringify([s.source, s.params, s.kind, ctx, seen]);
        if (doneKeys.current.get(s.id) === key) {
          setRuns((r) => {
            const run = r[s.id];
            return run && run.bars !== undefined && run.bars !== candles.length
              ? { ...r, [s.id]: { ...run, bars: candles.length } }
              : r;
          });
          continue;
        }
        setRuns((r) => ({
          ...r,
          [s.id]: {
            ...(r[s.id] ?? { ctx, key }),
            status: 'running',
            ctx: r[s.id]?.ctx ?? ctx,
            key,
          },
        }));
        try {
          const input = buildRunInput(candles, {
            symbol,
            interval: timeframe,
            kind: s.kind,
            params: s.params,
          });
          const result = await runtime.run(s.source, input, ctrl.signal);
          if (ctrl.signal.aborted) return;
          doneKeys.current.set(s.id, key);
          setRuns((r) => ({
            ...r,
            [s.id]: {
              status: result.error ? 'error' : 'ok',
              ctx,
              key,
              bars: candles.length,
              result,
              ...(result.stats && !result.error
                ? { test: backtest(result.signals, input.bars) }
                : {}),
              error: result.error,
            },
          }));
        } catch (e) {
          if (ctrl.signal.aborted || (e instanceof Error && e.name === 'AbortError')) return;
          doneKeys.current.set(s.id, key);
          setRuns((r) => ({
            ...r,
            [s.id]: {
              status: 'error',
              ctx,
              key,
              error: { message: e instanceof Error ? e.message : String(e), line: null },
            },
          }));
        }
      }
    }, RERUN_DEBOUNCE_MS);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
    // runKey stands in for `scripts` (visibility changes must not re-run).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey, ctx, barCount, opts.filled, ready, candlesRef, opts.runtime]);

  const { studies, markers } = useMemo(() => {
    const studies: ComputedStudy[] = [];
    const markers: Marker[] = [];
    const candles = candlesRef.current;
    for (const s of scripts) {
      const run = runs[s.id];
      const ok = run?.result && run.ctx === ctx && !run.result.error ? run.result : null;
      const suffix = ok ? '' : run?.status === 'error' ? ' (error)' : ' …';
      studies.push(...buildScriptStudies(s, ok, candles, suffix));
      if (ok && s.visible) markers.push(...scriptMarkers(s, ok));
    }
    return { studies, markers };
    // candles are mutated in place; results already carry their own timestamps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scripts, runs, ctx, opts.start]);

  return { runs, studies, markers, ctx };
}
