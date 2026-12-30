import type { Candle } from '@openwick/chart';

/** More than this is not filled in; the chart is loaded anew. */
const MAX_MISSED = 5000;

export interface MissedOpts {
  interval: number;
  candles(): readonly Candle[];
  /** The newest bars. */
  fetch(limit: number, signal: AbortSignal): Promise<Candle[]>;
  apply(candles: Candle[], since: number): void;
  /** Too much is missing, or the exchange does not go back that far. */
  reload(): void;
  /** Replay: nothing may change now. */
  paused(): boolean;
  retryMs?: number;
  now?(): number;
}

/** `bars` with what the exchange says from `since` on. The bar that is still open keeps its live price. */
export function mergeMissed(
  bars: readonly Candle[],
  got: readonly Candle[],
  since: number,
): Candle[] {
  const newest = bars[bars.length - 1];
  const byTime = new Map<number, Candle>();
  for (const c of bars) if (c.time >= since) byTime.set(c.time, c);
  for (const c of got) {
    if (c.time < since) continue;
    const live = c.time === newest?.time && c.time > since ? newest : null;
    byTime.set(
      c.time,
      live
        ? {
            ...c,
            high: Math.max(c.high, live.high),
            low: Math.min(c.low, live.low),
            close: live.close,
            volume: Math.max(c.volume, live.volume),
          }
        : c,
    );
  }
  return bars
    .filter((c) => c.time < since)
    .concat([...byTime.values()].sort((a, b) => a.time - b.time));
}

/**
 * Fills in what the live feed missed: the app was in the background, the computer slept, the connection was gone.
 * `since(time)` names the last bar that was there before; that one was still open, so it is read again too.
 */
export function fillMissed(o: MissedOpts): {
  since(time: number): void;
  /** Goes on with what had to wait for the end of a replay. */
  resume(): void;
  stop(): void;
} {
  const ctrl = new AbortController();
  let from: number | null = null;
  let busy = false;
  let fails = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = async () => {
    if (from === null || busy || timer || ctrl.signal.aborted || o.paused()) return;
    const since = from;
    const limit = Math.ceil(((o.now ?? Date.now)() - since) / o.interval) + 2;
    if (limit > MAX_MISSED) return o.reload();
    busy = true;
    try {
      const got = await o.fetch(Math.max(limit, 3), ctrl.signal);
      if (ctrl.signal.aborted) return;
      fails = 0;
      if (!o.paused()) {
        if (got[0] && got[0].time > since) return o.reload();
        if (from === since) from = null;
        o.apply(mergeMissed(o.candles(), got, since), since);
      }
    } catch {
      if (ctrl.signal.aborted) return;
      const wait = (o.retryMs ?? 2000) * 2 ** Math.min(fails++, 5);
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, wait);
    } finally {
      busy = false;
    }
    void run();
  };

  return {
    since(time) {
      from = from === null ? time : Math.min(from, time);
      void run();
    },
    resume: () => void run(),
    stop() {
      ctrl.abort();
      if (timer) clearTimeout(timer);
    },
  };
}
