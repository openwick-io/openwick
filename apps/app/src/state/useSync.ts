import { packTheme, reloadInstalledThemes, unpackTheme } from '../theme';
import {
  useEffect,
  useMemo,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { flushSync } from 'react-dom';
import type { Drawing } from '@openwick/chart';
import { alertStore } from '../alerts/store';
import type { useToasts } from '../components/Toasts';
import { readJson, storageState, writeJson } from '../lib/storage';
import type { AuthSession } from '../market/auth';
import { paperStores } from '../trade/paper';
import type { Host, Losses } from '../sync/engine';
import type { ItemKind, Items } from '../sync/items';
import { SCRIPTS_KEY, scriptStore } from '../scripts/store';
import {
  addProjectToStore,
  applyProjects,
  liveStudio,
  projectsToSync,
  STUDIO_KEY,
} from '../studio/store';
import { checkInstalled } from '../sync/installed';
import { notes, NOTES_KEY, placeOf } from '../sync/notes';
import { getCatalogue } from '../scripts/session';
import type { Setup } from '../sync/records';
import { sanitizeEntries } from './watchFolders';
import { marketsWithDrawings, SyncController, useSyncView, type SyncView } from '../sync/sync';
import { mirror, newPresetId } from './layouts';
import { leaves } from './layoutTree';
import { drawingsChanged, type Cell } from './useCell';
import { same } from '../sync/json';
import {
  defaultWorkspace,
  DRAWINGS_PREFIX,
  drawingsName,
  sanitizePresets,
  WORKSPACE_KEY,
  type LayoutPreset,
  type Workspace,
} from './workspace';

/** "12 drawings, 3 scripts and 1 layout" */
export function howMany(l: Losses): string {
  const part = (n: number, what: string) => (n ? [`${n} ${what}${n === 1 ? '' : 's'}`] : []);
  const all = [
    ...part(l.drawings, 'drawing'),
    ...part(l.layouts, 'layout'),
    ...part(l.scripts, 'script'),
    ...part(l.projects, 'project'),
  ];
  return [all.slice(0, -1).join(', '), ...all.slice(-1)].filter(Boolean).join(' and ');
}
const keyOf = (market: string) => DRAWINGS_PREFIX + market;

export interface SyncUi {
  view: SyncView;
  controller: SyncController | null;
  /** The market of the active chart, as sync names it. */
  market: string;
  openSetup(s: Setup, from: string): void;
  /** Drawings of the active chart. */
  current(): Drawing[];
  /** Puts drawings on the active chart (can be undone; what is there now is kept). */
  restoreDrawings(list: Drawing[]): Promise<void>;
  restoreLayout(p: LayoutPreset): void;
  restoreScript(s: Items['script']): void;
  restoreProject(p: Items['project']): void;
}

/** Connects account sync with the charts, layouts and alerts of the app. */
export function useSync(o: {
  auth: AuthSession | null;
  base: string;
  libraryUrl: string;
  ws: RefObject<Workspace>;
  setWs: Dispatch<SetStateAction<Workspace>>;
  cells: Cell[];
  toast: ReturnType<typeof useToasts>['push'];
  dismiss: ReturnType<typeof useToasts>['dismiss'];
  /** Settings → Account. */
  openSettings(): void;
}): SyncUi {
  const { auth, base, setWs } = o;
  const now = useRef(o);
  now.current = o;

  const made = useMemo(() => {
    if (!auth || typeof indexedDB === 'undefined') return null;
    const ws = () => now.current.ws.current as Workspace;
    // Another window of the app may have saved other layouts or markets, by the user or by sync.
    const adopt = () => {
      const saved = readJson<{
        presets?: unknown;
        watchlist?: unknown;
        watchFolders?: unknown;
        theme?: unknown;
      }>(WORKSPACE_KEY);
      if (!saved) return;
      const presets = sanitizePresets(saved.presets);
      if (!same(presets, sanitizePresets(JSON.parse(JSON.stringify(ws().presets))))) {
        notes.presetsApplied(presets);
        flushSync(() => setWs((w) => ({ ...w, presets })));
      }
      const { watchlist } = saved;
      if (Array.isArray(watchlist) && !same(watchlist, ws().watchlist)) {
        notes.watchlistApplied(watchlist as string[]);
        flushSync(() => setWs((w) => ({ ...w, watchlist: watchlist as string[] })));
      }
      const watchFolders = sanitizeEntries(saved.watchFolders);
      if (!same(watchFolders, ws().watchFolders)) {
        notes.foldersApplied(watchFolders);
        flushSync(() => setWs((w) => ({ ...w, watchFolders })));
      }
      if (typeof saved.theme === 'string' && saved.theme !== ws().theme) {
        flushSync(reloadInstalledThemes);
        const theme = packTheme(saved.theme);
        if (theme) {
          notes.themeApplied(theme);
          flushSync(() => setWs((w) => ({ ...w, theme: theme.id })));
        }
      }
    };
    const readers: { [K in ItemKind]: () => Items[K][] } = {
      layout: () => {
        flushSync(() => setWs((w) => w)); // whatever is still on its way
        adopt();
        return ws().presets;
      },
      script: () => scriptStore().fresh().mine,
      installed: () => Object.values(scriptStore().fresh().installed),
      project: projectsToSync,
    };
    const writeLayouts = (presets: LayoutPreset[]) => {
      const before = ws().presets;
      notes.presetsApplied(presets);
      flushSync(() => setWs((w) => ({ ...w, presets })));
      if (ws().presets === presets && storageState().saving === 'ok') return true;
      notes.presetsApplied(before);
      return false;
    };
    const paper = paperStores.live;
    let asked: number | null = null;
    const host: Host = {
      busy: () => now.current.cells.some((c) => c.chart?.busy),
      markets: marketsWithDrawings,
      readDrawings: (m) => {
        const raw = readJson<unknown>(keyOf(m));
        return Array.isArray(raw)
          ? (raw as Drawing[]).filter((d) => typeof d?.id === 'string')
          : [];
      },
      writeDrawings: (m, items) => {
        if (!writeJson(keyOf(m), items, true)) return false;
        flushSync(() => drawingsChanged(keyOf(m)));
        return true;
      },
      readItems: <K extends ItemKind>(kind: K) => readers[kind]() as Items[K][],
      writeItems: (kind, list, copies) => {
        if (kind === 'project') return applyProjects(list as Items['project'][], copies);
        if (kind === 'layout') return writeLayouts(list as LayoutPreset[]) ? 'done' : 'full';
        const patch =
          kind === 'script'
            ? { mine: list as Items['script'][] }
            : { installed: Object.fromEntries(list.map((s) => [s.id, s as Items['installed']])) };
        return scriptStore().apply(patch) ? 'done' : 'full';
      },
      readWatchlist: () => {
        flushSync(() => setWs((w) => w));
        adopt();
        return ws().watchlist;
      },
      writeWatchlist: (watchlist) => {
        const before = ws().watchlist;
        notes.watchlistApplied(watchlist);
        flushSync(() => setWs((w) => ({ ...w, watchlist })));
        if (storageState().saving === 'ok') return true;
        notes.watchlistApplied(before);
        flushSync(() => setWs((w) => ({ ...w, watchlist: before })));
        return false;
      },
      readFolders: () => {
        flushSync(() => setWs((w) => w));
        adopt();
        return ws().watchFolders;
      },
      writeFolders: (watchFolders) => {
        const before = ws().watchFolders;
        notes.foldersApplied(watchFolders);
        flushSync(() => setWs((w) => ({ ...w, watchFolders })));
        if (storageState().saving === 'ok') return true;
        notes.foldersApplied(before);
        flushSync(() => setWs((w) => ({ ...w, watchFolders: before })));
        return false;
      },
      readTheme: () => {
        flushSync(() => setWs((w) => w));
        adopt();
        return packTheme(ws().theme);
      },
      writeTheme: (theme) => {
        const before = ws().theme;
        notes.themeApplied(theme);
        let room = true;
        // Both at once, so that nothing in between looks like an edit.
        flushSync(() => {
          room = unpackTheme(theme);
          if (room) setWs((w) => ({ ...w, theme: theme.id }));
        });
        if (room && storageState().saving === 'ok') return true;
        const old = packTheme(before);
        if (old) notes.themeApplied(old);
        flushSync(() => setWs((w) => ({ ...w, theme: before })));
        return false;
      },
      setup: () => ({ tree: ws().tree, cells: ws().cells, sync: ws().sync }),
      resetSetup: () => {
        const { tree, cells, sync, focused } = defaultWorkspace();
        flushSync(() => setWs((w) => mirror({ ...w, tree, cells, sync, focused })));
        return storageState().saving === 'ok';
      },
      watched: (m) =>
        alertStore
          .get()
          .alerts.filter((a) => /^(active|paused)$/.test(a.status) && drawingsName(a.symbol) === m)
          .flatMap(({ condition: c }) =>
            c.kind === 'drawing' ? [{ ...placeOf(c), id: c.drawingId }] : [],
          ),
      checkInstalled: (s) =>
        checkInstalled(s, (force) => getCatalogue(now.current.libraryUrl, force)),
      readPaper: () => window.localStorage.getItem(paper.key),
      swapPaper: (before, next) => paper.swap(before, next),
      checkPaper: (a) => paper.check(a),
      paperMoved: () => void paper.reload(),
      paperLost: (account, device) => {
        const at = made.controller.deviceName(device);
        now.current.toast({
          title: `Paper trading goes on as on ${at}`,
          body: 'You also traded here. Click to use the account of this device instead.',
          sticky: true,
          testId: 'paper-lost',
          onClick: () =>
            void made.controller
              .usePaper(account)
              .catch((e: Error) => now.current.toast({ tone: 'error', title: e.message })),
        });
      },
      ask: (l) => {
        if (asked !== null) now.current.dismiss(asked);
        asked =
          l &&
          now.current.toast({
            title: `Another device deleted ${howMany(l)}`,
            body: 'Click to decide if they are deleted here too.',
            sticky: true,
            testId: 'sync-ask-toast',
            onClick: () => now.current.openSettings(),
          });
      },
      alertLeft: (m) =>
        now.current.toast({
          title: `${m}: a drawing with an alert was moved on another device`,
          body: 'The alert keeps its price. Move the drawing here to move the alert too.',
          sticky: true,
        }),
    };
    const made = { controller: new SyncController(auth, base, host), adopt };
    return made;
  }, [auth, base, setWs]);
  const controller = made?.controller ?? null;
  useEffect(() => {
    if (!made) return;
    const { controller } = made;
    controller.start();
    const paper = paperStores.live;
    const alone = paper.link;
    paper.link = {
      away: () => controller.paperAway(),
      waiting: controller.paperWaits,
      turn: (look) => controller.paperTurn(look),
      changed: (byUser) => notes.paper(byUser),
    };
    void paper.reload();
    const other = (e: StorageEvent) => {
      // Another window of the app changed them.
      if (e.key === SCRIPTS_KEY) scriptStore().fresh();
      if (e.key === STUDIO_KEY) {
        liveStudio()?.flush();
        liveStudio()?.reload(true);
      }
      if (!notes.get() || !e.newValue) return;
      if (e.key === NOTES_KEY) void paper.reload();
      else if (e.key === WORKSPACE_KEY) made.adopt();
      else if (e.key?.startsWith(DRAWINGS_PREFIX) && !now.current.cells.some((c) => c.chart?.busy))
        drawingsChanged(e.key);
    };
    window.addEventListener('storage', other);
    return () => {
      window.removeEventListener('storage', other);
      controller.stop();
      paper.link = alone;
    };
  }, [made]);
  const view = useSyncView(controller);
  // Who runs the paper account, and the name of that device.
  const { paperOn } = view;
  useEffect(() => void paperStores.live.reload(), [paperOn]);

  // The charts that are open, for "Open its charts" on another device.
  const w = o.ws.current as Workspace;
  useEffect(() => notes.changed('setup'), [w.tree, w.cells, w.sync]);

  return {
    view,
    controller,
    market: drawingsName(w.symbol),
    openSetup: (s, from) => {
      const { tree, cells, sync, focused } = o.ws.current as Workspace;
      setWs((x) => mirror({ ...x, ...s, focused: leaves(s.tree)[0] as number }));
      o.toast({
        title: `Charts from ${from}`,
        body: 'Click here to go back to yours.',
        onClick: () => setWs((x) => mirror({ ...x, tree, cells, sync, focused })),
      });
    },
    current: () => (o.cells[w.focused] as Cell).drawings,
    restoreDrawings: async (list) => {
      const cell = o.cells[w.focused] as Cell;
      await controller?.keep(drawingsName(w.symbol), cell.drawings);
      cell.chart?.replaceDrawings(list);
    },
    restoreScript: (s) =>
      void scriptStore().saveMine({
        name: `${s.name.slice(0, 100)} (restored)`,
        kind: s.kind,
        source: s.source,
      }),
    restoreProject: (p) => {
      liveStudio()?.flush();
      if (!addProjectToStore(`${p.name.slice(0, 60)} (restored)`, p.files))
        throw new Error('The Studio has no room for more projects. Delete one first.');
      liveStudio()?.reload();
    },
    restoreLayout: (p) =>
      setWs((x) => ({
        ...x,
        presets: [
          ...x.presets,
          { ...p, id: newPresetId(), name: `${p.name.slice(0, 45)} (restored)` },
        ],
      })),
  };
}
