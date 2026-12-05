import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Candle } from '@openwick/chart';
import { TIMEFRAME_MS, isTimeframe } from '../data';
import { coerceParams } from '../scripts/params';
import type { ParamValue } from '../scripts/types';
import type { BtOptions, BtResult } from './backtest';
import { getStudioEngine, type StudioEngine } from './engine';
import { generateGrid, metricById, runGrid, type GridResult, type ParamRange } from './optimize';
import {
  ENTRY,
  projectParams,
  sortedPaths,
  toDiagnostic,
  validatePath,
  type Diagnostic,
  type Files,
} from './project';
import { barsPerYear, evaluateStats, runAndBacktest, type RunOutcome } from './runner';
import {
  loadStudio,
  newProjectId,
  projectFromTemplate,
  rangeOf,
  saveStudio,
  type BtSettings,
  type OptimizeSettings,
  type StudioProject,
  type StudioState,
  type WalkForwardSettings,
} from './store';
import {
  MAX_FOLDS,
  runWalkForward,
  summarizeWalkForward,
  walkForwardSplits,
  type WfFoldResult,
  type WfSummary,
} from './walkforward';

export interface RunState {
  status: 'idle' | 'running' | 'ok' | 'error';
  outcome?: RunOutcome;
  error?: Diagnostic | { message: string };
  bars: number;
  symbol: string;
  interval: string;
  ms: number;
  /** Bars the run used, as time of first/last. */
  from?: number;
  to?: number;
}

export interface OptState {
  status: 'idle' | 'running' | 'done' | 'cancelled' | 'error';
  done: number;
  total: number;
  results: GridResult[];
  names: string[];
  message?: string;
  ms: number;
}

export interface WfState {
  status: 'idle' | 'running' | 'done' | 'cancelled' | 'error';
  done: number;
  total: number;
  results: WfFoldResult[];
  summary: WfSummary | null;
  names: string[];
  message?: string;
  ms: number;
}

const IDLE_RUN: RunState = { status: 'idle', bars: 0, symbol: '', interval: '', ms: 0 };
const IDLE_OPT: OptState = { status: 'idle', done: 0, total: 0, results: [], names: [], ms: 0 };
const IDLE_WF: WfState = {
  status: 'idle',
  done: 0,
  total: 0,
  results: [],
  summary: null,
  names: [],
  ms: 0,
};

export const LIVE_DEBOUNCE_MS = 350;
export const COMPILE_DEBOUNCE_MS = 300;

/** All Studio state and actions. Pure UI-free logic lives in the other studio/* modules. */
export function useStudio(opts: {
  candlesRef: MutableRefObject<Candle[]>;
  symbol: string;
  timeframe: string;
  ready: boolean;
  /** Bumps when new bars arrive (not used to re-run; shown as stale). */
  barCount: number;
  engine?: StudioEngine;
}) {
  const { candlesRef, symbol, timeframe, ready } = opts;
  const engine = opts.engine ?? getStudioEngine();
  const [state, setStateRaw] = useState<StudioState>(loadStudio);
  const setState = useCallback(
    (f: (s: StudioState) => StudioState) => setStateRaw((s) => f(s)),
    [],
  );

  useEffect(() => {
    const t = setTimeout(() => saveStudio(state), 300);
    return () => clearTimeout(t);
  }, [state]);

  const project = (state.projects.find((p) => p.id === state.activeId) ??
    state.projects[0]) as StudioProject;
  const defs = useMemo(() => projectParams(project.files), [project.files]);
  const params = useMemo(() => coerceParams(defs, project.params), [defs, project.params]);

  // ---------------------------------------------------------------- project actions
  const patchProject = useCallback(
    (patch: Partial<StudioProject>) =>
      setState((s) => ({
        ...s,
        projects: s.projects.map((p) =>
          p.id === s.activeId ? { ...p, ...patch, updatedAt: Date.now() } : p,
        ),
      })),
    [setState],
  );
  const setSource = useCallback(
    (path: string, src: string) =>
      setState((s) => ({
        ...s,
        projects: s.projects.map((p) =>
          p.id === s.activeId
            ? { ...p, files: { ...p.files, [path]: src }, updatedAt: Date.now() }
            : p,
        ),
      })),
    [setState],
  );
  const setActiveFile = useCallback((active: string) => patchProject({ active }), [patchProject]);
  const addFile = useCallback(
    (path: string): string | null => {
      const err = validatePath(path, project.files);
      if (err) return err;
      patchProject({
        files: { ...project.files, [path]: `# ${path}\n` },
        active: path,
      });
      return null;
    },
    [patchProject, project.files],
  );
  const deleteFile = useCallback(
    (path: string) => {
      if (path === ENTRY || !(path in project.files)) return;
      const files = { ...project.files };
      delete files[path];
      patchProject({ files, active: project.active === path ? ENTRY : project.active });
    },
    [patchProject, project.active, project.files],
  );
  const setParam = useCallback(
    (name: string, v: ParamValue) => patchProject({ params: { ...project.params, [name]: v } }),
    [patchProject, project.params],
  );
  const setParams = useCallback(
    (p: Record<string, ParamValue>) => patchProject({ params: { ...project.params, ...p } }),
    [patchProject, project.params],
  );
  const resetParams = useCallback(() => patchProject({ params: {} }), [patchProject]);
  const rename = useCallback(
    (name: string) => patchProject({ name: name.slice(0, 80) }),
    [patchProject],
  );

  const newFromTemplate = useCallback(
    (templateId: string) => {
      const p = projectFromTemplate(templateId);
      setState((s) => ({ ...s, projects: [p, ...s.projects].slice(0, 40), activeId: p.id }));
    },
    [setState],
  );
  const newBlank = useCallback(() => {
    const p: StudioProject = {
      id: newProjectId(),
      name: 'Untitled strategy',
      files: {
        [ENTRY]:
          '# kind: strategy\nfast = ema(close, param("fast", 10))\nslow = ema(close, param("slow", 30))\nup = crossover(fast, slow)\ndn = crossunder(fast, slow)\nfor i in range(len(close)):\n    if up[i]:\n        signal(i, "buy")\n    if dn[i]:\n        signal(i, "close")\nplot("Fast", fast)\nplot("Slow", slow, color="#f5a524")\n',
      },
      active: ENTRY,
      params: {},
      updatedAt: Date.now(),
    };
    setState((s) => ({ ...s, projects: [p, ...s.projects].slice(0, 40), activeId: p.id }));
  }, [setState]);
  const selectProject = useCallback(
    (id: string) =>
      setState((s) => (s.projects.some((p) => p.id === id) ? { ...s, activeId: id } : s)),
    [setState],
  );
  const deleteProject = useCallback(
    () =>
      setState((s) => {
        const projects = s.projects.filter((p) => p.id !== s.activeId);
        if (projects.length === 0) {
          const p = projectFromTemplate('ema-cross');
          return { ...s, projects: [p], activeId: p.id };
        }
        return { ...s, projects, activeId: (projects[0] as StudioProject).id };
      }),
    [setState],
  );
  const setSettings = useCallback(
    (patch: Partial<BtSettings>) =>
      setState((s) => ({ ...s, settings: { ...s.settings, ...patch } })),
    [setState],
  );
  const setLive = useCallback((live: boolean) => setState((s) => ({ ...s, live })), [setState]);
  const setOptimize = useCallback(
    (patch: Partial<OptimizeSettings>) =>
      setState((s) => ({ ...s, optimize: { ...s.optimize, ...patch } })),
    [setState],
  );
  const setWf = useCallback(
    (patch: Partial<WalkForwardSettings>) => setState((s) => ({ ...s, wf: { ...s.wf, ...patch } })),
    [setState],
  );

  // ---------------------------------------------------------------- diagnostics
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      engine
        .compile(project.files)
        .then((r) => {
          if (live) setDiagnostics(r.ok ? [] : [toDiagnostic(r.error, project.files)]);
        })
        .catch(() => live && setDiagnostics([]));
    }, COMPILE_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [engine, project.files]);

  // ---------------------------------------------------------------- run
  const btOptions = useMemo((): Partial<BtOptions> => {
    const s = state.settings;
    const ms = isTimeframe(timeframe) ? TIMEFRAME_MS[timeframe] : 3_600_000;
    return {
      initialCapital: s.initialCapital,
      feePct: s.feePct,
      slippagePct: s.slippagePct,
      sizeMode: s.sizeMode,
      sizeValue: s.sizeValue,
      fill: s.fill,
      useStops: s.useStops,
      allowShort: s.allowShort,
      barsPerYear: barsPerYear(ms),
    };
  }, [state.settings, timeframe]);

  const [run, setRun] = useState<RunState>(IDLE_RUN);
  // keep the last good result on screen while the script has an error (typos should not wipe the view)
  const [lastGood, setLastGood] = useState<BtResult | null>(null);
  useEffect(() => {
    if (run.status === 'ok' && run.outcome?.bt) setLastGood(run.outcome.bt);
  }, [run]);
  const runSeq = useRef(0);
  const runCtrl = useRef<AbortController | null>(null);
  const meta = useMemo(() => ({ symbol, interval: timeframe }), [symbol, timeframe]);

  const slice = useCallback((): Candle[] => {
    const c = candlesRef.current;
    return c.slice(Math.max(0, c.length - state.settings.maxBars));
  }, [candlesRef, state.settings.maxBars]);

  const runNow = useCallback(async () => {
    const candles = slice();
    if (candles.length < 2) return;
    runCtrl.current?.abort();
    const ctrl = new AbortController();
    runCtrl.current = ctrl;
    const seq = ++runSeq.current;
    const t0 = performance.now();
    const base = {
      bars: candles.length,
      symbol,
      interval: timeframe,
      from: (candles[0] as Candle).time,
      to: (candles[candles.length - 1] as Candle).time,
    };
    setRun((r) => ({ ...r, ...base, status: 'running', ms: r.ms }));
    try {
      const outcome = await runAndBacktest(
        engine,
        project.files,
        candles,
        meta,
        params,
        btOptions,
        ctrl.signal,
      );
      if (seq !== runSeq.current) return;
      const ms = Math.round(performance.now() - t0);
      if (outcome.run.error)
        setRun({
          ...base,
          status: 'error',
          outcome,
          ms,
          error: toDiagnostic(outcome.run.error, project.files),
        });
      else setRun({ ...base, status: 'ok', outcome, ms });
    } catch (e) {
      if (seq !== runSeq.current || (e instanceof Error && e.name === 'AbortError')) return;
      setRun({
        ...base,
        status: 'error',
        ms: 0,
        error: { message: e instanceof Error ? e.message : String(e) },
      });
    }
  }, [slice, symbol, timeframe, engine, project.files, meta, params, btOptions]);

  // live re-run
  const runKey = JSON.stringify([project.files, params, state.settings, symbol, timeframe]);
  const runRef = useRef(runNow);
  runRef.current = runNow;
  const hasRunRef = useRef(false);
  useEffect(() => {
    if (!state.live || !ready) return;
    const t = setTimeout(
      () => {
        hasRunRef.current = true;
        void runRef.current();
      },
      hasRunRef.current ? LIVE_DEBOUNCE_MS : 50,
    );
    return () => clearTimeout(t);
  }, [runKey, state.live, ready]);

  useEffect(() => () => runCtrl.current?.abort(), []);

  // ---------------------------------------------------------------- optimise
  const [opt, setOpt] = useState<OptState>(IDLE_OPT);
  const jobCtrl = useRef<AbortController | null>(null);

  const numericDefs = useMemo(
    () => defs.filter((d) => d.type === 'int' || d.type === 'float'),
    [defs],
  );

  /** Ranges of the enabled sweeps, in parameter order. */
  const ranges = useMemo((): ParamRange[] => {
    const out: ParamRange[] = [];
    for (const d of numericDefs) {
      const s = state.optimize.sweeps[d.name];
      if (s?.enabled) out.push(rangeOf(d.name, d.type as 'int' | 'float', s));
    }
    return out;
  }, [numericDefs, state.optimize.sweeps]);

  const cancelJob = useCallback(() => jobCtrl.current?.abort(), []);

  const startOptimize = useCallback(async () => {
    const names = ranges.map((r) => r.name);
    let combos: Record<string, number>[];
    try {
      combos = generateGrid(ranges);
    } catch (e) {
      setOpt({ ...IDLE_OPT, status: 'error', names, message: (e as Error).message });
      return;
    }
    if (combos.length === 0) {
      setOpt({
        ...IDLE_OPT,
        status: 'error',
        names,
        message: 'Enable 1 to 3 parameters with a valid range.',
      });
      return;
    }
    const candles = slice();
    if (candles.length < 2) {
      setOpt({ ...IDLE_OPT, status: 'error', names, message: 'No chart data yet.' });
      return;
    }
    jobCtrl.current?.abort();
    const ctrl = new AbortController();
    jobCtrl.current = ctrl;
    const t0 = performance.now();
    setOpt({ status: 'running', done: 0, total: combos.length, results: [], names, ms: 0 });
    const { results, cancelled } = await runGrid({
      combos,
      signal: ctrl.signal,
      evaluate: (c) =>
        evaluateStats(
          engine,
          project.files,
          candles,
          meta,
          { ...params, ...c },
          btOptions,
          ctrl.signal,
        ),
      onProgress: (done, total) => setOpt((o) => ({ ...o, done, total })),
    });
    setOpt({
      status: cancelled ? 'cancelled' : 'done',
      done: results.length,
      total: combos.length,
      results,
      names,
      ms: Math.round(performance.now() - t0),
    });
  }, [ranges, slice, engine, project.files, meta, params, btOptions]);

  // ---------------------------------------------------------------- walk-forward
  const [wf, setWfState] = useState<WfState>(IDLE_WF);
  const startWalkForward = useCallback(async () => {
    const names = ranges.map((r) => r.name);
    const candles = slice();
    const folds = walkForwardSplits(
      candles.length,
      state.wf.folds,
      state.wf.isPct,
      state.wf.anchored,
    );
    const fail = (message: string) => setWfState({ ...IDLE_WF, status: 'error', names, message });
    if (folds.length === 0)
      return fail(
        `Not enough bars for ${state.wf.folds} folds (${candles.length} bars, at least 30 per window, at most ${MAX_FOLDS} folds).`,
      );
    let combos: Record<string, number>[];
    try {
      combos = generateGrid(ranges);
    } catch (e) {
      return fail((e as Error).message);
    }
    if (combos.length === 0) return fail('Enable 1 to 3 parameters to optimise in-sample.');
    jobCtrl.current?.abort();
    const ctrl = new AbortController();
    jobCtrl.current = ctrl;
    const t0 = performance.now();
    const total = folds.length * (combos.length + 1);
    setWfState({ status: 'running', done: 0, total, results: [], summary: null, names, ms: 0 });
    const { results, cancelled } = await runWalkForward({
      folds,
      combos,
      metric: metricById(state.optimize.metric),
      minTrades: state.optimize.minTrades,
      signal: ctrl.signal,
      evaluate: (from, to, c, start) =>
        evaluateStats(
          engine,
          project.files,
          candles.slice(from, to),
          meta,
          { ...params, ...c },
          { ...btOptions, startIndex: start },
          ctrl.signal,
        ),
      onProgress: (done, tot) => setWfState((w) => ({ ...w, done, total: tot })),
    });
    setWfState({
      status: cancelled ? 'cancelled' : 'done',
      done: total,
      total,
      results,
      summary: summarizeWalkForward(results),
      names,
      ms: Math.round(performance.now() - t0),
    });
  }, [ranges, slice, state.wf, state.optimize, engine, project.files, meta, params, btOptions]);

  return {
    state,
    project,
    paths: sortedPaths(project.files),
    defs,
    numericDefs,
    params,
    ranges,
    diagnostics,
    run,
    result: (run.outcome?.bt ?? lastGood ?? null) as BtResult | null,
    stale: run.status === 'error' && !!lastGood,
    opt,
    wf,
    runNow,
    startOptimize,
    startWalkForward,
    cancelJob,
    setSource,
    setActiveFile,
    addFile,
    deleteFile,
    setParam,
    setParams,
    resetParams,
    rename,
    newFromTemplate,
    newBlank,
    selectProject,
    deleteProject,
    setSettings,
    setLive,
    setOptimize,
    setWf,
    files: project.files as Files,
    btOptions,
  };
}

export type StudioApi = ReturnType<typeof useStudio>;
