import type { Candle, Chart } from '@openwick/chart';

/** The most bars one chart keeps. More is possible, but nobody can tell them apart on a screen. */
export const MAX_BARS = 50_000;
const MIN_LOAD = 1000;

export interface OlderState {
  loading: boolean;
  /** Nothing more comes: the market has no older bars, or the chart is full. */
  end: null | 'start' | 'full';
}

export interface OlderOpts {
  chart: Pick<Chart, 'getVisibleTimeRange' | 'setMoreHistory' | 'on'>;
  interval: number;
  /** The bars on the chart now. */
  candles(): readonly Candle[];
  /** Bars per load. */
  size: number;
  fetch(limit: number, before: number, signal: AbortSignal): Promise<Candle[]>;
  apply(older: Candle[]): void;
  /** Replay: the chart shows something else, nothing may be added. */
  paused(): boolean;
  onState(s: OlderState): void;
  max?: number;
  retryMs?: number;
}

/**
 * Loads older bars before they are needed: as soon as less than one screen of them is left to the left of the window. The
 * further out the chart is, the more it asks for. One load at a time per chart. Returns a function that stops it.
 */
export function loadOlder(o: OlderOpts): () => void {
  const max = o.max ?? MAX_BARS;
  const ctrl = new AbortController();
  let busy = false;
  let end: OlderState['end'] = null;
  let fails = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const finish = (why: 'start' | 'full') => {
    end = why;
    o.chart.setMoreHistory(false);
  };

  const check = async () => {
    const list = o.candles();
    const first = list[0];
    if (ctrl.signal.aborted || busy || end || timer || !first || o.paused()) return;
    const { from, to } = o.chart.getVisibleTimeRange();
    const missing = Math.ceil((first.time - (from - (to - from))) / o.interval);
    if (missing <= 0) return;
    const limit = Math.min(Math.max(missing, MIN_LOAD), o.size, max - list.length);
    busy = true;
    o.onState({ loading: true, end });
    try {
      const got = await o.fetch(limit, first.time, ctrl.signal);
      // The market, the interval or the mode may have changed meanwhile.
      if (ctrl.signal.aborted) return;
      fails = 0;
      if (!o.paused()) {
        const older = got.filter((c) => c.time < first.time);
        if (older.length) o.apply(older);
        else finish('start');
        if (!end && o.candles().length >= max) finish('full');
      }
    } catch {
      if (ctrl.signal.aborted) return;
      // Not the end of the history: tried again, less and less often.
      const wait = (o.retryMs ?? 3000) * 2 ** Math.min(fails++, 5);
      timer = setTimeout(() => {
        timer = null;
        void check();
      }, wait);
    } finally {
      busy = false;
      if (!ctrl.signal.aborted) o.onState({ loading: false, end });
    }
    void check();
  };

  if (o.candles().length >= max) finish('full');
  else o.chart.setMoreHistory(true);
  const off = o.chart.on('view', () => void check());
  void check();
  return () => {
    ctrl.abort();
    off();
    if (timer) clearTimeout(timer);
  };
}
