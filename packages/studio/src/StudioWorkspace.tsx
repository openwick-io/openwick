import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as RPointerEvent, ReactNode } from 'react';
import { ENTRY, basename, dirname, validatePath } from './paths';
import { kindOf, scanParams } from './analysis';
import type { RunOut } from './analysis';
import type { Bar } from './engine-types';
import { addDataset, loadBars, useDatasets } from './datasets';
import type { DatasetMeta } from './datasets';
import { CodeEditor } from './CodeEditor';
import type { CodeApi } from './CodeEditor';
import { FileTree } from './FileTree';
import type { TreeOps } from './FileTree';
import { QuickOpen } from './QuickOpen';
import { Modal } from './Modal';
import { SxI } from './icons';
import {
  BacktestPanel,
  ConsolePanel,
  MAX_RUN_BARS,
  ParamsPanel,
  PreviewPanel,
  ProblemsPanel,
  RunControls,
} from './Panels';
import type { LogEntry, Problem, RunState, RunWindow } from './Panels';

/** One file of the open project. */
export interface WorkspaceFile {
  id: string;
  path: string;
  body: string;
  /** Has changes that are not saved yet. */
  dirty?: boolean;
  /** The file could not be read (for example an encrypted file whose key is missing). Shown instead of the editor. */
  broken?: string | null;
}

/** Where the project's files live. The workspace only reads `files` and calls these to change them. */
export interface WorkspaceProject {
  files: WorkspaceFile[];
  /** A limit hit while editing (file or project too large); shown in Problems. */
  sizeError?: string | null;
  setBody(id: string, body: string): void;
  /** Creates a file and returns its id. */
  createFile(path: string, body: string): string;
  rename(id: string, path: string): void;
  remove(id: string): void;
  /** Saves everything now (Ctrl/Cmd + S). */
  flush(): Promise<void>;
}

export type EngineIssue = { file: string | null; line: number | null; message: string };
export type RunInput = {
  bars: Bar[];
  symbol: string;
  interval: string;
  params: Record<string, number | boolean | string>;
  kind: 'strategy' | 'indicator';
};

/** Where scripts are checked and run: the engine on a server (openwick.io) or in this browser (the app). */
export interface RunHost {
  /** Checks syntax and load() targets. `{ ok: null }` means no verdict (cancelled, offline). */
  compile(
    files: Record<string, string>,
  ): Promise<{ ok: true } | { ok: false; issue: EngineIssue } | { ok: null }>;
  run(files: Record<string, string>, input: RunInput): Promise<RunOut>;
}

/** An extra tab in the bottom/right panel (the website adds "Listing"). */
export interface StudioPanelDef {
  id: string;
  label: string;
  render(): ReactNode;
}

export interface StudioWorkspaceProps {
  /** Identifies the project for settings kept in this browser (parameter values). */
  id: string;
  project: WorkspaceProject;
  runner: RunHost;
  name: string;
  /** Without it the project name is read-only. */
  onRename?: (name: string) => Promise<void>;
  /** Slots of the title bar and status bar, and dialogs the host shows over the workspace. */
  back?: ReactNode;
  nameAside?: ReactNode;
  headerEnd?: ReactNode;
  toolsEnd?: ReactNode;
  statusStart?: ReactNode;
  statusEnd?: ReactNode;
  overlays?: ReactNode;
  extraPanels?: StudioPanelDef[];
  /** Turns an error from `runner` into the text shown to the user. */
  formatError?: (e: unknown) => string;
  /** Test data the host offers besides uploaded CSVs (the app offers the candles on its chart). Listed first. */
  extraData?: ExtraData[];
  /** Called after every finished run, so the host can use the result (the app puts the trades on its chart). */
  onRun?: (run: RunState) => void;
  /** Replaces the line under the run bar (the app says that everything runs on this device). */
  runNote?: string;
}

/** A test data set the host provides. `load` returns the candles when a run needs them. */
export type ExtraData = DatasetMeta & { load(): Promise<Bar[]> };

/* ───────────────────────── helpers ───────────────────────── */

const LS = (k: string, d: number) => {
  try {
    const n = Number(localStorage.getItem(k));
    return n > 0 ? n : d;
  } catch {
    return d;
  }
};
const saveLS = (k: string, v: string | number) => {
  try {
    localStorage.setItem(k, String(v));
  } catch {
    /* ignore */
  }
};
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
const loadLS = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

function Resizer({
  dir,
  onDrag,
  onEnd,
}: {
  dir: 'v' | 'h';
  onDrag: (d: number) => void;
  onEnd?: () => void;
}) {
  const start = (e: RPointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let last = dir === 'v' ? e.clientX : e.clientY;
    const move = (ev: PointerEvent) => {
      const cur = dir === 'v' ? ev.clientX : ev.clientY;
      onDrag(cur - last);
      last = cur;
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      onEnd?.();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  return (
    <div
      className={`sx-resizer ${dir}`}
      role="separator"
      aria-orientation={dir === 'v' ? 'vertical' : 'horizontal'}
      onPointerDown={start}
    />
  );
}

type PanelId = string;
const BUILT_IN: { id: string; label: string }[] = [
  { id: 'problems', label: 'Problems' },
  { id: 'console', label: 'Console' },
  { id: 'preview', label: 'Preview' },
  { id: 'backtest', label: 'Strategy test' },
  { id: 'params', label: 'Params' },
];

/* ───────────────────────── the workspace ───────────────────────── */

export function StudioWorkspace({
  id,
  project,
  runner,
  name,
  onRename,
  back,
  nameAside,
  headerEnd,
  toolsEnd,
  statusStart,
  statusEnd,
  overlays,
  extraPanels = [],
  formatError = (e) => (e as Error).message,
  extraData,
  onRun,
  runNote,
}: StudioWorkspaceProps) {
  const snap = project;
  const filesRef = useRef(snap.files);
  filesRef.current = snap.files;
  const runnerRef = useRef(runner);
  runnerRef.current = runner;
  const formatRef = useRef(formatError);
  formatRef.current = formatError;
  const panelDefs = useMemo(
    () => [...BUILT_IN, ...extraPanels.map((p) => ({ id: p.id, label: p.label }))],
    [extraPanels],
  );
  const paramKey = `ow_studio_params:${id}`;

  // ---- layout ----
  const [treeW, setTreeW] = useState(() => LS('ow_sx_treew', 248));
  const [dock, setDock] = useState<'bottom' | 'right'>(() =>
    localStorage.getItem('ow_sx_dock') === 'right' ? 'right' : 'bottom',
  );
  const [panelH, setPanelH] = useState(() => LS('ow_sx_panelh', 340));
  const [panelW, setPanelW] = useState(() => LS('ow_sx_panelw', 520));
  const [panelOpen, setPanelOpen] = useState(true);
  const [panel, setPanel] = useState<PanelId>('preview');

  // ---- tabs / editors ----
  const first = snap.files.find((f) => f.path === ENTRY) ?? snap.files[0];
  const [tabs, setTabs] = useState<string[]>(() => (first ? [first.id] : []));
  const [active, setActive] = useState<string | null>(first?.id ?? null);
  const [emptyDirs, setEmptyDirs] = useState<string[]>([]);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [jump, setJump] = useState<{ id: string; line: number; n: number } | undefined>();
  const apiRefs = useRef(new Map<string, { current: CodeApi | null }>());
  const apiRef = (id: string) => {
    let r = apiRefs.current.get(id);
    if (!r) apiRefs.current.set(id, (r = { current: null }));
    return r;
  };

  const filesById = useMemo(() => new Map(snap.files.map((f) => [f.id, f])), [snap.files]);
  const byPath = useMemo(() => new Map(snap.files.map((f) => [f.path, f])), [snap.files]);
  // drop tabs of files that vanished (deleted/server-side)
  useEffect(() => {
    setTabs((t) => {
      const keep = t.filter((id) => filesById.has(id));
      return keep.length === t.length ? t : keep;
    });
    setActive((a) => (a && filesById.has(a) ? a : null));
  }, [filesById]);
  useEffect(() => {
    if (!active && tabs.length) setActive(tabs[tabs.length - 1]!);
  }, [active, tabs]);

  const openFile = useCallback((id: string) => {
    setTabs((t) => (t.includes(id) ? t : [...t, id]));
    setActive(id);
  }, []);
  const closeTab = (id: string) => {
    setTabs((t) => {
      const i = t.indexOf(id);
      const next = t.filter((x) => x !== id);
      if (active === id) setActive(next[Math.min(i, next.length - 1)] ?? null);
      return next;
    });
  };
  const goTo = useCallback(
    (file: string | null, line: number | null) => {
      const f = (file && byPath.get(file)) || (!file ? byPath.get(ENTRY) : undefined);
      if (!f) return;
      openFile(f.id);
      if (line) setTimeout(() => setJump((j) => ({ id: f.id, line, n: (j?.n ?? 0) + 1 })), 30);
    },
    [byPath, openFile],
  );

  // ---- file operations ----
  const [confirm, setConfirm] = useState<null | { path: string; isDir: boolean; ids: string[] }>(
    null,
  );
  const ops: TreeOps = useMemo(
    () => ({
      open: openFile,
      createFile: (path) => {
        const fid = project.createFile(path, '');
        openFile(fid);
        setTimeout(() => apiRef(fid).current?.focus(), 60);
      },
      createFolder: (path) => setEmptyDirs((d) => (d.includes(path) ? d : [...d, path])),
      move: (from, to, isDir) => {
        if (from === to) return null;
        const files = filesRef.current;
        if (from === ENTRY) return "main.star is the entry point and can't be renamed or moved.";
        const affected = files.filter((f) =>
          isDir ? f.path.startsWith(from + '/') : f.path === from,
        );
        if (isDir && (to === from || to.startsWith(from + '/')))
          return "A folder can't be moved into itself.";
        const ids = new Set(affected.map((f) => f.id));
        const others = files.filter((f) => !ids.has(f.id)).map((f) => f.path);
        const renamed: [string, string][] = affected.map((f) => [
          f.id,
          isDir ? to + f.path.slice(from.length) : to,
        ]);
        for (const [, np] of renamed) {
          const bad = validatePath(np, others);
          if (bad) return bad;
          others.push(np);
        }
        if (isDir && !affected.length && others.some((p) => p === to || p.startsWith(to + '/')))
          return 'That folder already exists.';
        renamed.forEach(([fid, np]) => project.rename(fid, np));
        setEmptyDirs((d) =>
          d.map((x) => (x === from || x.startsWith(from + '/') ? to + x.slice(from.length) : x)),
        );
        return null;
      },
      remove: (path, isDir) => {
        const files = filesRef.current;
        const ids = files
          .filter((f) => (isDir ? f.path.startsWith(path + '/') : f.path === path))
          .map((f) => f.id);
        if (!ids.length && isDir)
          return setEmptyDirs((d) => d.filter((x) => x !== path && !x.startsWith(path + '/')));
        setConfirm({ path, isDir, ids });
      },
    }),
    [project, openFile],
  );
  const doDelete = () => {
    if (!confirm) return;
    confirm.ids.forEach((fid) => project.remove(fid));
    setEmptyDirs((d) => d.filter((x) => x !== confirm.path && !x.startsWith(confirm.path + '/')));
    setConfirm(null);
  };

  // ---- compile (Problems) and run: the host decides where the engine runs ----
  const contents = useMemo(() => {
    const o: Record<string, string> = {};
    for (const f of snap.files) if (!f.broken) o[f.path] = f.body;
    return o;
  }, [snap.files]);
  const contentKey = useMemo(() => JSON.stringify(contents), [contents]);
  const defs = useMemo(() => scanParams(contents), [contents]);
  const kind = useMemo(() => kindOf(contents), [contents]);

  const [compileIssue, setCompileIssue] = useState<Problem | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (!snap.files.length) return;
    setChecking(true);
    const t = setTimeout(async () => {
      const r = await runnerRef.current.compile(contents);
      if (r.ok === true) setCompileIssue(null);
      else if (r.ok === false)
        setCompileIssue({
          file: r.issue.file,
          line: r.issue.line,
          message: r.issue.message,
          source: 'compile',
        });
      setChecking(false);
    }, 900);
    return () => clearTimeout(t);
  }, [contentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const [vals, setVals] = useState<Record<string, number | boolean | string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(paramKey) ?? '{}');
    } catch {
      return {};
    }
  });
  const setParam = (name: string, val: number | boolean | string) =>
    setVals((p) => {
      const n = { ...p, [name]: val };
      saveLS(paramKey, JSON.stringify(n));
      return n;
    });
  const paramValues = useMemo(
    () =>
      Object.fromEntries(defs.map((d) => [d.name, vals[d.name] ?? d.def])) as Record<
        string,
        number | boolean | string
      >,
    [defs, vals],
  );

  // Test data: CSVs the user uploaded (kept in this browser). The Studio never fetches market data by itself; a run sends
  // the selected bars to the Worker, which runs the engine and keeps nothing.
  const uploaded = useDatasets();
  const datasets = useMemo(
    () =>
      uploaded ? [...(extraData ?? []), ...uploaded] : extraData?.length ? [...extraData] : null,
    [uploaded, extraData],
  );
  const [cfg, setCfg] = useState<{ dataset: string | null; window: RunWindow }>(() => ({
    dataset: loadLS('ow_studio_dataset'),
    window: '1000',
  }));
  const dsId = datasets?.some((d) => d.id === cfg.dataset)
    ? cfg.dataset
    : (datasets?.[0]?.id ?? null);
  const ds = datasets?.find((d) => d.id === dsId) ?? null;
  const [uploadMsg, setUploadMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const upload = async (f: File) => {
    setUploadMsg(null);
    try {
      const r = await addDataset(f);
      if (!r.ok) return setUploadMsg({ ok: false, text: r.error });
      setCfg((c0) => ({ ...c0, dataset: r.meta.id }));
      saveLS('ow_studio_dataset', r.meta.id);
      const warn = r.preview.warnings.length
        ? ` ${r.preview.warnings.length} note${r.preview.warnings.length > 1 ? 's' : ''}: ${r.preview.warnings[0]!.message}`
        : '';
      setUploadMsg({
        ok: true,
        text: `Added ${r.meta.rows.toLocaleString()} bars (${r.meta.interval ?? 'irregular interval'}).${warn}`,
      });
    } catch (e) {
      setUploadMsg({ ok: false, text: (e as Error).message });
    }
  };
  const [run, setRun] = useState<RunState>({
    status: 'idle',
    bars: [],
    symbol: '',
    interval: '',
    stale: false,
  });
  const [runKey, setRunKey] = useState('');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logId = useRef(0);
  const addLogs = (items: { kind: LogEntry['kind']; text: string }[]) =>
    setLogs((l) =>
      [...l, ...items.map((i) => ({ ...i, id: ++logId.current, t: Date.now() }))].slice(-500),
    );
  const running = useRef(false);

  const doRun = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const files = contents;
    const key = contentKey + JSON.stringify(paramValues);
    setRun((r) => ({ ...r, status: 'running', error: undefined }));
    setPanelOpen(true);
    setPanel((p) => (p === 'preview' || p === 'backtest' || p === 'console' ? p : 'preview'));
    try {
      if (!ds) throw new Error('Upload a CSV with candles first (Upload CSV in the run bar).');
      const extra = extraData?.find((x) => x.id === ds.id);
      const all = extra ? await extra.load() : await loadBars(ds.id);
      const bars = all.slice(-Math.min(Number(cfg.window) || 1000, MAX_RUN_BARS));
      const interval = ds.interval ?? '';
      addLogs([
        {
          kind: 'info',
          text: `Run on ${ds.name} · ${bars.length.toLocaleString()} bars${interval ? ' · ' + interval : ''} · ${Object.keys(files).length} file(s)`,
        },
      ]);
      const result = await runnerRef.current.run(files, {
        bars,
        symbol: ds.name,
        interval,
        params: paramValues,
        kind,
      });
      setRunKey(key);
      const done: RunState = {
        status: result.error ? 'error' : 'ok',
        result,
        bars,
        symbol: ds.name,
        interval,
        at: Date.now(),
        stale: false,
      };
      setRun(done);
      onRun?.(done);
      addLogs([
        ...result.logs.map((text) => ({ kind: 'log' as const, text })),
        result.error
          ? {
              kind: 'error',
              text: `${result.error.file ?? ''}${result.error.line ? ':' + result.error.line : ''} ${result.error.message}`.trim(),
            }
          : {
              kind: 'info',
              text: `Done in ${result.duration_ms} ms: ${result.signals.length} signals, ${result.plots.length} plots`,
            },
      ]);
      if (result.error) setPanel('problems');
    } catch (e) {
      const m = formatRef.current(e);
      setRun((r) => ({ ...r, status: 'error', error: m }));
      addLogs([{ kind: 'error', text: m }]);
    } finally {
      running.current = false;
    }
  }, [contents, contentKey, paramValues, cfg, kind, ds, extraData, onRun]);

  const problems = useMemo<Problem[]>(() => {
    const out: Problem[] = [];
    if (compileIssue) out.push(compileIssue);
    const re = run.result?.error;
    if (re && runKey && !compileIssue)
      out.push({
        file: re.file ?? (Object.keys(contents).length === 1 ? Object.keys(contents)[0]! : ENTRY),
        line: re.line,
        message: re.message,
        source: 'run',
      });
    if (snap.sizeError)
      out.push({
        file: null,
        line: null,
        message: snap.sizeError + ' Autosave is paused for oversized files.',
        source: 'compile',
      });
    return out;
  }, [compileIssue, run.result, runKey, snap.sizeError, contents]);
  const stale = run.status !== 'idle' && runKey !== contentKey + JSON.stringify(paramValues);
  const shownRun = { ...run, stale };

  // ---- save ----
  const saveNow = useCallback(() => void project.flush(), [project]);

  // ---- dialogs ----
  const [quick, setQuick] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        saveNow();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void doRun();
      } else if (k === 'p' && !e.shiftKey) {
        e.preventDefault();
        setQuick(true);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [saveNow, doRun]);

  // ---- rename project ----
  const [renaming, setRenaming] = useState<string | null>(null);
  const [nameErr, setNameErr] = useState('');
  const commitName = async () => {
    if (renaming === null) return;
    const n = renaming.trim();
    setRenaming(null);
    if (!n || n === name || !onRename) return;
    try {
      await onRename(n);
    } catch (e) {
      setNameErr(formatError(e));
    }
  };

  // ---- derived ----
  const treeFiles = useMemo(
    () => snap.files.map((f) => ({ id: f.id, path: f.path, dirty: !!f.dirty, broken: !!f.broken })),
    [snap.files],
  );
  const activeFile = active ? filesById.get(active) : undefined;
  const errCount = problems.length;
  const controls = (
    <RunControls
      datasets={datasets}
      dataset={dsId}
      window={cfg.window}
      onChange={(p) => {
        if (p.dataset) saveLS('ow_studio_dataset', p.dataset);
        setCfg((c0) => ({ ...c0, ...p }));
      }}
      onUpload={(f) => void upload(f)}
      onRun={() => void doRun()}
      running={run.status === 'running'}
      uploadMsg={uploadMsg}
      note={runNote}
    />
  );

  const dragTree = (d: number) => setTreeW((w) => clamp(w + d, 170, 520));
  const dragPanel = (d: number) =>
    dock === 'bottom'
      ? setPanelH((h) => clamp(h - d, 120, window.innerHeight - 200))
      : setPanelW((w) => clamp(w - d, 320, window.innerWidth - 560));

  return (
    <div
      className="sx-ide"
      style={{
        ['--tree-w' as string]: `${treeW}px`,
        ['--panel-h' as string]: `${panelH}px`,
        ['--panel-w' as string]: `${panelW}px`,
      }}
      data-dock={dock}
    >
      {/* title bar */}
      <header className="sx-top">
        {back}
        <span className="sx-sep" />
        {renaming === null ? (
          <button
            className="sx-pname"
            onClick={() => onRename && setRenaming(name)}
            title={onRename ? 'Rename project' : undefined}
            disabled={!onRename}
          >
            {name} {onRename && <SxI name="pencil" size={12} />}
          </button>
        ) : (
          <input
            className="sx-pname-in"
            autoFocus
            aria-label="Project name"
            value={renaming}
            maxLength={80}
            onChange={(e) => setRenaming(e.target.value)}
            onBlur={() => void commitName()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitName();
              if (e.key === 'Escape') setRenaming(null);
            }}
          />
        )}
        {nameErr && <span className="ed-err small">{nameErr}</span>}
        {nameAside}
        <span className="spacer" />
        {headerEnd}
        <button
          className="btn btn-primary btn-sm"
          onClick={() => void doRun()}
          disabled={run.status === 'running'}
          title="Run (Ctrl/Cmd + Enter)"
        >
          <SxI name="play" size={12} /> Run
        </button>
        {toolsEnd}
        <button
          className="btn btn-quiet btn-sm"
          onClick={() => setQuick(true)}
          title="Go to file (Ctrl/Cmd + P)"
          aria-label="Go to file"
        >
          <SxI name="search" size={14} />
        </button>
      </header>

      <div className="sx-main">
        <aside className="sx-side" style={{ width: treeW }}>
          <FileTree files={treeFiles} emptyDirs={emptyDirs} activeId={active} ops={ops} />
        </aside>
        <Resizer dir="v" onDrag={dragTree} onEnd={() => saveLS('ow_sx_treew', treeW)} />

        <div className="sx-work">
          <div className="sx-editor-col">
            <div className="sx-tabs" role="tablist" aria-label="Open files">
              {tabs.map((id) => {
                const f = filesById.get(id);
                if (!f) return null;
                const err = problems.some((p) => p.file === f.path);
                return (
                  <div
                    key={id}
                    role="tab"
                    aria-selected={id === active}
                    className={`sx-tab ${id === active ? 'on' : ''}`}
                    onClick={() => setActive(id)}
                    onAuxClick={(e) => e.button === 1 && closeTab(id)}
                    data-path={f.path}
                    tabIndex={0}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setActive(id)}
                  >
                    <SxI name="fileCode" size={13} />
                    <span className={err ? 'sx-err' : ''} title={f.path}>
                      {basename(f.path)}
                    </span>
                    {dirname(f.path) && <span className="sx-tab-dir">{dirname(f.path)}</span>}
                    {f.dirty ? (
                      <span
                        className="sx-dot"
                        title="Unsaved changes"
                        aria-label="Unsaved changes"
                      />
                    ) : null}
                    <button
                      type="button"
                      className="sx-tab-x"
                      aria-label={`Close ${f.path}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(id);
                      }}
                    >
                      <SxI name="x" size={11} />
                    </button>
                  </div>
                );
              })}
              <span className="spacer" />
            </div>

            <div className="sx-editors">
              {tabs.length === 0 && (
                <div className="sx-welcome">
                  <SxI name="fileCode" size={32} />
                  <p>Open a file from the tree, or press</p>
                  <p>
                    <span className="kbd">Ctrl</span> <span className="kbd">P</span> to jump to one.
                  </p>
                </div>
              )}
              {tabs.map((id) => {
                const f = filesById.get(id);
                if (!f) return null;
                const errLine = problems.find((p) => p.file === f.path && p.line)?.line ?? null;
                return (
                  <div key={id} className="sx-ed" hidden={id !== active}>
                    {f.broken ? (
                      <p className="form-error" style={{ margin: 16 }}>
                        {f.broken}
                      </p>
                    ) : (
                      <CodeEditor
                        value={f.body}
                        onChange={(b) => project.setBody(id, b)}
                        errorLine={errLine ? Math.min(errLine, f.body.split('\n').length) : null}
                        onSave={saveNow}
                        onRun={() => void doRun()}
                        onQuickOpen={() => setQuick(true)}
                        onCursor={(line, col) => id === active && setCursor({ line, col })}
                        jump={jump?.id === id ? { line: jump.line, n: jump.n } : undefined}
                        apiRef={apiRef(id)}
                        label={`Source of ${f.path}`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {panelOpen && (
            <Resizer
              dir={dock === 'bottom' ? 'h' : 'v'}
              onDrag={dragPanel}
              onEnd={() =>
                dock === 'bottom' ? saveLS('ow_sx_panelh', panelH) : saveLS('ow_sx_panelw', panelW)
              }
            />
          )}
          <section className={`sx-panel ${panelOpen ? '' : 'closed'}`} aria-label="Panels">
            <div className="sx-panel-tabs" role="tablist" aria-label="Panels">
              {panelDefs.map(({ id: p, label }) => (
                <button
                  key={p}
                  role="tab"
                  type="button"
                  aria-selected={panelOpen && panel === p}
                  className={`sx-ptab ${panelOpen && panel === p ? 'on' : ''}`}
                  onClick={() => {
                    setPanel(p);
                    setPanelOpen(true);
                  }}
                  data-panel={p}
                >
                  {label}
                  {p === 'problems' && errCount > 0 && (
                    <span className="sx-badge bad">{errCount}</span>
                  )}
                </button>
              ))}
              <span className="spacer" />
              <button
                type="button"
                className="sx-iconbtn"
                title={dock === 'bottom' ? 'Dock to the right' : 'Dock to the bottom'}
                aria-label="Toggle panel dock"
                onClick={() => {
                  const d = dock === 'bottom' ? 'right' : 'bottom';
                  setDock(d);
                  saveLS('ow_sx_dock', d);
                }}
              >
                <SxI name="chart" size={14} />
              </button>
              <button
                type="button"
                className="sx-iconbtn"
                title={panelOpen ? 'Collapse panel' : 'Expand panel'}
                aria-label={panelOpen ? 'Collapse panel' : 'Expand panel'}
                onClick={() => setPanelOpen((o) => !o)}
              >
                <SxI name={panelOpen ? 'chevD' : 'chevR'} size={14} />
              </button>
            </div>
            {panelOpen && (
              <div className="sx-panel-body" role="tabpanel">
                {panel === 'problems' && (
                  <ProblemsPanel problems={problems} onJump={goTo} checking={checking} />
                )}
                {panel === 'console' && <ConsolePanel logs={logs} onClear={() => setLogs([])} />}
                {panel === 'preview' && (
                  <PreviewPanel run={shownRun} controls={controls} onJump={goTo} />
                )}
                {panel === 'backtest' && (
                  <BacktestPanel run={shownRun} controls={controls} kind={kind} />
                )}
                {panel === 'params' && (
                  <ParamsPanel
                    defs={defs}
                    values={paramValues}
                    onChange={setParam}
                    onReset={() => {
                      setVals({});
                      saveLS(paramKey, '{}');
                    }}
                  />
                )}
                {extraPanels.find((x) => x.id === panel)?.render()}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* status bar */}
      <footer className="sx-status" role="status">
        {statusStart}
        <span className="spacer" />
        <button
          className="sx-st"
          onClick={() => {
            setPanel('problems');
            setPanelOpen(true);
          }}
          title="Problems"
        >
          <SxI name="alert" size={12} /> {errCount}
        </button>
        {activeFile && (
          <span className="sx-st mono">
            Ln {cursor.line}, Col {cursor.col}
          </span>
        )}
        <span className="sx-st">{kind}</span>
        {statusEnd}
      </footer>

      {quick && (
        <QuickOpen
          paths={snap.files.map((f) => f.path)}
          onClose={() => setQuick(false)}
          onPick={(p) => {
            setQuick(false);
            goTo(p, null);
            setTimeout(() => apiRef(byPath.get(p)?.id ?? '').current?.focus(), 60);
          }}
        />
      )}
      {overlays}
      {confirm && (
        <Modal
          title={confirm.isDir ? 'Delete this folder?' : 'Delete this file?'}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={doDelete} data-autofocus>
                Delete
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            <b className="mono">{confirm.path}</b>
            {confirm.isDir
              ? ` and its ${confirm.ids.length} file${confirm.ids.length === 1 ? '' : 's'}`
              : ''}{' '}
            will be deleted.
            {confirm.path === ENTRY && " Without main.star the project can't run."}
          </p>
        </Modal>
      )}
    </div>
  );
}
