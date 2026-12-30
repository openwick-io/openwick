import { useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Chart, DrawingTool } from '@openwick/chart';
import type { AppDialog } from '../components/AppDialogs';
import type { Cell } from './useCell';

const isTyping = (t: HTMLElement | null): boolean =>
  !!t &&
  (t.tagName === 'INPUT' ||
    t.tagName === 'TEXTAREA' ||
    t.tagName === 'SELECT' ||
    t.isContentEditable);

/** Replay keys (capture phase: they win over the chart's own arrow-key handling while replaying). */
export function useReplayKeys(fcRef: RefObject<Cell>): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const c = fcRef.current;
      if (!c.replay.active && !c.replay.picking) return;
      const t = e.target as HTMLElement | null;
      if (isTyping(t)) return;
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
  }, [fcRef]);
}

/** The keys of the whole app. What it does not use goes to the chart. */
export function useShortcuts(p: {
  chart: Chart | null;
  undo: () => void;
  redo: () => void;
  setTool: Dispatch<SetStateAction<DrawingTool>>;
  setDialog: Dispatch<SetStateAction<AppDialog>>;
}): void {
  const { chart, undo, redo, setTool, setDialog } = p;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (isTyping(t)) return;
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
  }, [chart, undo, redo, setTool, setDialog]);
}
