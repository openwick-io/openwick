import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { pricePrecision, type Candle } from '@openwick/chart';
import {
  SOURCES,
  createFallbackProvider,
  createPrimaryProvider,
  createStreamingProvider,
  displaySymbol,
  olderBars,
  sourceOf,
  tfMs,
  type DataProvider,
  type StreamingProvider,
  type Timeframe,
} from '../data';
import type { ComputedStudy } from '../studies/build';
import { mergeMissed } from './missed';
import type { CompareConfig } from './workspace';

export const MAX_COMPARES = 4;
const COLORS = ['#4f8cff', '#c084fc', '#22d3ee', '#f472b6'] as const;
const PREFIX = 'cmp:';
export const compareId = (symbol: string): string => PREFIX + symbol;
export const comparedSymbol = (id: string): string | null =>
  id.startsWith(PREFIX) ? id.slice(PREFIX.length) : null;

/** With one more market, in a colour that is free. */
export const addCompare = (list: readonly CompareConfig[], symbol: string): CompareConfig[] => [
  ...list,
  {
    symbol,
    color: COLORS.find((c) => !list.some((x) => x.color === c)) ?? COLORS[0],
    visible: true,
  },
];

/**
 * The close of the other market at every bar of the chart: of its newest bar that is not later. A market that was quiet
 * keeps its last price, and nothing of the future gets into a replay. NaN before its first bar.
 */
export function alignCloses(candles: readonly Candle[], other: readonly Candle[]): Float64Array {
  const out = new Float64Array(candles.length);
  let j = -1;
  for (let i = 0; i < candles.length; i++) {
    const t = (candles[i] as Candle).time;
    while (j + 1 < other.length && (other[j + 1] as Candle).time <= t) j++;
    out[i] = j < 0 ? NaN : (other[j] as Candle).close;
  }
  return out;
}

const PAGE = 1000;
const RETRY_MS = 5000;
const MAX_FAILS = 4;

/** Keeps the bars of one compared market: as far back as the chart goes, and live. */
export class CompareFeed {
  candles: Candle[] = [];
  private readonly ctrl = new AbortController();
  private from = Infinity;
  private busy = false;
  private start = false;
  private fails = 0;
  private live: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly symbol: string,
    private readonly tf: Timeframe,
    private readonly provider: DataProvider,
    private readonly stream: StreamingProvider,
    private readonly changed: () => void,
  ) {}

  /** The chart begins at this time. */
  need(from: number): void {
    this.from = Math.min(this.from, from);
    void this.load();
  }

  stop(): void {
    this.ctrl.abort();
    this.live?.();
    if (this.timer) clearTimeout(this.timer);
  }

  private async load(): Promise<void> {
    if (this.busy || this.timer || this.fails >= MAX_FAILS) return;
    this.busy = true;
    const { signal } = this.ctrl;
    try {
      while (!signal.aborted && !this.start) {
        const first = this.candles[0];
        if (first && first.time <= this.from) break;
        const missing = first ? Math.ceil((first.time - this.from) / tfMs(this.tf)) : 0;
        const r = await this.provider.getKlines({
          symbol: this.symbol,
          timeframe: this.tf,
          limit: first ? Math.min(Math.max(missing, PAGE), olderBars(this.symbol)) : PAGE,
          before: first?.time,
          signal,
        });
        if (signal.aborted) return;
        const older = first ? r.candles.filter((c) => c.time < first.time) : r.candles;
        if (older.length === 0) this.start = true;
        this.candles = older.concat(this.candles);
        this.fails = 0;
        this.changed();
        if (!first && older.length) this.listen();
      }
    } catch {
      if (signal.aborted) return;
      this.fails++;
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.load();
      }, RETRY_MS);
    } finally {
      this.busy = false;
    }
  }

  private listen(): void {
    let wasLive = false;
    this.live = this.stream.subscribeKlines(
      this.symbol,
      this.tf,
      {
        onBar: (c) => {
          const last = this.candles[this.candles.length - 1];
          if (last && c.time < last.time) return;
          if (last && c.time > last.time + tfMs(this.tf) * 1.5) void this.fill(last.time);
          if (last?.time === c.time) this.candles[this.candles.length - 1] = c;
          else this.candles.push(c);
          this.changed();
        },
        current: () => this.candles[this.candles.length - 1],
        onStatus: (s) => {
          if (s !== 'live') return;
          const last = this.candles[this.candles.length - 1];
          if (wasLive && last) void this.fill(last.time);
          wasLive = true;
        },
      },
      this.candles[this.candles.length - 1],
    );
  }

  /** Bars that were missed while the connection was gone. */
  private async fill(since: number): Promise<void> {
    try {
      const { signal } = this.ctrl;
      const r = await this.provider.getKlines({
        symbol: this.symbol,
        timeframe: this.tf,
        limit: PAGE,
        signal,
      });
      if (signal.aborted || r.synthetic) return;
      this.candles = mergeMissed(this.candles, r.candles, since);
      this.changed();
    } catch {
      /* The next reconnect tries again; until then the line keeps its last price. */
    }
  }
}

/** The compared markets of one chart, as lines with what the legend needs. */
export function useCompare(o: {
  list: readonly CompareConfig[] | undefined;
  /** The market of the chart itself. It is not compared with itself. */
  symbol: string;
  timeframe: Timeframe;
  demo: boolean;
  ready: boolean;
  candlesRef: MutableRefObject<Candle[]>;
  version: number;
}): ComputedStudy[] {
  const { timeframe, demo, ready, candlesRef, version } = o;
  const list = useMemo(
    () => (o.list ?? []).filter((c) => c.symbol !== o.symbol),
    [o.list, o.symbol],
  );
  const feeds = useRef(new Map<string, CompareFeed>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [rev, setRev] = useState(0);
  const key = (symbol: string) => `${symbol}|${timeframe}|${demo}`;

  useEffect(() => {
    const all = feeds.current;
    const wanted = new Set(ready ? list.map((c) => key(c.symbol)) : []);
    for (const [k, f] of all)
      if (!wanted.has(k)) {
        f.stop();
        all.delete(k);
      }
    const from = candlesRef.current[0]?.time;
    if (!ready || from === undefined) return;
    for (const c of list) {
      const k = key(c.symbol);
      let feed = all.get(k);
      if (!feed) {
        feed = new CompareFeed(
          c.symbol,
          timeframe,
          demo ? createFallbackProvider() : createPrimaryProvider(),
          createStreamingProvider(demo),
          () => {
            timer.current ??= setTimeout(() => {
              timer.current = null;
              setRev((n) => n + 1);
            }, 250);
          },
        );
        all.set(k, feed);
      }
      feed.need(from);
    }
    // version: the chart may have older bars now
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, timeframe, demo, ready, version]);
  useEffect(() => {
    const all = feeds.current;
    return () => {
      for (const f of all.values()) f.stop();
      all.clear();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, []);

  return useMemo(() => {
    if (!ready) return [];
    return list.map((c): ComputedStudy => {
      const bars = feeds.current.get(key(c.symbol))?.candles ?? [];
      const values = alignCloses(candlesRef.current, bars);
      const title = `${displaySymbol(c.symbol)} · ${SOURCES[sourceOf(c.symbol)].short}`;
      const id = compareId(c.symbol);
      return {
        id,
        title,
        pane: 'price',
        visible: c.visible,
        precision: pricePrecision(bars[bars.length - 1]?.close ?? 1),
        outputs: [{ key: 'close', label: 'Close', color: c.color, values }],
        spec: { id, title, pane: 'price', visible: c.visible, plots: [] },
        config: null,
      };
    });
    // rev, version: new prices
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, timeframe, demo, ready, version, rev]);
}
