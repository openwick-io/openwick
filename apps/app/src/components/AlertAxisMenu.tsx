import { useEffect, useRef, useState } from 'react';
import { formatValue, type Chart } from '@openwick/chart';

const LONG_PRESS_MS = 550;

/**
 * "Add alert at <price>" menu on right-click / long-press of the price axis. Listens on the
 * chart host element, so the chart package needs no knowledge of alerts beyond `priceAtClient`.
 */
export function AlertAxisMenu({
  chart,
  onAdd,
}: {
  chart: Chart | null;
  onAdd(price: number): void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; price: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = document.querySelector<HTMLElement>('.chart-host');
    if (!chart || !host) return;
    const open = (clientX: number, clientY: number): boolean => {
      const hit = chart.priceAtClient(clientX, clientY);
      if (!hit?.onAxis) return false;
      setMenu({ x: clientX, y: clientY, price: hit.price });
      return true;
    };
    const onContext = (e: MouseEvent) => {
      if (open(e.clientX, e.clientY)) e.preventDefault();
    };
    // Browsers without a long-press contextmenu event (iOS Safari): emulate it for touch.
    let timer: ReturnType<typeof setTimeout> | null = null;
    let start = { x: 0, y: 0 };
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      start = { x: e.clientX, y: e.clientY };
      cancel();
      timer = setTimeout(() => {
        timer = null;
        open(start.x, start.y);
      }, LONG_PRESS_MS);
    };
    const onMove = (e: PointerEvent) => {
      if (timer && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel();
    };
    host.addEventListener('contextmenu', onContext);
    host.addEventListener('pointerdown', onDown);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerup', cancel);
    host.addEventListener('pointercancel', cancel);
    return () => {
      cancel();
      host.removeEventListener('contextmenu', onContext);
      host.removeEventListener('pointerdown', onDown);
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerup', cancel);
      host.removeEventListener('pointercancel', cancel);
    };
  }, [chart]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
      if (e.type === 'pointerdown' && ref.current?.contains(e.target as Node)) return;
      setMenu(null);
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  if (!menu) return null;
  const prec = chart?.getPrecision() ?? 2;
  const price = Number(menu.price.toFixed(prec));
  return (
    <div
      ref={ref}
      className="alert-axis-menu"
      role="menu"
      style={{
        left: Math.min(menu.x, window.innerWidth - 200),
        top: Math.min(menu.y, window.innerHeight - 50),
      }}
    >
      <button
        type="button"
        role="menuitem"
        data-testid="alert-axis-add"
        onClick={() => {
          setMenu(null);
          onAdd(price);
        }}
      >
        Add alert at {formatValue(price, prec)}
      </button>
    </div>
  );
}
