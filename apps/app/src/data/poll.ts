import type { Candle } from '@openwick/chart';
import type { KlineHandlers } from './stream';

/**
 * Live bars for bar sizes an exchange does not stream: the newest bars are read again every few seconds, and the last
 * price moves the current bar in between.
 */
export function pollBars(
  o: {
    load(signal: AbortSignal): Promise<Candle[]>;
    /** Subscribes to the last price, returns unsubscribe. */
    prices(on: (price: number) => void, status: KlineHandlers['onStatus']): () => void;
    everyMs?: number;
  },
  h: KlineHandlers,
): () => void {
  const ctrl = new AbortController();
  let bar: Candle | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const read = async () => {
    try {
      for (const c of await o.load(ctrl.signal)) {
        if (ctrl.signal.aborted) return;
        if (bar && c.time < bar.time) continue;
        bar = { ...c };
        h.onBar({ ...c }, false);
      }
    } catch {
      /* the next round tries again */
    }
    if (!ctrl.signal.aborted) timer = setTimeout(() => void read(), o.everyMs ?? 10_000);
  };
  void read();
  const stop = o.prices((price) => {
    if (!bar) return;
    bar.close = price;
    bar.high = Math.max(bar.high, price);
    bar.low = Math.min(bar.low, price);
    h.onBar({ ...bar }, false);
  }, h.onStatus);
  return () => {
    ctrl.abort();
    if (timer) clearTimeout(timer);
    stop();
  };
}
