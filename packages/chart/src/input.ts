import type { Rect } from './renderer';

export interface InputHandlers {
  plot(): Rect;
  /** Horizontal drag delta in CSS px. */
  onPan(dxPx: number): void;
  /** factor > 1 zooms in; anchorX in CSS px within the plot. */
  onZoom(factor: number, anchorX: number): void;
  onMove(x: number, y: number): void;
  onLeave(): void;
  onReset(): void;
}

/** Pointer/wheel/pinch wiring. Returns a detach function. */
export function attachInput(el: HTMLElement, h: InputHandlers): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let lastPinchDist = 0;

  const local = (e: PointerEvent | WheelEvent) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pinchDist = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const down = (e: PointerEvent) => {
    pointers.set(e.pointerId, local(e));
    el.setPointerCapture(e.pointerId);
    if (pointers.size === 2) lastPinchDist = pinchDist();
  };
  const move = (e: PointerEvent) => {
    const p = local(e);
    const prev = pointers.get(e.pointerId);
    if (prev) {
      pointers.set(e.pointerId, p);
      if (pointers.size === 1) {
        h.onPan(p.x - prev.x);
      } else if (pointers.size === 2) {
        const d = pinchDist();
        if (lastPinchDist > 0 && d > 0) {
          const [a, b] = [...pointers.values()];
          const mid = a && b ? (a.x + b.x) / 2 : p.x;
          h.onZoom(d / lastPinchDist, mid);
        }
        lastPinchDist = d;
      }
    }
    // Touch has no hover; only show crosshair for mouse/pen or while a single pointer is down.
    if (e.pointerType !== 'touch') h.onMove(p.x, p.y);
  };
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    lastPinchDist = pointers.size === 2 ? pinchDist() : 0;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (e.pointerType === 'touch' && pointers.size === 0) h.onLeave();
  };
  const leave = () => {
    if (pointers.size === 0) h.onLeave();
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const { x } = local(e);
    // Trackpad pinch arrives as wheel + ctrlKey with small deltas; boost it.
    const k = e.ctrlKey ? 0.01 : 0.0015;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    h.onZoom(Math.exp(-dy * k), x);
  };
  const dbl = () => h.onReset();

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('dblclick', dbl);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('pointerleave', leave);
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('dblclick', dbl);
  };
}
