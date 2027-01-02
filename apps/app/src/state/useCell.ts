import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  isDrawingType,
  pricePrecision,
  type Candle,
  type Chart,
  type ChartLayout,
  type CrosshairInfo,
  type Drawing,
  type DrawingTool,
  type Marker,
} from '@openwick/chart';
import { tfMs } from '../data';
import { readJson, writeJson } from '../lib/storage';
import { ReplayEngine, indexAtTime, type ReplayView } from '../replay/engine';
import {
  buildIndicatorStudy,
  studySig,
  type ComputedStudy,
  type IndicatorCache,
} from '../studies/build';
import { IN_PLACE_BARS, IndicatorCalc, calcAvailable } from '../studies/calc';
import { getTheme, useThemeRevision } from '../theme';
import { useCompare } from './compare';
import { setCrosshair } from './crosshair';
import { MAX_CELLS } from './layoutTree';
import { timeSync } from './timeSync';
import { useMarketData } from './useMarketData';
import { useScripts, type ScriptRun } from './useScripts';
import { withOthers } from '../sync/merge';
import { notes } from '../sync/notes';
import { drawingsKey, drawingsName, type CellConfig, type ThemeName } from './workspace';

export const loadDrawings = (symbol: string): Drawing[] => readDrawingList(drawingsKey(symbol));
function readDrawingList(key: string): Drawing[] {
  const raw = readJson<unknown>(key);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (d): d is Drawing =>
      typeof d === 'object' &&
      d !== null &&
      typeof (d as Drawing).id === 'string' &&
      isDrawingType((d as Drawing).type) &&
      Array.isArray((d as Drawing).points) &&
      (d as Drawing).points.every((p) => Number.isFinite(p?.time) && Number.isFinite(p?.price)),
  );
}

/** The charts on screen, to keep the drawings of a market the same on all of them. */
const drawingPeers = new Set<{ key(): string; show(list: Drawing[]): void; reset(): void }>();
/** The drawings of a market were changed from outside (account sync): show them, and forget the undo steps. */
export function drawingsChanged(key: string): void {
  for (const p of drawingPeers)
    if (p.key() === key) {
      p.show(readDrawingList(key));
      p.reset();
    }
}

export interface CellGlobals {
  theme: ThemeName;
  showVolume: boolean;
  stayInDrawing: boolean;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  tool: DrawingTool;
}

export interface UseCellOpts {
  index: number;
  cfg: CellConfig;
  demo: boolean;
  globals: CellGlobals;
  /** Marketplace overlays (focused cell only). */
  extras: { studies: ComputedStudy[]; markers: Marker[] } | null;
  onPaneWeights(index: number, w: Record<string, number>): void;
  onTool(tool: DrawingTool): void;
  onTextRequest(r: { id: string; text: string }): void;
  /** A drawing change is about to be committed (push undo history). */
  onDrawingsCommit(index: number): void;
  /** Drawings were (re)loaded for a symbol change: undo history no longer applies. */
  onDrawingsReset(index: number): void;
  onCrosshair?(index: number, info: CrosshairInfo): void;
  /** Every live bar update of this cell's feed (local alerts). Never called in replay. */
  onTick?: Parameters<typeof useMarketData>[0]['onTick'];
}

/**
 * Everything one chart cell owns: the Chart instance, its candles (live stream or replay), indicators, scripts,
 * drawings and the replay session. `App` calls this once per slot (a fixed number of times, so hook order is
 * stable); a slot whose cell is not shown has `chart === null` and stays idle.
 */
export function useCell(o: UseCellOpts) {
  const { index, cfg, demo, globals } = o;
  const cb = useRef(o);
  cb.current = o;

  const [chart, setChart] = useState<Chart | null>(null);
  const [layout, setLayout] = useState<ChartLayout | null>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [autoScale, setAutoScale] = useState(true);

  // ---------------------------------------------------------------- replay session
  const engineRef = useRef<ReplayEngine | null>(null);
  const [replay, setReplay] = useState<ReplayView | null>(null);
  const [picking, setPicking] = useState(false);

  const data = useMarketData({
    symbol: cfg.symbol,
    timeframe: cfg.timeframe,
    demo,
    chart,
    paused: replay !== null,
    onTick: (...a) => cb.current.onTick?.(...a),
  });
  const ready = data.state.status === 'ready';

  /** The candles every consumer (indicators, scripts, legend, panels) sees: the visible prefix in replay. */
  const candlesRef = useMemo(
    () =>
      ({
        get current(): Candle[] {
          const e = engineRef.current;
          return e ? e.visible() : data.candlesRef.current;
        },
      }) as MutableRefObject<Candle[]>,
    [data.candlesRef],
  );
  const version = replay ? 1e9 + replay.cursor : data.version;
  const barCount = replay ? replay.count : data.barCount;
  const cutoff = replay && engineRef.current ? engineRef.current.cutoffTime() : null;

  const interval = tfMs(cfg.timeframe);
  const feed = useCallback(
    (prev: number, v: ReplayView) => {
      const e = engineRef.current;
      const c = chart;
      if (!e || !c || v.cursor === prev) return;
      const vis = e.visible();
      if (v.cursor > prev && v.cursor - prev <= 500) {
        for (let i = prev + 1; i <= v.cursor; i++) c.update(vis[i] as Candle);
      } else {
        const r = c.getVisibleTimeRange();
        c.setData(vis, interval);
        c.setVisibleTimeRange(r);
      }
      timeSync.followed(c);
    },
    [chart, interval],
  );

  const startReplay = useCallback(
    (at: { index?: number; time?: number }) => {
      const full = data.candlesRef.current;
      if (!chart || full.length === 0) return;
      engineRef.current?.pause();
      const idx = at.time !== undefined ? indexAtTime(full, at.time) : at.index;
      const e = new ReplayEngine(full, idx);
      engineRef.current = e;
      let prev = e.view().cursor;
      e.subscribe((v) => {
        feed(prev, v);
        prev = v.cursor;
        setReplay(v);
      });
      chart.setData(e.visible(), interval);
      timeSync.moved(chart);
      setPicking(false);
      setReplay(e.view());
    },
    [chart, data.candlesRef, feed, interval],
  );

  const exitReplay = useCallback(
    (reload = true) => {
      setPicking(false);
      if (!engineRef.current) return;
      engineRef.current.pause();
      engineRef.current = null;
      setReplay(null);
      // Back to the live feed: history is re-fetched so bars missed while paused are not lost.
      if (reload) data.reload();
    },
    [data],
  );

  const startPick = useCallback(() => {
    if (ready) setPicking(true);
  }, [ready]);

  // playback clock
  const playing = replay?.playing === true;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const t = setInterval(() => {
      const now = performance.now();
      engineRef.current?.tick(now - last);
      last = now;
    }, 40);
    return () => clearInterval(t);
  }, [playing]);

  // a different symbol / timeframe ends the session (the data hook reloads by itself)
  const ctxKey = `${cfg.symbol}|${cfg.timeframe}`;
  const ctxPrev = useRef(ctxKey);
  useEffect(() => {
    if (ctxPrev.current === ctxKey) return;
    ctxPrev.current = ctxKey;
    exitReplay(false);
  }, [ctxKey, exitReplay]);
  // the Chart goes away (cell hidden): drop the session
  useEffect(() => {
    if (!chart && engineRef.current) {
      engineRef.current = null;
      setReplay(null);
      setPicking(false);
    }
  }, [chart]);

  // ---------------------------------------------------------------- chart settings
  const themeRevision = useThemeRevision();
  useEffect(
    () => chart?.setTheme(getTheme(globals.theme).chart),
    [chart, globals.theme, themeRevision],
  );
  useEffect(() => {
    if (!chart || !document.fonts) return;
    let live = true;
    const done = () => live && chart.refreshFonts();
    void Promise.all([
      document.fonts.load('11px "Geist Mono"'),
      document.fonts.load('600 12px "Geist Mono"'),
    ]).then(done, done);
    void document.fonts.ready.then(done);
    return () => {
      live = false;
    };
  }, [chart]);
  useEffect(() => chart?.setChartType(cfg.chartType), [chart, cfg.chartType]);
  useEffect(() => chart?.setScaleMode(cfg.scaleMode), [chart, cfg.scaleMode]);
  useEffect(() => chart?.setVolumeVisible(globals.showVolume), [chart, globals.showVolume]);
  useEffect(
    () => chart?.setStayInDrawingMode(globals.stayInDrawing),
    [chart, globals.stayInDrawing],
  );
  useEffect(
    () => chart?.setDrawingsLocked(globals.drawingsLocked),
    [chart, globals.drawingsLocked],
  );
  useEffect(
    () => chart?.setDrawingsHidden(globals.drawingsHidden),
    [chart, globals.drawingsHidden],
  );
  useEffect(() => chart?.setTool(globals.tool), [chart, globals.tool]);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  useEffect(() => {
    if (chart) chart.setPaneWeights(cfgRef.current.paneWeights);
  }, [chart]);

  // ---------------------------------------------------------------- drawings per symbol
  /** What this chart showed last: only the difference to it is an edit made here. */
  const shown = useRef<Drawing[]>([]);
  useEffect(() => {
    if (!chart) return;
    const list = loadDrawings(cfg.symbol);
    chart.setDrawings(list);
    shown.current = list;
    setDrawings(list);
    cb.current.onDrawingsReset(index);
  }, [chart, cfg.symbol, index]);

  const symbolRef = useRef(cfg.symbol);
  symbolRef.current = cfg.symbol;
  const peer = useMemo(
    () => ({
      key: () => drawingsKey(symbolRef.current),
      show: (list: Drawing[]) => {
        shown.current = list;
        chart?.setDrawings(list);
        setDrawings(list);
      },
      reset: () => cb.current.onDrawingsReset(index),
    }),
    [chart, index],
  );
  useEffect(() => {
    if (!chart) return;
    drawingPeers.add(peer);
    return () => void drawingPeers.delete(peer);
  }, [chart, peer]);
  const persistDrawings = useCallback(
    (edited: Drawing[]) => {
      let list = edited;
      if (notes.get()) {
        // Another window or account sync may have saved something this chart does not show yet.
        list = withOthers(shown.current, edited, loadDrawings(symbolRef.current));
        notes.drawings(drawingsName(symbolRef.current), shown.current, edited);
        if (list !== edited) chart?.setDrawings(list);
      }
      shown.current = list;
      setDrawings(list);
      writeJson(peer.key(), list);
      // Another chart of this market would otherwise save its own, older list over this one.
      for (const p of drawingPeers) if (p !== peer && p.key() === peer.key()) p.show(list);
    },
    [chart, peer],
  );

  // ---------------------------------------------------------------- chart events
  useEffect(() => {
    if (!chart) return;
    const offs = [
      chart.on('crosshair', (info) => {
        setCrosshair(info, index);
        cb.current.onCrosshair?.(index, info);
      }),
      chart.on('layout', setLayout),
      chart.on('navigate', () => timeSync.moved(chart)),
      chart.on('selection', setSelected),
      chart.on('tool', (t) => cb.current.onTool(t)),
      chart.on('scale', (s) => setAutoScale(s.auto)),
      chart.on('paneWeights', (w) => cb.current.onPaneWeights(index, w)),
      chart.on('drawings', (list) => {
        cb.current.onDrawingsCommit(index);
        persistDrawings(list);
      }),
      chart.on('textRequest', (r) => cb.current.onTextRequest(r)),
    ];
    return () => offs.forEach((off) => off());
  }, [chart, index, persistDrawings]);

  // ---------------------------------------------------------------- studies & scripts (visible candles only)
  const indicatorCache = useRef<IndicatorCache>(new Map());
  /** Bumped when another thread has calculated something. */
  const [calculated, setCalculated] = useState(0);
  const calc = useRef<IndicatorCalc | null>(null);
  const [builtin, stale] = useMemo<[ComputedStudy[], boolean]>(() => {
    if (!ready) return [[], false];
    const candles = candlesRef.current;
    const cache = indicatorCache.current;
    const rev = `${ctxKey}|${version}`;
    let stale = false;
    const later =
      candles.length > IN_PLACE_BARS && calcAvailable() ? () => void (stale = true) : undefined;
    const out = cfg.studies
      .map((s) => buildIndicatorStudy(s, candles, cache, rev, ctxKey, later))
      .filter((s): s is ComputedStudy => s !== null);
    const live = new Set(cfg.studies.map((s) => s.id));
    for (const id of [...cache.keys()]) if (!live.has(id)) cache.delete(id);
    return [out, stale];
    // version: recompute on live ticks and replay steps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.studies, ctxKey, version, ready, calculated]);

  useEffect(() => {
    if (!stale) return;
    const candles = candlesRef.current;
    const first = candles[0]?.time ?? 0;
    const rev = `${ctxKey}|${version}`;
    calc.current ??= new IndicatorCalc(index, () => setCalculated((n) => n + 1));
    calc.current.request({
      base: data.candlesRef.current,
      candles,
      jobs: cfg.studies.map(({ id, type, params }) => ({ id, type, params })),
      done: (values) => {
        for (const s of cfg.studies) {
          const v = values[s.id];
          if (v)
            indicatorCache.current.set(s.id, {
              sig: studySig(s),
              rev,
              ctx: ctxKey,
              first,
              values: v,
            });
        }
        setCalculated((n) => n + 1);
      },
    });
  }, [stale, cfg.studies, ctxKey, version, index, candlesRef, data.candlesRef, calculated]);
  // Another market: what is still being calculated belongs to the old one.
  useEffect(() => () => calc.current?.forget(), [ctxKey]);

  const scriptRun = useScripts({
    scripts: cfg.scripts,
    candlesRef,
    symbol: cfg.symbol,
    timeframe: cfg.timeframe,
    barCount,
    start: candlesRef.current[0]?.time ?? 0,
    filled: data.filled,
    ready,
  });

  /** In replay a run that saw a different amount of history is stale: hide its numbers, never show look-ahead. */
  const runs = useMemo<Record<string, ScriptRun>>(() => {
    if (!replay) return scriptRun.runs;
    const out: Record<string, ScriptRun> = {};
    for (const [id, r] of Object.entries(scriptRun.runs))
      out[id] =
        r.bars === replay.count ? r : { status: 'running', ctx: r.ctx, key: r.key, bars: r.bars };
    return out;
  }, [scriptRun.runs, replay]);

  const studies = useMemo(() => [...builtin, ...scriptRun.studies], [builtin, scriptRun.studies]);
  const compares = useCompare({
    list: cfg.compare,
    symbol: cfg.symbol,
    timeframe: cfg.timeframe,
    demo,
    ready: ready && chart !== null,
    candlesRef,
    version,
  });
  useEffect(() => {
    chart?.setCompares(
      compares.map(({ id, visible, outputs: [line] }) => ({
        id,
        visible,
        color: line!.color,
        values: line!.values,
      })),
    );
  }, [chart, compares]);

  const extras = o.extras;
  useEffect(() => {
    chart?.setStudies([...studies, ...(extras?.studies ?? [])].map((s) => s.spec));
  }, [chart, studies, extras]);

  const markers = useMemo(() => {
    const all = [...(extras?.markers ?? []), ...scriptRun.markers];
    return cutoff === null ? all : all.filter((m) => m.time <= cutoff);
  }, [extras, scriptRun.markers, cutoff]);
  useEffect(() => {
    chart?.setMarkers(markers);
  }, [chart, markers]);

  const lastClose = candlesRef.current[candlesRef.current.length - 1]?.close ?? 0;
  const pricePrec = useMemo(
    () => pricePrecision(lastClose),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg.symbol, ready, Math.round(Math.log10(lastClose || 1))],
  );

  return {
    index,
    chart,
    setChart,
    layout,
    drawings,
    setDrawings,
    persistDrawings,
    selected,
    autoScale,
    data,
    ready,
    candlesRef,
    version,
    barCount,
    studies,
    compares,
    runs,
    scriptRun,
    pricePrec,
    replay: {
      view: replay,
      active: replay !== null,
      picking,
      cutoff,
      start: startReplay,
      exit: exitReplay,
      startPick,
      cancelPick: () => setPicking(false),
      engine: engineRef,
    },
  };
}

export type Cell = ReturnType<typeof useCell>;

/**
 * One `useCell` per slot, always the same number of them (hook order must be stable); slots that are not shown have
 * no chart and stay idle.
 */
export function useCells(opts: (index: number) => UseCellOpts): Cell[] {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- MAX_CELLS never changes
  return Array.from({ length: MAX_CELLS }, (_, i) => useCell(opts(i)));
}
