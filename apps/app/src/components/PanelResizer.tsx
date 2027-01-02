import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { readJson, writeJson } from '../lib/storage';

/** localStorage: the sizes the user gave the panels, in px. Only on this device, because they depend on its screen. */
const PANELS_KEY = 'openwick.panels';
type PanelName = 'side' | 'bottom' | 'editor';
/** What stays for the chart, at least. */
const CHART = { side: 320, bottom: 160, editor: 160 };
const MIN = { side: 260, bottom: 110, editor: 160 };

function sizes(): Partial<Record<PanelName, number>> {
  const raw = readJson<Record<string, unknown>>(PANELS_KEY);
  const ok = Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(
    ([, v]) => typeof v === 'number' && v >= 100 && v <= 4000,
  );
  return Object.fromEntries(ok);
}

function setSize(panel: HTMLElement, px: number | undefined): void {
  if (px === undefined) panel.style.removeProperty('--size');
  else panel.style.setProperty('--size', `${px}px`);
}

/**
 * The edge of a panel towards the chart: drag it to resize, double-click for the normal size. It sets `--size` on the panel
 * itself, so dragging does not render the app.
 */
export function PanelResizer({ name }: { name: PanelName }) {
  const ref = useRef<HTMLDivElement>(null);
  const across = name === 'side';
  const panel = () => ref.current?.parentElement as HTMLElement;
  const now = () => panel()[across ? 'offsetWidth' : 'offsetHeight'];
  const show = (px: number | undefined) => setSize(panel(), px);
  const save = (px: number | undefined) => {
    show(px);
    writeJson(PANELS_KEY, { ...sizes(), [name]: px });
  };
  /** Within what the window has room for now. */
  const fit = (px: number) => {
    const chart = panel().parentElement!.querySelector('.layout-grid');
    const box = chart?.getBoundingClientRect();
    const room = box ? now() + (across ? box.width : box.height) - CHART[name] : px;
    return Math.round(Math.max(MIN[name], Math.min(px, room)));
  };
  useLayoutEffect(() => setSize(ref.current!.parentElement!, sizes()[name]), [name]);

  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const bar = e.currentTarget;
    const from = across ? e.clientX : e.clientY;
    const was = now();
    const before = sizes()[name];
    let size = was;
    bar.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => {
      size = fit(was + from - (across ? m.clientX : m.clientY));
      show(size);
    };
    const end = (m: globalThis.PointerEvent) => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', end);
      bar.removeEventListener('pointercancel', end);
      if (m.type === 'pointercancel') show(before);
      else if (size !== was) save(size);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
  };

  return (
    <div
      ref={ref}
      className={`panel-resizer ${across ? 'col' : 'row'}`}
      role="separator"
      tabIndex={0}
      aria-label="Resize panel"
      aria-orientation={across ? 'vertical' : 'horizontal'}
      data-testid={`resize-${across ? 'side' : 'bottom'}`}
      onPointerDown={start}
      onDoubleClick={() => save(undefined)}
      onKeyDown={(e) => {
        const step = across
          ? { ArrowLeft: 16, ArrowRight: -16 }[e.key]
          : { ArrowUp: 16, ArrowDown: -16 }[e.key];
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        save(fit(now() + step));
      }}
    />
  );
}
