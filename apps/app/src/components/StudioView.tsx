import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Candle, Marker } from '@openwick/chart';
import {
  LIMITS,
  StudioWorkspace,
  SxI,
  type ExtraData,
  type RunOut,
  type RunHost,
  type RunState,
  type WorkspaceFile,
  type WorkspaceProject,
} from '@openwick/studio';
import { getStudioEngine } from '../studio/engine';
import type { Files } from '../studio/project';
import type { PublishInput } from '../market/client';
import { StudioPublishDialog } from './StudioPublish';
import { TEMPLATES } from '../studio/templates';
import { useLocalStudio } from '../studio/useLocalStudio';
import '@openwick/studio/base.css';
import '@openwick/studio/studio.css';
import '../studio/studio.css';

let fileSeq = 0;
const toList = (files: Files): WorkspaceFile[] =>
  Object.entries(files).map(([path, body]) => ({ id: `f${++fileSeq}`, path, body }));
const toFiles = (list: WorkspaceFile[]): Files =>
  Object.fromEntries(list.map((f) => [f.path, f.body]));
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Signals of a run as markers on the main chart. */
function signalMarkers(run: RunState): Marker[] {
  const sigs = run.result?.signals ?? [];
  return sigs.map((s, i) => ({
    id: `studio-${i}`,
    time: s.bar_time,
    side: s.side,
    price: s.price,
    label: 'Studio',
    text: s.note ?? `${s.side} signal`,
  }));
}

/** The files of one project, edited in this browser. Mounted with `key={project.id}` so each project starts fresh. */
function LocalWorkspace(p: {
  id: string;
  name: string;
  files: Files;
  onFiles(files: Files): void;
  onFlush(): void;
  onRename(name: string): Promise<void>;
  runner: RunHost;
  extraData: ExtraData[];
  onRun(run: RunState): void;
  back: React.ReactNode;
  nameAside: React.ReactNode;
  headerEnd: React.ReactNode;
}) {
  const [list, setList] = useState<WorkspaceFile[]>(() => toList(p.files));
  const onFiles = useRef(p.onFiles);
  onFiles.current = p.onFiles;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onFiles.current(toFiles(list));
  }, [list]);

  const sizeError = useMemo(() => {
    const big = list.find((f) => bytes(f.body) > LIMITS.fileBytes);
    if (big) return `${big.path} is larger than 64 KiB.`;
    if (list.reduce((n, f) => n + bytes(f.body), 0) > LIMITS.projectBytes)
      return 'The project is larger than 256 KiB.';
    return null;
  }, [list]);

  const onFlush = p.onFlush;
  const project = useMemo<WorkspaceProject>(
    () => ({
      files: list,
      sizeError,
      setBody: (id, body) => setList((l) => l.map((f) => (f.id === id ? { ...f, body } : f))),
      createFile: (path, body) => {
        const id = `f${++fileSeq}`;
        setList((l) => [...l, { id, path, body }]);
        return id;
      },
      rename: (id, path) => setList((l) => l.map((f) => (f.id === id ? { ...f, path } : f))),
      remove: (id) => setList((l) => l.filter((f) => f.id !== id)),
      flush: async () => onFlush(),
    }),
    [list, sizeError, onFlush],
  );

  return (
    <StudioWorkspace
      id={p.id}
      project={project}
      runner={p.runner}
      name={p.name}
      onRename={p.onRename}
      extraData={p.extraData}
      onRun={p.onRun}
      runNote="Runs on this device. Your code and the candles stay here; nothing is sent anywhere."
      back={p.back}
      nameAside={p.nameAside}
      headerEnd={p.headerEnd}
      statusStart={
        <span className="sx-st ok" title="Projects are kept in this browser's local storage.">
          <SxI name="check" size={12} /> Saved on this device
        </span>
      }
      statusEnd={
        <span className="sx-st" data-testid="engine-status">
          Local engine
        </span>
      }
    />
  );
}

/**
 * The Studio: the same editor, file tree and panels as on openwick.io (the shared @openwick/studio package), with
 * projects kept on this device and scripts run by the local engine. No account, nothing is sent anywhere.
 */
export function StudioView(p: {
  candlesRef: MutableRefObject<Candle[]>;
  symbol: string;
  timeframe: string;
  ready: boolean;
  barCount: number;
  onClose(): void;
  /** Markers to draw on the main chart (empty clears them). */
  onMarkers(m: Marker[]): void;
  hasMarkers: boolean;
  /** Marketplace publishing; absent when no account can be connected. */
  publish?: {
    siteUrl: string;
    signedIn: boolean;
    onConnect(): void;
    onPublish(input: PublishInput): Promise<{ id: string; slug: string }>;
    onUnpublish(remoteId: string): Promise<void>;
  };
}) {
  const st = useLocalStudio();
  const [menu, setMenu] = useState(false);
  const [last, setLast] = useState<RunState | null>(null);
  const [publishing, setPublishing] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const down = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [menu]);
  useEffect(() => setLast(null), [st.project.id]);

  const runner = useMemo<RunHost>(() => {
    const engine = getStudioEngine();
    return {
      compile: async (files) => {
        const r = await engine.compile(files);
        return r.ok
          ? { ok: true }
          : {
              ok: false,
              issue: {
                file: r.error.file ?? 'main.star',
                line: r.error.line,
                message: r.error.message,
              },
            };
      },
      run: async (files, input) => (await engine.run(files, input)) as RunOut,
    };
  }, []);

  // The candles on the main chart are the default test data.
  const extraData = useMemo<ExtraData[]>(() => {
    const n = p.candlesRef.current.length;
    if (!p.ready || n === 0) return [];
    const c = p.candlesRef.current;
    return [
      {
        id: 'chart',
        name: `${p.symbol} · chart`,
        rows: n,
        interval: p.timeframe,
        first: (c[0] as Candle).time,
        last: (c[n - 1] as Candle).time,
        gaps: 0,
        added_at: 0,
        load: async () =>
          p.candlesRef.current.map((x) => ({
            t: x.time,
            o: x.open,
            h: x.high,
            l: x.low,
            c: x.close,
            v: x.volume,
          })),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.ready, p.symbol, p.timeframe, p.barCount]);

  const onRename = useCallback(
    async (name: string) => st.rename(name),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [st.rename],
  );
  const markable = !!last?.result && !last.result.error && last.result.signals.length > 0;

  return (
    <div className="studio-view" data-testid="studio-view" onKeyDown={(e) => e.stopPropagation()}>
      <LocalWorkspace
        key={st.project.id}
        id={st.project.id}
        name={st.project.name}
        files={st.project.files}
        onFiles={(files) => st.setFiles(st.project.id, files)}
        onFlush={st.flush}
        onRename={onRename}
        runner={runner}
        extraData={extraData}
        onRun={setLast}
        back={
          <button
            type="button"
            className="sx-back"
            onClick={p.onClose}
            title="Close the Studio (Alt+S)"
            aria-label="Close the Studio"
            data-testid="studio-close"
          >
            <SxI name="x" size={15} />
          </button>
        }
        nameAside={
          <>
            <span className="chip chip-up sx-modechip" title="Everything runs on this device.">
              Local
            </span>
            <select
              className="select sx-projsel"
              aria-label="Project"
              data-testid="studio-project-select"
              value={st.project.id}
              onChange={(e) => st.select(e.target.value)}
            >
              {st.state.projects.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </>
        }
        headerEnd={
          <>
            <div className="studio-menu-anchor" ref={menuRef}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                data-testid="studio-templates"
                aria-haspopup="menu"
                aria-expanded={menu}
                onClick={() => setMenu((m) => !m)}
              >
                <SxI name="plus" size={13} /> New project
              </button>
              {menu && (
                <div className="studio-menu" role="menu">
                  {TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="menuitem"
                      data-testid={`studio-template-${t.id}`}
                      onClick={() => {
                        st.create(t.id);
                        setMenu(false);
                      }}
                    >
                      <b>{t.name}</b>
                      <span className="small muted">{t.description}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {p.hasMarkers ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                data-testid="studio-clear-markers"
                onClick={() => p.onMarkers([])}
              >
                Clear chart markers
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                data-testid="studio-show-markers"
                disabled={!markable}
                title={
                  markable
                    ? 'Draw the signals of the last run on the chart'
                    : 'Run a strategy first'
                }
                onClick={() => last && p.onMarkers(signalMarkers(last))}
              >
                Show on chart
              </button>
            )}
            {p.publish && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                data-testid="studio-publish"
                title={
                  p.publish.signedIn
                    ? 'Publish this project as an open-source listing'
                    : 'Sign in to publish to the Marketplace'
                }
                onClick={() => (p.publish!.signedIn ? setPublishing(true) : p.publish!.onConnect())}
              >
                {st.project.remote ? 'Published' : 'Publish'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              data-testid="studio-delete"
              title="Delete this project"
              aria-label="Delete this project"
              onClick={() => {
                if (window.confirm(`Delete “${st.project.name}”? This cannot be undone.`))
                  st.remove();
              }}
            >
              <SxI name="trash" size={14} />
            </button>
          </>
        }
      />
      {publishing && p.publish && (
        <StudioPublishDialog
          name={st.project.name}
          files={st.project.files}
          remote={st.project.remote}
          siteUrl={p.publish.siteUrl}
          onPublish={p.publish.onPublish}
          onUnpublish={p.publish.onUnpublish}
          onLinked={(r) => st.setRemote(st.project.id, r)}
          onClose={() => setPublishing(false)}
        />
      )}
    </div>
  );
}
