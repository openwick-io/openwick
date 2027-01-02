import type { Candle } from '@openwick/chart';
import { resample } from './csv-parse';
import type { KlineHandlers, StreamingProvider } from './stream';
import {
  tfMs,
  type DataProvider,
  type KlinesRequest,
  type KlinesResult,
  type Timeframe,
} from './types';

/**
 * Bar sizes an exchange does not have (`45m`, `10h`), put together from smaller ones it has. Every bar begins at a multiple
 * of its length since 1970 in UTC, so all of them are equally long.
 */

const startOf = (time: number, ms: number) => Math.floor(time / ms) * ms;

/** The largest bar size that fits into `tf` without a rest. */
export function baseOf(offered: readonly Timeframe[], tf: Timeframe): Timeframe | null {
  const ms = tfMs(tf);
  let best: Timeframe | null = null;
  for (const t of offered) {
    // Weeks begin on a Monday and months have no fixed length. Bars of 3 days begin where the exchange likes.
    if (t === '1M' || t === '1w' || t === '3d' || t === '1s') continue;
    if (tfMs(t) < ms && ms % tfMs(t) === 0 && (!best || tfMs(t) > tfMs(best))) best = t;
  }
  return best;
}

/**
 * Small bars put together. The oldest bar is left out when it does not begin with its first small bar: the rest of it may be
 * in the part that was not loaded. The next page brings it whole.
 */
export function together(small: Candle[], tf: Timeframe): Candle[] {
  const out = resample(small, tfMs(tf));
  return out.length > 1 && small[0]?.time !== out[0]?.time ? out.slice(1) : out;
}

/** `max`: small bars to ask for at once. Fewer bars than wanted are fine, the rest is loaded when the chart needs it. */
export async function derivedKlines(
  p: DataProvider,
  req: KlinesRequest,
  base: Timeframe,
  max: number,
): Promise<KlinesResult> {
  const ms = tfMs(req.timeframe);
  const want = Math.min(((req.limit ?? 500) + 1) * (ms / tfMs(base)), max);
  // A bar that begins before `before` is wanted whole.
  const before = req.before === undefined ? undefined : Math.ceil(req.before / ms) * ms;
  const r = await p.getKlines({ ...req, timeframe: base, limit: want, before });
  return { ...r, candles: together(r.candles, req.timeframe).slice(-(req.limit ?? 500)) };
}

const RETRY_MS = 5000;

/**
 * Live. The small bars of the bar that is open now are kept and put together again after every change, because each of them
 * comes with its whole volume so far. They are read from the history at the start and after every break.
 */
export function derivedStream(
  stream: StreamingProvider,
  load: (signal: AbortSignal, limit: number) => Promise<Candle[]>,
  symbol: string,
  tf: Timeframe,
  base: Timeframe,
  h: KlineHandlers,
): () => void {
  const ms = tfMs(tf);
  const step = tfMs(base);
  const ctrl = new AbortController();
  /** The small bars by time, only those of the open bar. */
  let parts = new Map<number, Candle>();
  let newest: Candle | undefined;
  let stop: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let complete = false;
  let wasLive = false;
  let round = 0;

  const put = (c: Candle) => {
    if (newest && c.time < newest.time) {
      if (c.time >= startOf(newest.time, ms)) parts.set(c.time, c);
      return;
    }
    if (newest && startOf(c.time, ms) !== startOf(newest.time, ms)) parts = new Map();
    newest = c;
    parts.set(c.time, c);
  };
  const show = (closed: boolean) => {
    if (!newest || !complete) return;
    const list = [...parts.values()].sort((a, b) => a.time - b.time);
    const bar = resample(list, ms)[0];
    if (bar) h.onBar(bar, closed && newest.time + step >= bar.time + ms);
  };
  const read = async () => {
    const mine = ++round;
    if (timer) clearTimeout(timer);
    timer = null;
    try {
      const list = await load(ctrl.signal, ms / step + 2);
      if (ctrl.signal.aborted || mine !== round) return;
      // What came live in the meantime is newer.
      const live = [...parts.values()];
      parts = new Map();
      newest = undefined;
      for (const c of [...list, ...live].sort((a, b) => a.time - b.time)) put({ ...c });
      complete = true;
      show(false);
      if (!stop) listen();
    } catch {
      if (!ctrl.signal.aborted && mine === round) timer = setTimeout(() => void read(), RETRY_MS);
    }
  };
  const listen = () => {
    stop = stream.subscribeKlines(
      symbol,
      base,
      {
        onBar: (c, closed) => {
          put({ ...c });
          show(closed);
        },
        current: () => newest,
        onStatus: (s) => {
          h.onStatus?.(s);
          if (s !== 'live') {
            // Nobody knows what happens until it is back.
            if (wasLive && complete) {
              complete = false;
              parts = new Map();
            }
            return;
          }
          if (wasLive && !complete) void read();
          wasLive = true;
        },
      },
      newest,
    );
  };
  h.onStatus?.('connecting');
  void read();
  return () => {
    ctrl.abort();
    if (timer) clearTimeout(timer);
    stop?.();
  };
}
