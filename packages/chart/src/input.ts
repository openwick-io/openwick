export interface PointerInfo {
  x: number;
  y: number;
  shift: boolean;
  /** Ctrl or Cmd. */
  mod: boolean;
  touch: boolean;
}

export interface InputHandlers {
  /** Primary pointer pressed (single pointer only). */
  onDown(p: PointerInfo): void;
  /** Pointer moved; `pressed` while the primary pointer is down. */
  onMove(p: PointerInfo, pressed: boolean): void;
  onUp(p: PointerInfo): void;
  /** A second finger landed: abort the current single-pointer gesture. */
  onCancel(): void;
  onLeave(): void;
  /** factor > 1 zooms in; anchorX in CSS px. */
  onZoom(factor: number, anchorX: number): void;
  /** Horizontal scroll (trackpad / shift+wheel) in CSS px. */
  onScroll(dxPx: number): void;
  onDblClick(p: PointerInfo): void;
  onKey(e: KeyboardEvent): void;
}

/** Pointer/wheel/pinch/keyboard wiring on one element. Returns a detach function. */
export function attachInput(el: HTMLElement, h: InputHandlers): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let primary: number | null = null;
  let lastPinchDist = 0;

  const info = (e: PointerEvent | MouseEvent): PointerInfo => {
    const r = el.getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      shift: e.shiftKey,
      mod: e.ctrlKey || e.metaKey,
      touch: 'pointerType' in e && e.pointerType === 'touch',
    };
  };
  const pinchDist = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const down = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const p = info(e);
    pointers.set(e.pointerId, p);
    el.setPointerCapture(e.pointerId);
    if (el.tabIndex >= 0) el.focus({ preventScroll: true });
    if (pointers.size === 1) {
      primary = e.pointerId;
      h.onDown(p);
    } else if (pointers.size === 2) {
      if (primary !== null) h.onCancel();
      primary = null;
      lastPinchDist = pinchDist();
    }
  };
  const move = (e: PointerEvent) => {
    const p = info(e);
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        const d = pinchDist();
        if (lastPinchDist > 0 && d > 0) {
          const [a, b] = [...pointers.values()];
          h.onZoom(d / lastPinchDist, a && b ? (a.x + b.x) / 2 : p.x);
        }
        lastPinchDist = d;
        return;
      }
    }
    h.onMove(p, primary === e.pointerId);
  };
  const up = (e: PointerEvent) => {
    const p = info(e);
    pointers.delete(e.pointerId);
    lastPinchDist = pointers.size === 2 ? pinchDist() : 0;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (primary === e.pointerId) {
      primary = null;
      h.onUp(p);
    }
    if (p.touch && pointers.size === 0) h.onLeave();
  };
  const leave = () => {
    if (pointers.size === 0) h.onLeave();
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const { x } = info(e);
    const unit = e.deltaMode === 1 ? 16 : 1;
    const dx = e.deltaX * unit;
    const dy = e.deltaY * unit;
    if (e.shiftKey && !e.ctrlKey) {
      h.onScroll(-(dy || dx));
      return;
    }
    if (Math.abs(dx) > Math.abs(dy) && !e.ctrlKey) {
      h.onScroll(-dx);
      return;
    }
    // Trackpad pinch arrives as wheel + ctrlKey with small deltas; boost it.
    const k = e.ctrlKey ? 0.01 : 0.0015;
    h.onZoom(Math.exp(-dy * k), x);
  };
  const dbl = (e: MouseEvent) => h.onDblClick(info(e));
  const key = (e: KeyboardEvent) => h.onKey(e);

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('dblclick', dbl);
  el.addEventListener('keydown', key);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('pointerleave', leave);
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('dblclick', dbl);
    el.removeEventListener('keydown', key);
  };
}
