import { flushSync } from 'react-dom';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatValue,
  pricePrecision,
  type Candle,
  type Drawing,
  type DrawingTool,
  type Marker,
} from '@openwick/chart';
import type { IndicatorId } from '@openwick/indicators';
import { AlertAxisMenu } from './components/AlertAxisMenu';
import { AlertDialog } from './components/AlertDialog';
import { AlertsPanel } from './components/AlertsPanel';
import { isAlertableDrawing } from './alerts/evaluate';
import { alertStore } from './alerts/store';
import { useAlerts } from './alerts/useAlerts';
import { agentStore } from './agent/store';
import type { AgentHost } from './agent/tools';
import { BottomPanel, SignalsLog } from './components/BottomPanel';
import { PhoneShell } from './components/phone/PhoneShell';
import { PhoneDrawingBar } from './components/phone/PhoneDrawingBar';
import { useFormFactor } from './lib/formFactor';
import { ChartCell } from './components/ChartCell';
import {
  ScriptSettingsDialog,
  SettingsDialog,
  StudySettingsDialog,
  TextDialog,
} from './components/Dialogs';
import { StrategyPanel } from './components/StrategyPanel';
import { DrawingSettings } from './components/DrawingSettings';
import { ExitConfirmDialog } from './components/ExitConfirmDialog';
import { useAndroidExitConfirm } from './lib/androidBack';
import { DrawingOverlay } from './components/DrawingOverlay';
import { DrawingToolbar } from './components/DrawingToolbar';
import { useDrawingPrefs } from './state/drawingPrefs';
import { LayoutMenu } from './components/Layouts';
import { ChartTools, LayoutGrid, canSplit } from './components/LayoutGrid';
import { ReplayBar, ReplayButton } from './components/Replay';
import {
  DataWindow,
  ObjectTree,
  Panel,
  SidebarTabs,
  SignalsPanel,
  Watchlist,
} from './components/Sidebar';
import { Toasts, useToasts } from './components/Toasts';
import { TooltipLayer } from './components/Tooltip';
import { TopBar } from './components/TopBar';
import {
  TF_LABEL,
  isTimeframe,
  TIMEFRAME_MS,
  coerceTimeframe,
  createFallbackProvider,
  createPrimaryProvider,
  SOURCES,
  displaySymbol,
  sourceOf,
  normalizeSymbolId,
  timeframesFor,
} from './data';
import { candlesToCsv, downloadText } from './data/csv-export';
import {
  createAuthSession,
  createMarketplaceClient,
  isEmbedded,
  loadPlatformUrl,
  savePlatformUrl,
  type SignalEvent,
} from './market';
import { AuthDialog } from './components/AuthDialog';
import { useAuth } from './state/useAuth';
import { readJson, writeJson } from './lib/storage';
import { applyTheme, getTheme, useThemeRevision } from './theme';
import { resolveKind, type EditorDraft } from './scripts/draft';
import { parseHeader, extractParams } from './scripts/header';
import { LIBRARY_URL_KEY, resolveLibraryUrl } from './scripts/library-url';
import { coerceParams } from './scripts/params';
import { addProjectToStore } from './studio/store';
import { newScriptId, scriptStore, useScriptStore } from './scripts/store';
import { STARTER_SCRIPT } from './scripts/template';
import type { MyScript } from './scripts/types';
import { clearSyncedCrosshair, setSyncedCrosshair } from './state/crosshair';
import {
  addChart,
  applyCellPatch,
  applyPatch,
  canAddChart,
  closeChart,
  deletePreset,
  focusCell,
  loadPreset,
  moveChart,
  renamePreset,
  savePreset,
  setLayoutId,
  setSync,
  setTree,
} from './state/layouts';
import { MAX_CELLS, sameTree } from './state/layoutTree';
import { timeSync } from './state/timeSync';
import { ExchangeDialog } from './components/trade/ExchangeDialog';
import { OrderTicket } from './components/trade/OrderTicket';
import { TradePanel } from './components/trade/TradePanel';
import { useTrading } from './trade/useTrading';
import { History } from './state/history';
import { useCells, type Cell, type UseCellOpts } from './state/useCell';
import { useMarketplace } from './state/useMarketplace';
import {
  WORKSPACE_KEY,
  applyUrlParams,
  makeStudy,
  newScriptStudyId,
  sanitizeWorkspace,
  type CellConfig,
  type ScriptStudyConfig,
  type SidebarTab,
  type StudyConfig,
  type Workspace,
} from './state/workspace';
import type { AddScriptSpec } from './components/Library';
import type { ComputedStudy } from './studies/build';

const LibraryDialog = lazy(() =>
  import('./components/Library').then((m) => ({ default: m.LibraryDialog })),
);
const EditorPanel = lazy(() =>
  import('./components/EditorPanel').then((m) => ({ default: m.EditorPanel })),
);
const StudioView = lazy(() =>
  import('./components/StudioView').then((m) => ({ default: m.StudioView })),
);

type CellTick = NonNullable<UseCellOpts['onTick']>;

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

export function App() {
  const init = useMemo(boot, []);
  // Same state and views on every device; phones get the touch shell (components/phone).
  const form = useFormFactor();
  const phone = form === 'phone';
  const exitConfirm = useAndroidExitConfirm();
  const [ws, setWs] = useState<Workspace>(init.ws);
  const update = useCallback((patch: Partial<Workspace>) => setWs((w) => applyPatch(w, patch)), []);
  useEffect(() => writeJson(WORKSPACE_KEY, ws), [ws]);

  const [forceDemo, setForceDemo] = useState(init.demo);
  const [tool, setTool] = useState<DrawingTool>('crosshair');
  const [dialog, setDialog] = useState<
    | null
    | { kind: 'indicators' }
    | { kind: 'study'; id: string }
    | { kind: 'script'; id: string }
    | { kind: 'settings'; market?: boolean; agents?: boolean }
    | { kind: 'auth' }
    | { kind: 'text'; id: string; text: string }
    | { kind: 'alert'; alertId?: string; price?: number; drawingId?: string }
  >(null);
  const [fullscreen, setFullscreen] = useState(false);
  // Studio (local strategy lab): a full-height view over the workspace; trades it marks land on the chart.
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioKey, setStudioKey] = useState(0); // remounts the Studio after a project is imported from outside
  const [studioMarkers, setStudioMarkers] = useState<Marker[]>([]);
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
  const drawingsRef = useRef<Drawing[]>([]);
  const [marketExtras, setMarketExtras] = useState<{
    studies: ComputedStudy[];
    markers: Marker[];
  } | null>(null);

  // ---------------------------------------------------------------- cells (one chart each)
  const focusedRef = useRef(ws.focused);
  focusedRef.current = ws.focused;
  const syncRef = useRef(ws.sync);
  syncRef.current = ws.sync;
  const tickRef = useRef<CellTick | null>(null);

  const pushHistory = useCallback(() => {
    history.current.push({
      drawings: drawingsRef.current,
      studies: wsRef.current.studies,
      scripts: wsRef.current.scripts,
    });
    setHistoryTick((t) => t + 1);
  }, []);
  const globals = useMemo(
    () => ({
      theme: ws.theme,
      showVolume: ws.showVolume,
      stayInDrawing: ws.stayInDrawing,
      drawingsLocked: ws.drawingsLocked,
      drawingsHidden: ws.drawingsHidden,
      tool,
    }),
    [ws.theme, ws.showVolume, ws.stayInDrawing, ws.drawingsLocked, ws.drawingsHidden, tool],
  );
  const cellHandlers = useMemo(
    () => ({
      onPaneWeights: (i: number, w: Record<string, number>) =>
        setWs((x) => applyCellPatch(x, i, { paneWeights: w })),
      onTool: setTool,
      onTextRequest: (r: { id: string; text: string }) => setDialog({ kind: 'text', ...r }),
      onDrawingsCommit: () => pushHistory(),
      onDrawingsReset: (i: number) => {
        if (i !== focusedRef.current) return;
        history.current.clear();
        setHistoryTick((t) => t + 1);
      },
      onCrosshair: (i: number, info: { time: number | null }) => {
        if (syncRef.current.crosshair) setSyncedCrosshair(i, info.time);
      },
      onTick: ((...a: Parameters<CellTick>) => tickRef.current?.(...a)) as CellTick,
    }),
    [pushHistory],
  );
  const cellOpts = (i: number) => ({
    index: i,
    cfg: ws.cells[i] as CellConfig,
    demo: forceDemo,
    globals,
    extras: i === ws.focused ? marketExtras : null,
    ...cellHandlers,
  });
  const cells = useCells(cellOpts);
  const fc = cells[ws.focused] as Cell;
  const fcRef = useRef(fc);
  fcRef.current = fc;
  const chart = fc.chart;
  const drawings = fc.drawings;
  drawingsRef.current = drawings;
  const selected = fc.selected;
  const autoScale = fc.autoScale;
  // The focused cell's data. `candlesRef` / `version` / `barCount` are what the cell shows (the visible prefix in replay).
  const data = {
    ...fc.data,
    candlesRef: fc.candlesRef,
    version: fc.version,
    barCount: fc.barCount,
  };
  const ready = fc.ready;
  const persistDrawings = fc.persistDrawings;
  const selectedDrawing = useMemo(
    () => drawings.find((d) => d.id === selected) ?? null,
    [drawings, selected],
  );

  const alerts = useAlerts({
    symbol: ws.symbol,
    timeframe: ws.timeframe,
    demo: forceDemo,
    chart,
    drawings,
    toast,
    panelOpen: ws.sidebarTab === 'alerts',
    onOpenPanel: () => update({ sidebarTab: 'alerts' }),
  });
  const [tradeSeen, setTradeSeen] = useState(false);
  const chartColors = getTheme(ws.theme).chart;
  const trading = useTrading({
    demo: forceDemo,
    symbol: ws.symbol,
    cells,
    configs: ws.cells,
    colors: { up: chartColors.up, down: chartColors.down },
    active: tradeSeen || ws.sidebarTab === 'order' || (ws.bottomOpen && ws.bottomTab === 'trade'),
    toast,
  });
  tickRef.current = (symbol, tf, c, closed, candles) => {
    alerts.chartTick(symbol, tf, c, closed, candles);
    trading.chartTick(symbol, c.close);
  };

  // re-applied when the active theme is updated or removed, not only when another is chosen
  const themeRevision = useThemeRevision();
  useEffect(() => {
    applyTheme(getTheme(ws.theme));
  }, [ws.theme, themeRevision]);
  const dp = useDrawingPrefs(chart, ws.magnet, (on) => update({ magnet: on }));
  // Undo history belongs to the focused cell.
  useEffect(() => {
    history.current.clear();
    setHistoryTick((t) => t + 1);
  }, [ws.focused]);

  // Layout "sync time range": the cell under the pointer drives the others.
  useEffect(() => timeSync.enable(ws.sync.time, fcRef.current.chart), [ws.sync.time]);
  // The chart under the pointer may be the one that was just closed.
  useEffect(clearSyncedCrosshair, [ws.tree]);

  // Replay keys (capture phase: they win over the chart's own arrow-key handling while replaying).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const c = fcRef.current;
      if (!c.replay.active && !c.replay.picking) return;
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
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === 'Escape') {
        if (document.querySelector('.layout-grid.dragging')) return; // cancels the drag
        const tl = c.chart?.getTool();
        if (tl && tl !== 'crosshair' && tl !== 'cursor') return; // first Esc leaves the drawing tool
        stop();
        if (c.replay.picking) c.replay.cancelPick();
        else c.replay.exit();
        return;
      }
      const eng = c.replay.engine.current;
      if (!c.replay.active || !eng || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ') {
        if (t?.tagName === 'BUTTON') t.blur();
        stop();
        eng.toggle();
      } else if (e.shiftKey && e.key === 'ArrowRight') {
        stop();
        eng.step(1);
      } else if (e.shiftKey && e.key === 'ArrowLeft') {
        stop();
        eng.step(-1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // ---------------------------------------------------------------- studies
  const setStudies = useCallback(
    (studies: StudyConfig[]) => {
      pushHistory();
      update({ studies });
    },
    [pushHistory, update],
  );

  // ---------------------------------------------------------------- marketplace
  const [platformUrl, setPlatformUrl] = useState(() => loadPlatformUrl(window.location.search));
  const auth = useMemo(
    () => (init.mock ? null : createAuthSession({ platformUrl, embedded: init.embedded })),
    [init.mock, init.embedded, platformUrl],
  );
  const authState = useAuth(auth);
  // A sign-in that failed while the page was away (tampered state, denied) must be visible.
  useEffect(() => {
    if (authState.status === 'error') setDialog({ kind: 'auth' });
  }, [authState.status]);
  // A forced sign-out (refresh token rejected) is announced once; local data is untouched.
  const lastAuthNotice = useRef<string | null>(null);
  useEffect(() => {
    if (authState.status === 'signed-out' && authState.error && !init.embedded) {
      if (lastAuthNotice.current !== authState.error)
        toast({ tone: 'down', title: 'Signed out', body: authState.error });
      lastAuthNotice.current = authState.error;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authState.status, authState.error]);
  const symbolRef = useRef(ws.symbol);
  symbolRef.current = ws.symbol;
  const forceDemoRef = useRef(forceDemo);
  forceDemoRef.current = forceDemo;
  const candlesRef = data.candlesRef;

  const getCandles = useCallback(
    async (symbol: string, interval: string, limit: number): Promise<Candle[]> => {
      const tf = isTimeframe(interval) ? interval : wsRef.current.timeframe;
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
        session: auth,
        signedIn: authState.status === 'signed-in' || authState.status === 'refreshing',
        platformUrl,
        getCandles,
      }),
    [init.mock, init.embedded, auth, authState.status, platformUrl, getCandles],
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
    auth: auth ? authState : null,
  });

  const marketStudies = useMemo(
    () =>
      market.studies.map((s) =>
        hiddenMarket[s.id] ? { ...s, visible: false, spec: { ...s.spec, visible: false } } : s,
      ),
    [market.studies, hiddenMarket],
  );
  const scriptRun = useMemo(() => ({ ...fc.scriptRun, runs: fc.runs }), [fc.scriptRun, fc.runs]);
  const allStudies = useMemo(() => [...fc.studies, ...marketStudies], [fc.studies, marketStudies]);
  // Marketplace overlays are drawn on the focused cell only.
  useEffect(() => {
    setMarketExtras({
      studies: marketStudies,
      markers: studioMarkers.length ? [...market.markers, ...studioMarkers] : market.markers,
    });
  }, [marketStudies, market.markers, studioMarkers]);
  // Alt+S toggles the Studio (also while typing in its editor).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyS') {
        e.preventDefault();
        setStudioOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const disconnect = useCallback(() => {
    void auth?.signOut();
  }, [auth]);

  const siteUrl = client?.siteUrl ?? (init.embedded ? '' : platformUrl);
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
    const canvas = chart.screenshot(
      `${displaySymbol(ws.symbol)} · ${SOURCES[sourceOf(ws.symbol)].short} · ${TF_LABEL[ws.timeframe]}`,
      sub,
    );
    canvas?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      a.href = url;
      a.download = `openwick-${displaySymbol(ws.symbol).replace(/[^A-Za-z0-9._-]+/g, '_')}-${ws.timeframe}-${stamp}.png`;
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
  // ---------------------------------------------------------------- AI agents (desktop app, Settings → AI agents)
  const agentHost = useRef<AgentHost | null>(null);
  agentHost.current = {
    ws: () => wsRef.current,
    cell: () => fcRef.current,
    change: (fn) => flushSync(() => setWs(fn)),
    patch: (patch) => flushSync(() => update(patch)),
    pushHistory,
    setDrawings: (list) => {
      fcRef.current.chart?.setDrawings(list);
      flushSync(() => fcRef.current.persistDrawings(list));
    },
    putScript: (spec) => flushSync(() => addScript(spec, { replace: true, quiet: true })),
    draft: () => draftRef.current,
    patchDraft,
    demo: () => forceDemoRef.current,
    openStudio: () => {
      setDialog(null);
      setStudioOpen(true);
    },
  };
  useEffect(() => {
    if (!agentStore.supported) return;
    let detach: (() => void) | undefined;
    let live = true;
    agentStore.onConnect = (client) =>
      toast({
        title: `${client} is connected`,
        body:
          agentStore.get().mode === 'control'
            ? 'It can see and change your charts, scripts and alerts.'
            : 'It can see your charts, scripts and alerts.',
        onClick: () => setDialog({ kind: 'settings', agents: true }),
      });
    void import('./agent/tools').then(({ TOOL_INFO, createRunner }) => {
      if (!live) return;
      // Every call sees the callbacks of the newest render.
      const host = new Proxy({} as AgentHost, {
        get: (_, key) => (agentHost.current as AgentHost)[key as keyof AgentHost],
      });
      detach = agentStore.attach(createRunner(host), TOOL_INFO);
    });
    return () => {
      live = false;
      detach?.();
      agentStore.onConnect = null;
    };
  }, [toast]);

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

  // A source may lack the current bar size (Coinbase has no 4h): move to the closest one it has.
  const setSymbol = useCallback(
    (raw: string) => {
      const s = normalizeSymbolId(raw) ?? raw; // e.g. a plain `BTCUSDT` from a marketplace signal
      update({ symbol: s, timeframe: coerceTimeframe(s, wsRef.current.timeframe) });
    },
    [update],
  );
  const toggleWatch = useCallback(
    (id: string) =>
      update({
        watchlist: wsRef.current.watchlist.includes(id)
          ? wsRef.current.watchlist.filter((x) => x !== id)
          : [...wsRef.current.watchlist, id],
      }),
    [update],
  );
  /** Download the bars currently visible on the chart as CSV. */
  const exportCsv = useCallback(() => {
    if (!chart) return;
    const range = chart.getVisibleTimeRange();
    const csv = candlesToCsv(candlesRef.current, range);
    if (csv.split('\n').length <= 2)
      return toast({ title: 'Nothing to export', body: 'No bars are visible.' });
    const name = `openwick-${displaySymbol(wsRef.current.symbol).replace(/[^A-Za-z0-9._-]+/g, '_')}-${wsRef.current.timeframe}.csv`;
    downloadText(name, csv);
    toast({ title: 'CSV exported', body: name });
  }, [chart, candlesRef, toast]);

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
  const pricePrec = fc.pricePrec;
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

  const panelView = (tab: SidebarTab | null) => {
    switch (tab) {
      case 'watchlist':
        return (
          <Watchlist
            symbols={ws.watchlist}
            current={ws.symbol}
            demo={forceDemo}
            onSelect={setSymbol}
            onToggle={toggleWatch}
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
            onConnect={() => setDialog({ kind: 'auth' })}
            onRetry={market.retry}
            onSymbol={setSymbol}
          />
        );
      case 'order':
        return (
          <Panel title="Order">
            <OrderTicket t={trading} symbol={ws.symbol} onSymbol={setSymbol} />
          </Panel>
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
      case 'alerts':
        return (
          <AlertsPanel
            state={alerts.state}
            onNew={() => setDialog({ kind: 'alert' })}
            onEdit={(a) => setDialog({ kind: 'alert', alertId: a.id })}
            onToggle={(a) =>
              alertStore.update(a.id, { status: a.status === 'active' ? 'paused' : 'active' })
            }
            onDelete={(a) => alertStore.remove(a.id)}
            onClearHistory={() => alertStore.clearHistory()}
            onSymbol={setSymbol}
          />
        );
      case 'data':
        return (
          <DataWindow
            candlesRef={data.candlesRef}
            version={data.version}
            cell={ws.focused}
            interval={TIMEFRAME_MS[ws.timeframe]}
            studies={allStudies.filter((s) => s.visible)}
            pricePrec={pricePrec}
            symbol={ws.symbol}
          />
        );
      default:
        return null;
    }
  };
  const tradePanel = <TradePanel t={trading} onSymbol={setSymbol} />;
  const sidebar = phone ? null : panelView(ws.sidebarTab);

  const DrawingBar = phone ? PhoneDrawingBar : DrawingSettings;
  const drawingSettings = selectedDrawing && !ws.drawingsLocked && (
    <DrawingBar
      drawing={selectedDrawing}
      chart={chart}
      dp={dp}
      onChange={(patch) => chart?.updateDrawing(selectedDrawing.id, patch)}
      onEditText={() =>
        setDialog({
          kind: 'text',
          id: selectedDrawing.id,
          text: selectedDrawing.text ?? '',
        })
      }
      onDelete={() => chart?.removeDrawing(selectedDrawing.id)}
      onAlert={
        isAlertableDrawing(selectedDrawing.type)
          ? () => setDialog({ kind: 'alert', drawingId: selectedDrawing.id })
          : undefined
      }
    />
  );

  const multi = !('slot' in ws.tree);
  const closeCell = (slot: number) => {
    const { tree } = closeChart(ws, slot);
    setWs((w) => closeChart(w, slot));
    toast({
      title: 'Chart closed',
      body: 'Click to undo.',
      testId: 'toast-chart-closed',
      onClick: () => setWs((w) => (sameTree(w.tree, tree) ? setTree(w, ws.tree) : w)),
    });
  };
  const noSplit = (side: 'right' | 'bottom') =>
    !canAddChart(ws)
      ? `Up to ${MAX_CELLS} charts`
      : canSplit(fc, side)
        ? null
        : 'This chart is too small to split';
  const chartGrid = (
    <>
      <DrawingOverlay
        chart={chart}
        dp={dp}
        drawings={drawings}
        onTool={setTool}
        onEditText={(id) =>
          setDialog({ kind: 'text', id, text: drawings.find((x) => x.id === id)?.text ?? '' })
        }
      />
      <LayoutGrid
        tree={ws.tree}
        onTree={(t) => setWs((w) => setTree(w, t))}
        onMove={(slot, target, zone) => setWs((w) => moveChart(w, slot, target, zone))}
        render={(i, grip) => {
          const c = cells[i] as Cell;
          const cf = ws.cells[i] as CellConfig;
          const isFocus = i === ws.focused;
          return (
            <ChartCell
              cell={c}
              symbol={cf.symbol}
              tfLabel={TF_LABEL[cf.timeframe]}
              showVolume={ws.showVolume}
              focused={isFocus}
              multi={multi}
              tools={
                // Not in the way of the clicks that draw.
                (tool === 'crosshair' || tool === 'cursor') && (
                  <ChartTools
                    cell={c}
                    symbol={cf.symbol}
                    multi={multi}
                    full={!canAddChart(ws)}
                    grip={grip}
                    onSplit={(side) => setWs((w) => addChart(w, i, side))}
                    onClose={() => closeCell(i)}
                  />
                )
              }
              legendStudies={isFocus ? allStudies : c.studies}
              syncCrosshair={ws.sync.crosshair}
              onFocus={() => setWs((w) => focusCell(w, i))}
              onToggle={toggleStudy}
              onSettings={studySettings}
              onRemove={removeStudy}
              onUseDemo={() => setForceDemo(true)}
            />
          );
        }}
      />
    </>
  );

  const strategyView = (
    <StrategyPanel entries={strategyEntries} tfLabel={TF_LABEL[ws.timeframe]} symbol={ws.symbol} />
  );
  const editorView = (
    <Suspense fallback={<div className="bp-empty">Loading the editor…</div>}>
      <EditorPanel
        draft={draft}
        mine={scriptsState.mine}
        onChart={ws.scripts.some((s) => s.scriptId === `my:${draft.id}`)}
        onChartRun={
          scriptRun.runs[ws.scripts.find((s) => s.scriptId === `my:${draft.id}`)?.id ?? '']
        }
        onChange={patchDraft}
        onRun={runDraft}
        onSave={saveDraft}
        onNew={newDraft}
        onOpen={openMine}
      />
    </Suspense>
  );
  const layoutMenu = (
    <LayoutMenu
      tree={ws.tree}
      noRight={noSplit('right')}
      noBelow={noSplit('bottom')}
      onAdd={(side) => setWs((w) => addChart(w, w.focused, side))}
      onClose={() => closeCell(ws.focused)}
      sync={ws.sync}
      presets={ws.presets}
      onLayout={(id) => setWs((w) => setLayoutId(w, id))}
      onSync={(sp) => setWs((w) => setSync(w, sp))}
      onSave={(name) => setWs((w) => savePreset(w, name))}
      onLoad={(id) => setWs((w) => loadPreset(w, id))}
      onRename={(id, name) => setWs((w) => renamePreset(w, id, name))}
      onDelete={(id) => setWs((w) => deletePreset(w, id))}
    />
  );
  const live = ready && !fc.replay.active ? data.live : 'offline';

  return (
    <div className={`app${phone ? ' app-phone' : ''}`}>
      {phone ? (
        <PhoneShell
          symbol={ws.symbol}
          timeframe={ws.timeframe}
          favourites={ws.favouriteTimeframes}
          supportedTimeframes={timeframesFor(ws.symbol)}
          chartType={ws.chartType}
          live={live}
          watchlist={ws.watchlist}
          onToggleWatch={toggleWatch}
          onSymbol={setSymbol}
          onTimeframe={(timeframe) => update({ timeframe })}
          onFavourites={(favouriteTimeframes) => update({ favouriteTimeframes })}
          onChartType={(chartType) => update({ chartType })}
          onIndicators={() => setDialog({ kind: 'indicators' })}
          onAlert={() => setDialog({ kind: 'alert' })}
          canUndo={history.current.canUndo}
          canRedo={history.current.canRedo}
          onUndo={undo}
          onRedo={redo}
          tool={tool}
          dp={dp}
          stay={ws.stayInDrawing}
          locked={ws.drawingsLocked}
          hidden={ws.drawingsHidden}
          onTool={setTool}
          onStay={() => update({ stayInDrawing: !ws.stayInDrawing })}
          onLock={() => update({ drawingsLocked: !ws.drawingsLocked })}
          onHide={() => update({ drawingsHidden: !ws.drawingsHidden })}
          onDeleteAll={() => chart?.removeAllDrawings()}
          chart={chartGrid}
          drawingSettings={drawingSettings}
          replayBar={<ReplayBar cell={fc} />}
          watchlistView={panelView('watchlist')}
          alertsView={panelView('alerts')}
          signalsView={panelView('signals')}
          signalsLogView={
            <SignalsLog
              signals={market.recent}
              connected={market.state.status === 'ready'}
              onSymbol={setSymbol}
            />
          }
          tradeView={
            <>
              <OrderTicket t={trading} symbol={ws.symbol} onSymbol={setSymbol} />
              {trading.state.status === 'ready' && tradePanel}
            </>
          }
          strategyView={strategyView}
          editorView={editorView}
          objectsView={panelView('objects')}
          dataView={panelView('data')}
          alertBadge={alerts.unseen}
          signalBadge={unseen}
          onSeen={(what) =>
            what === 'alerts'
              ? alerts.clearUnseen()
              : what === 'trade'
                ? setTradeSeen(true)
                : setUnseen(0)
          }
          scaleMode={ws.scaleMode}
          autoScale={autoScale}
          onScaleMode={(scaleMode) => update({ scaleMode })}
          onAuto={() => chart?.setAutoScale(true)}
          layoutMenu={layoutMenu}
          replayButton={<ReplayButton cell={fc} />}
          onScreenshot={screenshot}
          onExportCsv={exportCsv}
          onSettings={() => setDialog({ kind: 'settings' })}
          market={market.state}
          marketMode={client?.mode ?? null}
          siteUrl={siteUrl}
          onConnect={() => setDialog({ kind: 'auth' })}
          onDisconnect={disconnect}
        />
      ) : (
        <>
          <TopBar
            symbol={ws.symbol}
            timeframe={ws.timeframe}
            favourites={ws.favouriteTimeframes}
            chartType={ws.chartType}
            canUndo={history.current.canUndo}
            canRedo={history.current.canRedo}
            fullscreen={fullscreen}
            market={market.state}
            marketMode={client?.mode ?? null}
            loginUrl={loginUrl}
            siteUrl={siteUrl}
            live={live}
            supportedTimeframes={timeframesFor(ws.symbol)}
            watchlist={ws.watchlist}
            onToggleWatch={toggleWatch}
            onExportCsv={exportCsv}
            tools={
              <>
                {layoutMenu}
                <ReplayButton cell={fc} />
              </>
            }
            onSymbol={setSymbol}
            onTimeframe={(timeframe) => update({ timeframe })}
            onFavourites={(favouriteTimeframes) => update({ favouriteTimeframes })}
            onChartType={(chartType) => update({ chartType })}
            onIndicators={() => setDialog({ kind: 'indicators' })}
            onAlert={() => setDialog({ kind: 'alert' })}
            onUndo={undo}
            onRedo={redo}
            onScreenshot={screenshot}
            onFullscreen={toggleFullscreen}
            onSettings={() => setDialog({ kind: 'settings' })}
            studio={studioOpen}
            onStudio={() => setStudioOpen((o) => !o)}
            onConnect={() => setDialog({ kind: 'auth' })}
            onDisconnect={disconnect}
          />
          <div className="workspace">
            <DrawingToolbar
              tool={tool}
              dp={dp}
              stay={ws.stayInDrawing}
              locked={ws.drawingsLocked}
              hidden={ws.drawingsHidden}
              onTool={setTool}
              onStay={() => update({ stayInDrawing: !ws.stayInDrawing })}
              onLock={() => update({ drawingsLocked: !ws.drawingsLocked })}
              onHide={() => update({ drawingsHidden: !ws.drawingsHidden })}
              onDeleteAll={() => chart?.removeAllDrawings()}
            />
            <div className="center">
              {drawingSettings}
              {chartGrid}
              <ReplayBar cell={fc} />
              <BottomPanel
                open={ws.bottomOpen}
                tab={ws.bottomTab}
                strategyCount={strategyEntries.length}
                tradeView={tradePanel}
                strategyView={strategyView}
                editorView={editorView}
                signals={market.recent}
                connected={market.state.status === 'ready'}
                scaleMode={ws.scaleMode}
                autoScale={autoScale}
                onTab={(bottomTab) =>
                  // The ticket belongs to the Trade tab.
                  update(bottomTab === 'trade' ? { bottomTab, sidebarTab: 'order' } : { bottomTab })
                }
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
              alertBadge={alerts.unseen}
              onTab={(sidebarTab) => {
                if (sidebarTab === 'signals') setUnseen(0);
                if (sidebarTab === 'alerts') alerts.clearUnseen();
                update({ sidebarTab });
              }}
            />
          </div>
        </>
      )}

      {dialog?.kind === 'indicators' && (
        <Suspense fallback={null}>
          <LibraryDialog
            libraryUrl={libraryUrl}
            feed={market.feed}
            market={market.state}
            marketEnabled={ws.marketOverlays}
            browseUrl={browseUrl}
            loginUrl={loginUrl}
            siteUrl={siteUrl || platformUrl}
            onConnect={() => setDialog({ kind: 'auth' })}
            onOpenInStudio={
              phone
                ? undefined
                : (l) => {
                    if (!addProjectToStore(l.title, l.files)) {
                      toast({
                        title: 'Could not open in Studio',
                        body: 'You have reached the project limit. Delete a project and try again.',
                      });
                      return;
                    }
                    setDialog(null);
                    setStudioKey((k) => k + 1);
                    setStudioOpen(true);
                  }
            }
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
      {dialog?.kind === 'alert' && (
        <AlertDialog
          alert={alerts.state.alerts.find((a) => a.id === dialog.alertId)}
          symbol={ws.symbol}
          timeframe={ws.timeframe}
          lastPrice={data.candlesRef.current[data.candlesRef.current.length - 1]?.close ?? null}
          price={dialog.price}
          drawingId={dialog.drawingId}
          drawings={drawings}
          onClose={() => setDialog(null)}
          onSave={(a, isNew) => {
            if (isNew) alertStore.add(a);
            else alertStore.update(a.id, a);
            setDialog(null);
            update({ sidebarTab: 'alerts' });
            alerts.clearUnseen();
          }}
        />
      )}
      <AlertAxisMenu chart={chart} onAdd={(price) => setDialog({ kind: 'alert', price })} />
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
          signedIn={authState.status === 'signed-in'}
          platformUrl={platformUrl}
          onPlatformUrl={(u) => {
            const n = savePlatformUrl(u);
            if (n && n !== platformUrl) {
              auth?.dispose(); // in-memory session only; stored credentials belong to the old URL
              setPlatformUrl(n);
            }
            return n !== null;
          }}
          onOpenAuth={() => setDialog({ kind: 'auth' })}
          focusMarket={dialog.market === true}
          focusAgents={dialog.agents === true}
          libraryUrl={libSetting}
          libraryUrlLocked={libraryUrlLocked}
          onLibraryUrl={(u) => {
            setLibSetting(u);
            writeJson(LIBRARY_URL_KEY, u);
          }}
          onTheme={(theme) => update({ theme })}
          onVolume={(showVolume) => update({ showVolume })}
          onDisconnect={disconnect}
          onClose={() => setDialog(null)}
        />
      )}
      {exitConfirm.open && (
        <ExitConfirmDialog onCancel={exitConfirm.close} onExit={exitConfirm.exitApp} />
      )}
      {dialog?.kind === 'auth' && auth && (
        <AuthDialog
          session={auth}
          state={authState}
          platformUrl={platformUrl}
          embedded={init.embedded}
          onClose={() => setDialog(null)}
        />
      )}
      {studioOpen && !phone && (
        <Suspense fallback={<div className="bp-empty">Loading the Studio…</div>}>
          <StudioView
            key={studioKey}
            candlesRef={data.candlesRef}
            symbol={ws.symbol}
            timeframe={ws.timeframe}
            ready={ready}
            barCount={data.barCount}
            hasMarkers={studioMarkers.length > 0}
            onMarkers={setStudioMarkers}
            onClose={() => setStudioOpen(false)}
            siteUrl={siteUrl || platformUrl}
          />
        </Suspense>
      )}
      <ExchangeDialog x={trading.exchange} symbol={ws.symbol} />
      <Toasts toasts={toasts} onDismiss={dismiss} />
      <TooltipLayer />
    </div>
  );
}
