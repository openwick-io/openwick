import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  darkTheme,
  formatValue,
  lightTheme,
  pricePrecision,
  type Candle,
  type Chart,
  type ChartLayout,
  type Drawing,
  type DrawingTool,
} from '@openwick/chart';
import type { IndicatorId } from '@openwick/indicators';
import { BottomPanel } from './components/BottomPanel';
import { ChartView } from './components/ChartView';
import {
  ScriptSettingsDialog,
  SettingsDialog,
  StudySettingsDialog,
  TextDialog,
} from './components/Dialogs';
import { StrategyPanel } from './components/StrategyPanel';
import { DrawingToolbar } from './components/DrawingToolbar';
import { Legend } from './components/Legend';
import { DataWindow, ObjectTree, SidebarTabs, SignalsPanel, Watchlist } from './components/Sidebar';
import { Toasts, useToasts } from './components/Toasts';
import { TF_LABEL, TopBar } from './components/TopBar';
import {
  TIMEFRAMES,
  TIMEFRAME_MS,
  createFallbackProvider,
  createPrimaryProvider,
  type Timeframe,
} from './data';
import {
  HttpMarketplaceClient,
  clearConnection,
  createMarketplaceClient,
  isEmbedded,
  loadConnection,
  saveConnection,
  type MarketConnection,
  type SignalEvent,
} from './market';
import { readJson, writeJson } from './lib/storage';
import { resolveKind, type EditorDraft } from './scripts/draft';
import { parseHeader, extractParams } from './scripts/header';
import { LIBRARY_URL_KEY, resolveLibraryUrl } from './scripts/library-url';
import { coerceParams } from './scripts/params';
import { newScriptId, scriptStore, useScriptStore } from './scripts/store';
import { STARTER_SCRIPT } from './scripts/template';
import type { MyScript } from './scripts/types';
import { useScripts } from './state/useScripts';
import { setCrosshair } from './state/crosshair';
import { History } from './state/history';
import { useMarketData } from './state/useMarketData';
import { useMarketplace } from './state/useMarketplace';
import {
  WORKSPACE_KEY,
  applyUrlParams,
  drawingsKey,
  makeStudy,
  newScriptStudyId,
  sanitizeWorkspace,
  type ScriptStudyConfig,
  type StudyConfig,
  type Workspace,
} from './state/workspace';
import type { AddScriptSpec } from './components/Library';
import { buildIndicatorStudy, type ComputedStudy } from './studies/build';

const LibraryDialog = lazy(() =>
  import('./components/Library').then((m) => ({ default: m.LibraryDialog })),
);
const EditorPanel = lazy(() =>
  import('./components/EditorPanel').then((m) => ({ default: m.EditorPanel })),
);

interface Snapshot {
  drawings: Drawing[];
  studies: StudyConfig[];
  scripts: ScriptStudyConfig[];
}

function boot() {
  const q = new URLSearchParams(window.location.search);
  return {
    ws: applyUrlParams(sanitizeWorkspace(readJson(WORKSPACE_KEY)), window.location.search),
    // ?demo=1 skips the network entirely (offline use, screenshots, tests).
    demo: q.get('demo') === '1',
    mock: q.get('mockmarket') === '1',
    embedded: isEmbedded(),
  };
}

function loadDrawings(symbol: string): Drawing[] {
  const raw = readJson<unknown>(drawingsKey(symbol));
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (d): d is Drawing =>
      typeof d === 'object' &&
      d !== null &&
      typeof (d as Drawing).id === 'string' &&
      typeof (d as Drawing).type === 'string' &&
      Array.isArray((d as Drawing).points) &&
      (d as Drawing).points.every((p) => Number.isFinite(p?.time) && Number.isFinite(p?.price)),
  );
}

export function App() {
  const init = useMemo(boot, []);
  const [ws, setWs] = useState<Workspace>(init.ws);
  const update = useCallback((patch: Partial<Workspace>) => setWs((w) => ({ ...w, ...patch })), []);
  useEffect(() => writeJson(WORKSPACE_KEY, ws), [ws]);

  const [chart, setChart] = useState<Chart | null>(null);
  const [forceDemo, setForceDemo] = useState(init.demo);
  const [layout, setLayout] = useState<ChartLayout | null>(null);
  const [tool, setTool] = useState<DrawingTool>('crosshair');
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [autoScale, setAutoScale] = useState(true);
  const [dialog, setDialog] = useState<
    | null
    | { kind: 'indicators' }
    | { kind: 'study'; id: string }
    | { kind: 'script'; id: string }
    | { kind: 'settings'; market?: boolean }
    | { kind: 'text'; id: string; text: string }
  >(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [unseen, setUnseen] = useState(0);
  const [hiddenMarket, setHiddenMarket] = useState<Record<string, boolean>>({});
  const { toasts, push: toast, dismiss } = useToasts();
  const [libSetting, setLibSetting] = useState<string>(
    () => readJson<string>(LIBRARY_URL_KEY) ?? '',
  );
  const libraryUrl = resolveLibraryUrl(window.location.search, libSetting);
  const libraryUrlLocked = new URLSearchParams(window.location.search).has('library');

  const history = useRef(new History<Snapshot>());
  const [, setHistoryTick] = useState(0);
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;

  const data = useMarketData({
    symbol: ws.symbol,
    timeframe: ws.timeframe,
    demo: forceDemo,
    chart,
  });
  const ready = data.state.status === 'ready';

  // ---------------------------------------------------------------- chart settings
  useEffect(() => {
    document.documentElement.dataset.theme = ws.theme;
    chart?.setTheme(ws.theme === 'light' ? lightTheme : darkTheme);
  }, [chart, ws.theme]);
  // Canvas text is measured with the bundled Geist Mono: repaint once the web fonts are in.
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
  useEffect(() => chart?.setChartType(ws.chartType), [chart, ws.chartType]);
  useEffect(() => chart?.setScaleMode(ws.scaleMode), [chart, ws.scaleMode]);
  useEffect(() => chart?.setVolumeVisible(ws.showVolume), [chart, ws.showVolume]);
  useEffect(() => chart?.setMagnet(ws.magnet), [chart, ws.magnet]);
  useEffect(() => chart?.setStayInDrawingMode(ws.stayInDrawing), [chart, ws.stayInDrawing]);
  useEffect(() => chart?.setDrawingsLocked(ws.drawingsLocked), [chart, ws.drawingsLocked]);
  useEffect(() => chart?.setDrawingsHidden(ws.drawingsHidden), [chart, ws.drawingsHidden]);
  useEffect(() => chart?.setTool(tool), [chart, tool]);
  useEffect(
    () => chart?.setWatermark(`${ws.symbol.replace(/USDT$/, '/USDT')} · ${TF_LABEL[ws.timeframe]}`),
    [chart, ws.symbol, ws.timeframe],
  );
  useEffect(() => {
    if (chart) chart.setPaneWeights(wsRef.current.paneWeights);
  }, [chart]);

  // ---------------------------------------------------------------- drawings per symbol
  useEffect(() => {
    if (!chart) return;
    const list = loadDrawings(ws.symbol);
    chart.setDrawings(list);
    setDrawings(list);
    history.current.clear();
    setHistoryTick((t) => t + 1);
  }, [chart, ws.symbol]);

  const persistDrawings = useCallback((list: Drawing[]) => {
    setDrawings(list);
    writeJson(drawingsKey(wsRef.current.symbol), list);
  }, []);

  const pushHistory = useCallback(() => {
    history.current.push({
      drawings: drawingsRef.current,
      studies: wsRef.current.studies,
      scripts: wsRef.current.scripts,
    });
    setHistoryTick((t) => t + 1);
  }, []);

  // ---------------------------------------------------------------- chart events
  useEffect(() => {
    if (!chart) return;
    const offs = [
      chart.on('crosshair', setCrosshair),
      chart.on('layout', setLayout),
      chart.on('selection', setSelected),
      chart.on('tool', setTool),
      chart.on('scale', (s) => setAutoScale(s.auto)),
      chart.on('paneWeights', (w) => update({ paneWeights: w })),
      chart.on('drawings', (list) => {
        pushHistory();
        persistDrawings(list);
      }),
      chart.on('textRequest', ({ id, text }) => setDialog({ kind: 'text', id, text })),
    ];
    return () => offs.forEach((off) => off());
  }, [chart, update, pushHistory, persistDrawings]);

  // ---------------------------------------------------------------- studies
  const builtin = useMemo<ComputedStudy[]>(() => {
    if (!ready) return [];
    const candles = data.candlesRef.current;
    return ws.studies
      .map((s) => buildIndicatorStudy(s, candles))
      .filter((s): s is ComputedStudy => s !== null);
    // data.version: recompute on live ticks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.studies, data.version, ready]);

  const setStudies = useCallback(
    (studies: StudyConfig[]) => {
      pushHistory();
      update({ studies });
    },
    [pushHistory, update],
  );

  // ---------------------------------------------------------------- marketplace
  const [connection, setConnection] = useState<MarketConnection | null>(() => loadConnection());
  const symbolRef = useRef(ws.symbol);
  symbolRef.current = ws.symbol;
  const forceDemoRef = useRef(forceDemo);
  forceDemoRef.current = forceDemo;
  const candlesRef = data.candlesRef;

  const getCandles = useCallback(
    async (symbol: string, interval: string, limit: number): Promise<Candle[]> => {
      const tf = (TIMEFRAMES as readonly string[]).includes(interval)
        ? (interval as Timeframe)
        : wsRef.current.timeframe;
      // Only the mock marketplace calls this. For the chart's own symbol it gets the chart's
      // candles whatever the listing interval, so mock signals land on the bars you see.
      if (symbol === symbolRef.current && candlesRef.current.length)
        return candlesRef.current.slice(-limit);
      const provider = forceDemoRef.current ? createFallbackProvider() : createPrimaryProvider();
      return (await provider.getKlines({ symbol, timeframe: tf, limit: Math.min(limit, 1000) }))
        .candles;
    },
    [candlesRef],
  );

  const client = useMemo(
    () =>
      createMarketplaceClient({
        mock: init.mock,
        embedded: init.embedded,
        connection,
        getCandles,
      }),
    [init.mock, init.embedded, connection, getCandles],
  );

  const onSignal = useCallback(
    (s: SignalEvent) => {
      if (wsRef.current.sidebarTab !== 'signals') setUnseen((n) => n + 1);
      const tone = s.side === 'buy' ? 'up' : s.side === 'sell' ? 'down' : 'neutral';
      toast({
        tone,
        title: (
          <>
            <b className={tone}>{s.side.toUpperCase()}</b> {s.symbol} @{' '}
            {formatValue(s.price, pricePrecision(s.price))}
          </>
        ),
        body: `${s.listing_title}${s.note ? ` · ${s.note}` : ''}`,
        onClick: () => update({ symbol: s.symbol }),
      });
    },
    [toast, update],
  );

  const market = useMarketplace({
    client,
    symbol: ws.symbol,
    timeframe: ws.timeframe,
    enabled: ws.marketOverlays,
    candlesRef,
    barCount: data.barCount,
    dataVersion: data.version,
    onSignal,
  });

  const marketStudies = useMemo(
    () =>
      market.studies.map((s) =>
        hiddenMarket[s.id] ? { ...s, visible: false, spec: { ...s.spec, visible: false } } : s,
      ),
    [market.studies, hiddenMarket],
  );
  const scriptRun = useScripts({
    scripts: ws.scripts,
    candlesRef,
    symbol: ws.symbol,
    timeframe: ws.timeframe,
    barCount: data.barCount,
    ready,
  });
  const allStudies = useMemo(
    () => [...builtin, ...scriptRun.studies, ...marketStudies],
    [builtin, scriptRun.studies, marketStudies],
  );

  useEffect(() => {
    chart?.setStudies(allStudies.map((s) => s.spec));
  }, [chart, allStudies]);
  useEffect(() => {
    chart?.setMarkers(
      scriptRun.markers.length ? [...market.markers, ...scriptRun.markers] : market.markers,
    );
  }, [chart, market.markers, scriptRun.markers]);

  const connect = useCallback(async (c: MarketConnection): Promise<string | null> => {
    try {
      const test = new HttpMarketplaceClient({ siteUrl: c.siteUrl, token: c.token });
      const user = await test.me();
      if (!user)
        return 'The website rejected this token (401). Check that it is valid and has signals:read.';
      saveConnection(c);
      setConnection(c);
      setDialog(null);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : 'Could not reach the website.';
    }
  }, []);
  const disconnect = useCallback(() => {
    clearConnection();
    setConnection(null);
  }, []);

  const siteUrl = client?.siteUrl ?? (init.embedded ? '' : 'https://openwick.io');
  const loginUrl = client && client.mode === 'web' ? client.loginUrl('/app/') : null;
  const browseUrl = client ? client.browseUrl() : `${siteUrl}/strategies`;

  // ---------------------------------------------------------------- actions
  const undo = useCallback(() => {
    const snap = history.current.undo({
      drawings: drawingsRef.current,
      studies: wsRef.current.studies,
      scripts: wsRef.current.scripts,
    });
    if (!snap) return;
    chart?.setDrawings(snap.drawings);
    persistDrawings(snap.drawings);
    update({ studies: snap.studies, scripts: snap.scripts });
    setHistoryTick((t) => t + 1);
  }, [chart, persistDrawings, update]);
  const redo = useCallback(() => {
    const snap = history.current.redo({
      drawings: drawingsRef.current,
      studies: wsRef.current.studies,
      scripts: wsRef.current.scripts,
    });
    if (!snap) return;
    chart?.setDrawings(snap.drawings);
    persistDrawings(snap.drawings);
    update({ studies: snap.studies, scripts: snap.scripts });
    setHistoryTick((t) => t + 1);
  }, [chart, persistDrawings, update]);

  const screenshot = useCallback(() => {
    if (!chart) return;
    const c = candlesRef.current[candlesRef.current.length - 1];
    const prec = chart.getPrecision();
    const sub = c
      ? `O ${formatValue(c.open, prec)}  H ${formatValue(c.high, prec)}  L ${formatValue(c.low, prec)}  C ${formatValue(c.close, prec)}`
      : '';
    const canvas = chart.screenshot(`${ws.symbol} · ${TF_LABEL[ws.timeframe]}`, sub);
    canvas?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      a.href = url;
      a.download = `openwick-${ws.symbol}-${ws.timeframe}-${stamp}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({ title: 'Snapshot saved', body: a.download });
    }, 'image/png');
  }, [chart, candlesRef, ws.symbol, ws.timeframe, toast]);

  useEffect(() => {
    const on = () => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, []);

  const addStudy = useCallback(
    (id: IndicatorId) => {
      setStudies([...wsRef.current.studies, makeStudy(id)]);
      setDialog(null);
    },
    [setStudies],
  );
  /** Put a library/user script on the chart (`replace`: refresh the copy already there). */
  const addScript = useCallback(
    (spec: AddScriptSpec, opts?: { replace?: boolean; quiet?: boolean }) => {
      const cur = wsRef.current.scripts;
      const existing = opts?.replace ? cur.find((s) => s.scriptId === spec.scriptId) : undefined;
      const cfg: ScriptStudyConfig = {
        id: existing?.id ?? newScriptStudyId(),
        scriptId: spec.scriptId,
        name: spec.name,
        kind: spec.kind,
        version: spec.version,
        source: spec.source,
        schema: spec.schema,
        params: coerceParams(spec.schema, existing?.params),
        visible: existing?.visible ?? true,
      };
      pushHistory();
      update({
        scripts: existing ? cur.map((s) => (s.id === existing.id ? cfg : s)) : [...cur, cfg],
        ...(spec.kind === 'strategy' && !opts?.quiet
          ? { bottomTab: 'strategy' as const, bottomOpen: true }
          : {}),
      });
      if (!opts?.quiet) {
        setDialog(null);
        toast({ title: `${spec.name} added`, body: 'Runs on this device.' });
      }
    },
    [pushHistory, update, toast],
  );
  const updateScriptCopies = useCallback(
    (spec: AddScriptSpec) => {
      update({
        scripts: wsRef.current.scripts.map((s) =>
          s.scriptId === spec.scriptId
            ? {
                ...s,
                version: spec.version,
                source: spec.source,
                schema: spec.schema,
                params: coerceParams(spec.schema, s.params),
              }
            : s,
        ),
      });
    },
    [update],
  );
  const removeScript = useCallback(
    (id: string) => {
      pushHistory();
      update({ scripts: wsRef.current.scripts.filter((s) => s.id !== id) });
    },
    [pushHistory, update],
  );

  // ---------------------------------------------------------------- editor ("My scripts")
  const { state: scriptsState } = useScriptStore();
  const [draft, setDraft] = useState<EditorDraft>(() => ({
    id: newScriptId(),
    name: '',
    kind: 'auto',
    source: STARTER_SCRIPT,
    saved: false,
  }));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const patchDraft = useCallback(
    (patch: Partial<EditorDraft>) => setDraft((d) => ({ ...d, ...patch })),
    [],
  );
  const openInEditor = useCallback(
    (m: MyScript) => {
      setDraft({
        id: m.id,
        name: m.name,
        kind: parseHeader(m.source).kind ? 'auto' : m.kind,
        source: m.source,
        saved: true,
      });
      setDialog(null);
      update({ bottomTab: 'editor', bottomOpen: true });
    },
    [update],
  );
  const saveDraft = useCallback(() => {
    const d = draftRef.current;
    const rec = scriptStore().saveMine({
      id: d.id,
      name: d.name,
      kind: resolveKind(d),
      source: d.source,
    });
    setDraft((cur) => (cur.id === rec.id ? { ...cur, name: rec.name, saved: true } : cur));
    toast({ title: 'Saved to My scripts', body: rec.name });
  }, [toast]);
  const runDraft = useCallback(() => {
    const d = draftRef.current;
    addScript(
      {
        scriptId: `my:${d.id}`,
        name: d.name.trim() || parseHeader(d.source).name || 'My script',
        kind: resolveKind(d),
        version: '',
        source: d.source,
        schema: extractParams(d.source),
      },
      { replace: true, quiet: true },
    );
  }, [addScript]);
  const newDraft = useCallback(
    () =>
      setDraft({ id: newScriptId(), name: '', kind: 'auto', source: STARTER_SCRIPT, saved: false }),
    [],
  );
  const openMine = useCallback(
    (id: string) => {
      const m = scriptStore()
        .get()
        .mine.find((x) => x.id === id);
      if (m) openInEditor(m);
    },
    [openInEditor],
  );
  const toggleStudy = useCallback(
    (id: string) => {
      if (id.startsWith('mk:')) {
        setHiddenMarket((h) => ({ ...h, [id]: !h[id] }));
        return;
      }
      if (id.startsWith('sc:')) {
        const sid = id.split(':')[1];
        update({
          scripts: wsRef.current.scripts.map((s) =>
            s.id === sid ? { ...s, visible: !s.visible } : s,
          ),
        });
        return;
      }
      setStudies(
        wsRef.current.studies.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)),
      );
    },
    [setStudies, update],
  );
  const removeStudy = useCallback(
    (id: string) => {
      if (id.startsWith('sc:')) {
        removeScript(id.split(':')[1] ?? '');
        return;
      }
      if (id.startsWith('mk:')) {
        const listing = id.split(':')[1] ?? '';
        update({ marketOverlays: { ...wsRef.current.marketOverlays, [listing]: false } });
        return;
      }
      setStudies(wsRef.current.studies.filter((s) => s.id !== id));
    },
    [setStudies, update, removeScript],
  );
  const studySettings = useCallback(
    (id: string) =>
      setDialog(
        id.startsWith('sc:')
          ? { kind: 'script', id: id.split(':')[1] ?? '' }
          : { kind: 'study', id },
      ),
    [],
  );

  const setSymbol = useCallback((s: string) => update({ symbol: s }), [update]);

  // ---------------------------------------------------------------- keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return;
      if (document.querySelector('.modal')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (e.altKey && !mod) {
        const map: Record<string, DrawingTool> = {
          t: 'trend',
          h: 'hline',
          v: 'vline',
          f: 'fib',
          r: 'rect',
        };
        const tl = map[e.key.toLowerCase()] ?? map[e.code.replace('Key', '').toLowerCase()];
        if (tl) {
          e.preventDefault();
          setTool(tl);
          return;
        }
      }
      if (e.key === '/' && !mod) {
        e.preventDefault();
        setDialog({ kind: 'indicators' });
        return;
      }
      if (!mod && !e.altKey && chart?.handleKey(e)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chart, undo, redo]);

  // ---------------------------------------------------------------- render
  const lastClose = data.candlesRef.current[data.candlesRef.current.length - 1]?.close ?? 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pricePrec = useMemo(
    () => pricePrecision(lastClose),
    [ws.symbol, ready, Math.round(Math.log10(lastClose || 1))],
  );
  const strategyEntries = useMemo(
    () =>
      ws.scripts
        .filter((s) => s.kind === 'strategy')
        .map((study) => ({ study, run: scriptRun.runs[study.id] })),
    [ws.scripts, scriptRun.runs],
  );
  const scriptDialog =
    dialog?.kind === 'script' ? ws.scripts.find((s) => s.id === dialog.id) : undefined;
  const studyDialog =
    dialog?.kind === 'study' ? ws.studies.find((s) => s.id === dialog.id) : undefined;

  const sidebar = (() => {
    switch (ws.sidebarTab) {
      case 'watchlist':
        return (
          <Watchlist
            symbols={ws.watchlist}
            current={ws.symbol}
            demo={forceDemo}
            onSelect={setSymbol}
            onAdd={(s) => !ws.watchlist.includes(s) && update({ watchlist: [...ws.watchlist, s] })}
            onRemove={(s) => update({ watchlist: ws.watchlist.filter((x) => x !== s) })}
          />
        );
      case 'signals':
        return (
          <SignalsPanel
            market={market.state}
            mode={client?.mode ?? null}
            feed={market.feed}
            log={market.recent}
            enabled={ws.marketOverlays}
            stream={market.stream}
            browseUrl={browseUrl}
            loginUrl={loginUrl}
            symbol={ws.symbol}
            onToggle={(id, on) => update({ marketOverlays: { ...ws.marketOverlays, [id]: on } })}
            onConnect={() => setDialog({ kind: 'settings', market: true })}
            onRetry={market.retry}
            onSymbol={setSymbol}
          />
        );
      case 'objects':
        return (
          <ObjectTree
            drawings={drawings}
            studies={allStudies}
            selected={selected}
            onSelectDrawing={(id) => chart?.select(id)}
            onToggleDrawing={(id) => {
              const d = drawings.find((x) => x.id === id);
              if (d) chart?.updateDrawing(id, { hidden: !d.hidden });
            }}
            onRemoveDrawing={(id) => chart?.removeDrawing(id)}
            onToggleStudy={toggleStudy}
            onStudySettings={studySettings}
            onRemoveStudy={removeStudy}
          />
        );
      case 'data':
        return (
          <DataWindow
            candlesRef={data.candlesRef}
            version={data.version}
            interval={TIMEFRAME_MS[ws.timeframe]}
            studies={allStudies.filter((s) => s.visible)}
            pricePrec={pricePrec}
            symbol={ws.symbol}
          />
        );
      default:
        return null;
    }
  })();

  return (
    <div className="app">
      <TopBar
        symbol={ws.symbol}
        timeframe={ws.timeframe}
        chartType={ws.chartType}
        canUndo={history.current.canUndo}
        canRedo={history.current.canRedo}
        fullscreen={fullscreen}
        market={market.state}
        marketMode={client?.mode ?? null}
        loginUrl={loginUrl}
        siteUrl={siteUrl}
        live={ready ? data.live : 'offline'}
        onSymbol={setSymbol}
        onTimeframe={(timeframe) => update({ timeframe })}
        onChartType={(chartType) => update({ chartType })}
        onIndicators={() => setDialog({ kind: 'indicators' })}
        onUndo={undo}
        onRedo={redo}
        onScreenshot={screenshot}
        onFullscreen={toggleFullscreen}
        onSettings={() => setDialog({ kind: 'settings' })}
        onConnect={() => setDialog({ kind: 'settings', market: true })}
        onDisconnect={disconnect}
      />
      <div className="workspace">
        <DrawingToolbar
          tool={tool}
          magnet={ws.magnet}
          stay={ws.stayInDrawing}
          locked={ws.drawingsLocked}
          hidden={ws.drawingsHidden}
          onTool={setTool}
          onMagnet={() => update({ magnet: !ws.magnet })}
          onStay={() => update({ stayInDrawing: !ws.stayInDrawing })}
          onLock={() => update({ drawingsLocked: !ws.drawingsLocked })}
          onHide={() => update({ drawingsHidden: !ws.drawingsHidden })}
          onDeleteAll={() => chart?.removeAllDrawings()}
        />
        <div className="center">
          <ChartView onReady={setChart}>
            {ready && (
              <Legend
                layout={layout}
                studies={allStudies}
                candlesRef={data.candlesRef}
                version={data.version}
                symbol={ws.symbol}
                tfLabel={TF_LABEL[ws.timeframe]}
                source={data.state.status === 'ready' ? data.state.source : ''}
                synthetic={data.state.status === 'ready' && data.state.synthetic}
                pricePrec={pricePrec}
                showVolume={ws.showVolume}
                onToggle={toggleStudy}
                onSettings={studySettings}
                onRemove={removeStudy}
              />
            )}
            {data.state.status === 'loading' && (
              <div className="overlay">
                <span className="spinner" />
                Loading {ws.symbol}…
              </div>
            )}
            {data.state.status === 'error' && (
              <div className="overlay error" role="alert">
                <p className="err-title">Could not load {ws.symbol}</p>
                <p className="err-msg">{data.state.message}</p>
                <div className="err-actions">
                  <button type="button" className="btn" onClick={data.reload}>
                    Retry
                  </button>
                  <button type="button" className="btn primary" onClick={() => setForceDemo(true)}>
                    Use demo data
                  </button>
                </div>
                <p className="hint">
                  Demo data is synthetic and deterministic. It is not market data.
                </p>
              </div>
            )}
          </ChartView>
          <BottomPanel
            open={ws.bottomOpen}
            tab={ws.bottomTab}
            strategyCount={strategyEntries.length}
            strategyView={
              <StrategyPanel
                entries={strategyEntries}
                tfLabel={TF_LABEL[ws.timeframe]}
                symbol={ws.symbol}
              />
            }
            editorView={
              <Suspense fallback={<div className="bp-empty">Loading the editor…</div>}>
                <EditorPanel
                  draft={draft}
                  mine={scriptsState.mine}
                  onChart={ws.scripts.some((s) => s.scriptId === `my:${draft.id}`)}
                  onChartRun={
                    scriptRun.runs[
                      ws.scripts.find((s) => s.scriptId === `my:${draft.id}`)?.id ?? ''
                    ]
                  }
                  onChange={patchDraft}
                  onRun={runDraft}
                  onSave={saveDraft}
                  onNew={newDraft}
                  onOpen={openMine}
                />
              </Suspense>
            }
            signals={market.recent}
            connected={market.state.status === 'ready'}
            scaleMode={ws.scaleMode}
            autoScale={autoScale}
            onTab={(bottomTab) => update({ bottomTab })}
            onToggle={() => update({ bottomOpen: !ws.bottomOpen })}
            onScaleMode={(scaleMode) => update({ scaleMode })}
            onAuto={() => chart?.setAutoScale(true)}
            onSymbol={setSymbol}
          />
        </div>
        {sidebar && <aside className="sidebar">{sidebar}</aside>}
        <SidebarTabs
          tab={ws.sidebarTab}
          signalBadge={unseen}
          onTab={(sidebarTab) => {
            if (sidebarTab === 'signals') setUnseen(0);
            update({ sidebarTab });
          }}
        />
      </div>

      {dialog?.kind === 'indicators' && (
        <Suspense fallback={null}>
          <LibraryDialog
            libraryUrl={libraryUrl}
            feed={market.feed}
            market={market.state}
            marketEnabled={ws.marketOverlays}
            browseUrl={browseUrl}
            loginUrl={loginUrl}
            onAddBuiltin={addStudy}
            onAddScript={addScript}
            onToggleMarket={(id, on) =>
              update({ marketOverlays: { ...ws.marketOverlays, [id]: on } })
            }
            onOpenInEditor={openInEditor}
            onScriptUpdated={updateScriptCopies}
            onClose={() => setDialog(null)}
          />
        </Suspense>
      )}
      {scriptDialog && (
        <ScriptSettingsDialog
          study={scriptDialog}
          onClose={() => setDialog(null)}
          onSave={(s) => {
            pushHistory();
            update({ scripts: ws.scripts.map((x) => (x.id === s.id ? s : x)) });
            setDialog(null);
          }}
        />
      )}
      {studyDialog && (
        <StudySettingsDialog
          study={studyDialog}
          onClose={() => setDialog(null)}
          onSave={(s) => {
            setStudies(ws.studies.map((x) => (x.id === s.id ? s : x)));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'text' && (
        <TextDialog
          initial={dialog.text}
          onClose={() => {
            if (!dialog.text) chart?.removeDrawing(dialog.id);
            setDialog(null);
          }}
          onSave={(text) => {
            if (text.trim()) chart?.updateDrawing(dialog.id, { text: text.trim() });
            else chart?.removeDrawing(dialog.id);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'settings' && (
        <SettingsDialog
          theme={ws.theme}
          showVolume={ws.showVolume}
          embedded={init.embedded}
          mock={init.mock}
          connection={connection}
          focusMarket={dialog.market === true}
          libraryUrl={libSetting}
          libraryUrlLocked={libraryUrlLocked}
          onLibraryUrl={(u) => {
            setLibSetting(u);
            writeJson(LIBRARY_URL_KEY, u);
          }}
          onTheme={(theme) => update({ theme })}
          onVolume={(showVolume) => update({ showVolume })}
          onConnect={connect}
          onDisconnect={disconnect}
          onClose={() => setDialog(null)}
        />
      )}
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
