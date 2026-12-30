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
import type { Host } from '../sync/engine';
import type { Setup } from '../sync/records';
import {
  marketsWithDrawings,
  notes,
  SyncController,
  useSyncView,
  type SyncView,
} from '../sync/sync';
import { mirror } from './layouts';
import { leaves } from './layoutTree';
import { drawingsChanged, type Cell } from './useCell';
import { drawingsName, type LayoutPreset, type Workspace } from './workspace';

const keyOf = (market: string) => `openwick.drawings.${market}`;

export interface SyncUi {
  view: SyncView;
  controller: SyncController | null;
  /** The market of the active chart, as sync names it. */
  market: string;
  openSetup(s: Setup, from: string): void;
  /** Drawings of the active chart. */
  current(): Drawing[];
  /** Puts drawings on the active chart (can be undone). */
  restoreDrawings(list: Drawing[]): void;
}

/** Connects account sync with the charts, layouts and alerts of the app. */
export function useSync(o: {
  auth: AuthSession | null;
  base: string;
  ws: RefObject<Workspace>;
  setWs: Dispatch<SetStateAction<Workspace>>;
  cells: Cell[];
  toast: ReturnType<typeof useToasts>['push'];
}): SyncUi {
  const { auth, base, setWs } = o;
  const now = useRef(o);
  now.current = o;

  const controller = useMemo(() => {
    if (!auth || typeof indexedDB === 'undefined') return null;
    const ws = () => now.current.ws.current as Workspace;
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
      readLayouts: () => {
        flushSync(() => setWs((w) => w)); // whatever is still on its way
        return ws().presets;
      },
      writeLayouts: (presets: LayoutPreset[]) => {
        const before = ws().presets;
        notes.presetsApplied(presets);
        flushSync(() => setWs((w) => ({ ...w, presets })));
        if (ws().presets === presets && storageState().saving === 'ok') return true;
        notes.presetsApplied(before);
        return false;
      },
      setup: () => ({ tree: ws().tree, cells: ws().cells, sync: ws().sync }),
      watched: (m) =>
        alertStore
          .get()
          .alerts.filter((a) => a.status === 'active' && drawingsName(a.symbol) === m)
          .flatMap((a) => (a.condition.kind === 'drawing' ? [a.condition.drawingId] : [])),
      alertLeft: (m) =>
        now.current.toast({
          title: `${m}: a drawing with an alert was moved on another device`,
          body: 'The alert keeps its price. Move the drawing here to move the alert too.',
          sticky: true,
        }),
    };
    return new SyncController(auth, base, host);
  }, [auth, base, setWs]);
  useEffect(() => {
    controller?.start();
    return () => controller?.stop();
  }, [controller]);
  const view = useSyncView(controller);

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
    restoreDrawings: (list) => (o.cells[w.focused] as Cell).chart?.replaceDrawings(list),
  };
}
