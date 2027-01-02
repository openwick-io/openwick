import type { Candle } from '@openwick/chart';
import { loadHistory } from '../agent/history';
import {
  baseTimeframe,
  tfMs,
  type DataProvider,
  type StreamingProvider,
  type Timeframe,
} from '../data';
import { evaluate, type EvalCtx } from './evaluate';
import { conditionsOf, isBarAlert, type Alert, type AlertFire } from './types';

export interface EngineDeps {
  /** Live data for symbols other than the one on the chart. */
  stream: StreamingProvider;
  /** REST history (indicator warm-up, % move seeding). */
  provider: DataProvider;
  getAlerts(): Alert[];
  /** The alert fired. The host updates the store (status, counters) and delivers it. */
  onFire(alert: Alert, fire: AlertFire): void;
  /** The alert passed its expiry time. */
  onExpire(id: string): void;
  now?(): number;
}

interface Sample {
  t: number;
  p: number;
}

interface BarFeed {
  key: string;
  symbol: string;
  tf: Timeframe;
  candles: Candle[];
  ready: boolean;
  stop: () => void;
  abort: AbortController;
}

const moves = (a: Alert) => conditionsOf(a).flatMap((c) => (c.kind === 'pctmove' ? [c] : []));

/** Minimum gap between two fires of one `every` alert, so a price jittering on the level cannot spam. */
export const EVERY_COOLDOWN_MS = 5_000;
const HISTORY_BARS = 400;
const SAMPLE_MS = 1_000;

/**
 * Evaluates all alerts against streamed data. It owns at most one ticker socket (all symbols
 * except the one on the chart, which feeds it through `chartTick`) and one kline socket per
 * distinct (symbol, timeframe) needed by bar-based alerts other than the chart's own.
 *
 * Evaluation is edge-triggered with per-alert memory, so reconnects and replayed bars never
 * produce duplicate fires: a bar is evaluated once per alert, and a condition must become false
 * before it can fire again.
 */
export class AlertEngine {
  private readonly mem = new Map<string, number | null>();
  private readonly sigs = new Map<string, string>();
  private readonly lastBar = new Map<string, number>();
  private readonly samples = new Map<string, Sample[]>();
  private readonly seeded = new Set<string>();
  private readonly source = new Map<string, 'chart' | 'ticker'>();
  private readonly feeds = new Map<string, BarFeed>();
  private chart: { symbol: string; tf: Timeframe } | null = null;
  /** The newest bar of a feed, and whether the exchange said that it is finished. */
  private readonly newest = new Map<string, { time: number; closed: boolean }>();
  private tickerKey = '';
  private stopTicker: (() => void) | null = null;
  private destroyed = false;

  constructor(private readonly deps: EngineDeps) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  /** Call whenever the alert list changes (and when the chart symbol / timeframe changes). */
  sync(chart?: { symbol: string; tf: Timeframe } | null): void {
    if (this.destroyed) return;
    if (chart !== undefined) {
      if (chart?.symbol !== this.chart?.symbol) this.resetSymbolMem(this.chart?.symbol);
      if (this.chart && (chart?.symbol !== this.chart.symbol || chart.tf !== this.chart.tf))
        this.newest.delete(`${this.chart.symbol}|${this.chart.tf}`);
      this.chart = chart;
    }
    const alerts = this.deps.getAlerts();
    const live = new Set<string>();
    const now = this.now();
    for (const a of alerts) {
      const sig = JSON.stringify([a.symbol, a.timeframe, conditionsOf(a), a.frequency, a.status]);
      if (this.sigs.get(a.id) !== sig) {
        this.sigs.set(a.id, sig);
        this.mem.delete(a.id);
        this.lastBar.delete(a.id);
      }
      if (a.status !== 'active') continue;
      if (a.expiresAt !== null && a.expiresAt <= now) {
        this.deps.onExpire(a.id);
        continue;
      }
      live.add(a.id);
    }
    for (const id of [...this.sigs.keys()])
      if (!alerts.some((a) => a.id === id)) {
        this.sigs.delete(id);
        this.mem.delete(id);
        this.lastBar.delete(id);
      }

    const active = alerts.filter((a) => live.has(a.id));
    // ticker socket: symbols with tick alerts that are not on the chart. A % move needs the price at every moment, too.
    const tickSymbols = [
      ...new Set(active.filter((a) => !isBarAlert(a) || moves(a).length > 0).map((a) => a.symbol)),
    ].filter((s) => s !== this.chart?.symbol);
    this.setTicker(tickSymbols.sort());
    // kline sockets: bar alerts not covered by the chart's own stream
    const wanted = new Map<string, { symbol: string; tf: Timeframe }>();
    for (const a of active)
      if (isBarAlert(a) && !(this.chart?.symbol === a.symbol && this.chart.tf === a.timeframe))
        wanted.set(`${a.symbol}|${a.timeframe}`, { symbol: a.symbol, tf: a.timeframe });
    for (const [k, f] of this.feeds)
      if (!wanted.has(k)) {
        f.abort.abort();
        f.stop();
        this.feeds.delete(k);
        this.newest.delete(k);
      }
    for (const [k, w] of wanted) if (!this.feeds.has(k)) this.openFeed(k, w.symbol, w.tf);
    // % move alerts need a window of history
    for (const a of active) for (const c of moves(a)) void this.seedWindow(a.symbol, c.minutes);
  }

  destroy(): void {
    this.destroyed = true;
    this.stopTicker?.();
    this.stopTicker = null;
    for (const f of this.feeds.values()) {
      f.abort.abort();
      f.stop();
    }
    this.feeds.clear();
  }

  /** The chart's own stream: live bar updates for (symbol, tf). `candles` includes `c` as its newest bar. */
  chartTick(
    symbol: string,
    tf: Timeframe,
    c: Candle,
    closed: boolean,
    candles: readonly Candle[],
  ): void {
    if (this.destroyed) return;
    if (this.chart && (this.chart.symbol !== symbol || this.chart.tf !== tf)) return;
    this.price('chart', symbol, c.close);
    this.bar(symbol, tf, c, closed, candles);
  }

  /**
   * Some exchanges never say that a bar is finished: it is when the next one begins. After a gap nobody knows how the last
   * bar ended, so it is left out.
   */
  private bar(
    symbol: string,
    tf: Timeframe,
    c: Candle,
    closed: boolean,
    candles: readonly Candle[],
  ): void {
    const key = `${symbol}|${tf}`;
    const last = this.newest.get(key);
    this.newest.set(key, {
      time: c.time,
      closed: closed || (last?.time === c.time && last.closed),
    });
    if (last && !last.closed && c.time > last.time && c.time - last.time < tfMs(tf) * 1.5)
      this.closedBar(symbol, tf, candles.slice(0, -1));
    if (closed) this.closedBar(symbol, tf, candles);
  }

  private resetSymbolMem(symbol: string | undefined): void {
    if (!symbol) return;
    for (const a of this.deps.getAlerts())
      if (a.symbol === symbol && !isBarAlert(a)) this.mem.delete(a.id);
    this.source.delete(symbol);
  }

  private setTicker(symbols: string[]): void {
    const key = symbols.join(',');
    if (key === this.tickerKey) return;
    this.tickerKey = key;
    this.stopTicker?.();
    this.stopTicker = null;
    if (!key) return;
    this.stopTicker = this.deps.stream.subscribeTickers(symbols, (t) =>
      this.price('ticker', t.symbol, t.last),
    );
  }

  private price(src: 'chart' | 'ticker', symbol: string, price: number): void {
    if (!Number.isFinite(price)) return;
    const now = this.now();
    // A symbol that switches between the chart feed and the ticker feed has two unrelated
    // price series in demo mode: forget the memory so the switch itself never fires.
    if (this.source.get(symbol) !== src) {
      this.resetSymbolMem(symbol);
      this.source.set(symbol, src);
    }
    this.record(symbol, price, now);
    for (const a of this.deps.getAlerts()) {
      if (a.symbol !== symbol || a.status !== 'active' || isBarAlert(a)) continue;
      if (a.expiresAt !== null && a.expiresAt <= now) {
        this.deps.onExpire(a.id);
        continue;
      }
      this.run(a, { price, time: now, priceAgo: (m) => this.priceAgo(symbol, m, now) }, now, price);
    }
  }

  private closedBar(symbol: string, tf: Timeframe, candles: readonly Candle[]): void {
    const bar = candles[candles.length - 1];
    if (!bar) return;
    const now = this.now();
    for (const a of this.deps.getAlerts()) {
      if (a.symbol !== symbol || a.timeframe !== tf || a.status !== 'active' || !isBarAlert(a))
        continue;
      if (a.expiresAt !== null && a.expiresAt <= now) {
        this.deps.onExpire(a.id);
        continue;
      }
      if (bar.time <= (this.lastBar.get(a.id) ?? -Infinity)) continue; // replayed bar
      this.lastBar.set(a.id, bar.time);
      const ctx = (list: readonly Candle[]): EvalCtx => {
        const last = list[list.length - 1] as Candle;
        return {
          price: last.close,
          time: last.time,
          candles: list,
          priceAgo: (m) => this.priceAgo(symbol, m, now),
        };
      };
      if (!this.mem.has(a.id) && candles.length >= 2)
        this.mem.set(
          a.id,
          evaluate(a, { ...ctx(candles.slice(0, -1)), priceAgo: undefined }, null).mem,
        );
      this.run(a, ctx(candles), now, bar.close);
    }
  }

  private run(a: Alert, ctx: EvalCtx, now: number, price: number): void {
    const prev = this.mem.has(a.id) ? (this.mem.get(a.id) ?? null) : null;
    const r = evaluate(a, ctx, prev);
    this.mem.set(a.id, r.mem);
    if (r.fire === null) return;
    if (
      a.frequency === 'every' &&
      a.lastFiredAt !== null &&
      now - a.lastFiredAt < EVERY_COOLDOWN_MS
    )
      return;
    this.deps.onFire(a, {
      id: `${a.id}-${now.toString(36)}`,
      alertId: a.id,
      symbol: a.symbol,
      time: now,
      price,
      text: r.fire,
      message: a.message,
    });
  }

  // ---- rolling price history for % move alerts
  private record(symbol: string, price: number, t: number): void {
    let list = this.samples.get(symbol);
    if (!list) this.samples.set(symbol, (list = []));
    const last = list[list.length - 1];
    if (last && t - last.t < SAMPLE_MS) {
      last.p = price;
      return;
    }
    list.push({ t, p: price });
    const keep = t - 1001 * 60_000;
    let i = 0;
    while (i < list.length - 1 && (list[i + 1] as Sample).t < keep) i++;
    if (i > 0) list.splice(0, i);
  }

  private priceAgo(symbol: string, minutes: number, now: number): number | null {
    const list = this.samples.get(symbol);
    if (!list) return null;
    const target = now - minutes * 60_000;
    let found: number | null = null;
    for (const s of list) {
      if (s.t <= target) found = s.p;
      else break;
    }
    return found;
  }

  private async seedWindow(symbol: string, minutes: number): Promise<void> {
    const key = `${symbol}|${minutes}`;
    if (this.seeded.has(key)) return;
    this.seeded.add(key);
    try {
      const r = await this.deps.provider.getKlines({
        symbol,
        timeframe: '1m',
        limit: Math.min(1000, minutes + 2),
      });
      if (this.destroyed) return;
      let list = this.samples.get(symbol);
      if (!list) this.samples.set(symbol, (list = []));
      const first = list[0]?.t ?? Infinity;
      const old = r.candles
        .map((c) => ({ t: c.time + 60_000, p: c.close }))
        .filter((s) => s.t < first && s.t < this.now());
      list.unshift(...old);
    } catch {
      this.seeded.delete(key); // retry on the next sync
    }
  }

  // ---- own kline feeds
  private openFeed(key: string, symbol: string, tf: Timeframe): void {
    const abort = new AbortController();
    const feed: BarFeed = { key, symbol, tf, candles: [], ready: false, stop: () => {}, abort };
    this.feeds.set(key, feed);
    void (async () => {
      try {
        const r = await this.deps.provider.getKlines({
          symbol,
          timeframe: tf,
          limit: HISTORY_BARS,
          signal: abort.signal,
        });
        feed.candles = r.candles.slice();
        // Put together from smaller bars, one request can bring too few for a long average.
        const first = feed.candles[0];
        const missing = HISTORY_BARS - feed.candles.length;
        if (first && missing > 0 && !r.synthetic && baseTimeframe(symbol, tf)) {
          const older = await loadHistory(this.deps.provider, symbol, tf, missing, first.time);
          feed.candles.unshift(...older.candles);
        }
        if (abort.signal.aborted || this.destroyed) return;
        feed.ready = true;
        feed.stop = this.deps.stream.subscribeKlines(
          symbol,
          tf,
          {
            onBar: (c, closed) => {
              const arr = feed.candles;
              const last = arr[arr.length - 1];
              if (last && c.time < last.time) return;
              if (last && c.time === last.time) arr[arr.length - 1] = c;
              else arr.push(c);
              if (arr.length > HISTORY_BARS * 2) arr.splice(0, arr.length - HISTORY_BARS);
              this.bar(symbol, tf, c, closed, arr);
            },
          },
          arr(feed.candles),
        );
      } catch {
        if (!abort.signal.aborted && this.feeds.get(key) === feed) this.feeds.delete(key); // retried on next sync
      }
    })();
  }
}

function arr(c: Candle[]): Candle | undefined {
  return c[c.length - 1];
}
