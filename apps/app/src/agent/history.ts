import type { Candle } from '@openwick/chart';
import { baseTimeframe, tfMs, type DataProvider, type Timeframe } from '../data';
import { together } from '../data/derived';

const PAGE = 1000;
/** Few enough for the request limits of every exchange. */
const PARALLEL = 4;

export interface History {
  candles: Candle[];
  source: string;
  synthetic: boolean;
}

/** Up to `bars` closed candles, oldest first, loaded page by page: exchanges give at most 1000 at once. */
export async function loadHistory(
  provider: DataProvider,
  symbol: string,
  timeframe: Timeframe,
  bars: number,
  before?: number,
  now = Date.now(),
): Promise<History> {
  const page = (limit: number, end?: number) =>
    provider.getKlines({ symbol, timeframe, limit, before: end });
  // One more than asked: the newest one is usually still open.
  const wanted = bars + 1;
  let first = await page(Math.min(PAGE, wanted), before);
  // Demo prices cannot be continued, so they come in one piece.
  if (first.synthetic && wanted > PAGE) first = await page(wanted, before);
  const { source, synthetic } = first;
  const found = new Map<number, Candle>();
  const add = (list: Candle[]) => {
    for (const c of list) if (before === undefined || c.time < before) found.set(c.time, c);
  };
  add(first.candles);
  // Put together from smaller bars, a page can be shorter than asked, and pages side by side would leave holes.
  const base = synthetic ? null : baseTimeframe(symbol, timeframe);
  if (base && found.size > 0 && found.size < wanted) {
    const ratio = tfMs(timeframe) / tfMs(base);
    const small = (wanted - found.size + 1) * ratio;
    const older = await loadHistory(provider, symbol, base, small, lowest(found), now);
    add(together(older.candles, timeframe));
  }
  // Several pages at once. Where an exchange has gaps the pages overlap, so no candle is missed.
  while (!synthetic && !base && found.size > 0 && found.size < wanted) {
    const size = found.size;
    const oldest = lowest(found);
    const pages = Math.min(PARALLEL, Math.ceil((wanted - size) / PAGE));
    const results = await Promise.all(
      Array.from({ length: pages }, (_, i) => oldest - i * PAGE * tfMs(timeframe))
        // Large bars reach back before 1970, which exchanges refuse.
        .filter((end) => end > 0)
        .map((end) => page(PAGE, end)),
    );
    for (const r of results) add(r.candles);
    if (found.size === size) break;
  }
  const out = [...found.values()].sort((x, y) => x.time - y.time);
  const closed = out.filter((c) => closeTime(c.time, timeframe) <= now);
  return { candles: closed.slice(-bars), source, synthetic };
}

function lowest(candles: Map<number, Candle>): number {
  let t = Infinity;
  for (const k of candles.keys()) if (k < t) t = k;
  return t;
}

function closeTime(open: number, timeframe: Timeframe): number {
  if (timeframe !== '1M') return open + tfMs(timeframe);
  const d = new Date(open);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}
