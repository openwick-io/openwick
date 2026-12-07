import type { Candle } from '@openwick/chart';
import type { MarketMode, MarketplaceClient, SignalQuery, SignalStreamStatus } from './client';
import { MarketError } from './errors';
import type { FeedItem, ListingCard, RunResult, SignalEvent, SignalSide, User } from './types';

export interface MockMarketplaceOptions {
  /** Candle source so mock signals and series line up with what the chart shows. */
  getCandles(symbol: string, interval: string, limit: number): Promise<Candle[]>;
  random?: () => number;
  /** Interval between live mock signals (default 12 s; the first comes after ~4 s). */
  signalEveryMs?: number;
}

const SITE = 'https://openwick.io';

const USER: User = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'trader@demo.openwick.io',
  username: 'demotrader',
  display_name: 'Demo Trader',
  avatar_url: null,
  role: 'user',
  is_creator: false,
  email_verified: true,
  created_at: '2026-01-01T00:00:00Z',
};

function card(
  n: number,
  kind: ListingCard['kind'],
  slug: string,
  title: string,
  summary: string,
  category: string,
  symbols: string[],
  timeframe: string,
  creator: string,
): ListingCard {
  return {
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
    slug,
    kind,
    title,
    summary,
    category,
    tags: [category.toLowerCase()],
    markets: ['crypto'],
    symbols,
    timeframe,
    rating_avg: 4.2 + n / 10,
    rating_count: 30 + n * 17,
    sales_count: 120 + n * 41,
    from_price_cents: 1900 + n * 1000,
    currency: 'usd',
    billing_from: 'monthly',
    creator: { username: creator, display_name: creator, avatar_url: null, level: 'pro' },
    preview: Array.from({ length: 30 }, (_, i) => 0.5 + 0.4 * Math.sin(i / (3 + n))),
  };
}

const LISTINGS: FeedItem[] = [
  {
    listing: card(
      1,
      'strategy',
      'momentum-breakout-pro',
      'Momentum Breakout Pro',
      'Trend-following breakouts with ATR stops.',
      'Momentum',
      ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
      '1h',
      'quantlab',
    ),
    kind: 'strategy',
    tier: 'pro',
    status: 'active',
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
    timeframe: '1h',
  },
  {
    listing: card(
      2,
      'strategy',
      'mean-reversion-scalper',
      'Mean Reversion Scalper',
      'Fades short-term extremes on liquid pairs.',
      'Mean reversion',
      ['BTCUSDT', 'ETHUSDT'],
      '15m',
      'fadeking',
    ),
    kind: 'strategy',
    tier: 'standard',
    status: 'past_due',
    symbols: ['BTCUSDT', 'ETHUSDT'],
    timeframe: '15m',
  },
  {
    listing: card(
      3,
      'indicator',
      'trend-ribbon',
      'Trend Ribbon',
      'Three adaptive EMAs that show trend strength at a glance.',
      'Trend',
      ['*'],
      'any',
      'quantlab',
    ),
    kind: 'indicator',
    tier: 'basic',
    status: 'active',
    symbols: ['*'],
    timeframe: 'any',
  },
  {
    listing: card(
      4,
      'indicator',
      'smart-money-oscillator',
      'Smart Money Oscillator',
      'Smoothed momentum oscillator with exhaustion zones.',
      'Oscillators',
      ['*'],
      'any',
      'orderflowlabs',
    ),
    kind: 'indicator',
    tier: 'standard',
    status: 'active',
    symbols: ['*'],
    timeframe: 'any',
  },
];

function ema(src: readonly number[], len: number): (number | null)[] {
  const k = 2 / (len + 1);
  const out: (number | null)[] = [];
  let prev: number | null = null;
  let sum = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i] as number;
    if (prev === null) {
      sum += v;
      if (i === len - 1) prev = sum / len;
      out.push(prev);
    } else {
      prev = v * k + prev * (1 - k);
      out.push(prev);
    }
  }
  return out;
}

/** RSI (Wilder) smoothed with a 3-bar SMA, 0..100. */
function oscillator(close: readonly number[], len = 14): (number | null)[] {
  const raw: (number | null)[] = [];
  let gain = 0;
  let loss = 0;
  for (let i = 0; i < close.length; i++) {
    if (i === 0) {
      raw.push(null);
      continue;
    }
    const d = (close[i] as number) - (close[i - 1] as number);
    const g = Math.max(0, d);
    const l = Math.max(0, -d);
    if (i <= len) {
      gain += g / len;
      loss += l / len;
      raw.push(i === len ? (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)) : null);
    } else {
      gain = (gain * (len - 1) + g) / len;
      loss = (loss * (len - 1) + l) / len;
      raw.push(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
    }
  }
  return raw.map((_, i) => {
    const w = raw.slice(Math.max(0, i - 2), i + 1);
    if (w.length < 3 || w.some((x) => x === null)) return null;
    return (w as number[]).reduce((a, b) => a + b, 0) / 3;
  });
}

/**
 * Development stand-in for the marketplace backend (`?mockmarket=1`): a signed-in demo user with
 * two strategy and two indicator subscriptions, signal history derived from the chart's own
 * candles, and a live signal every few seconds. Not real signals.
 */
export class MockMarketplace implements MarketplaceClient {
  readonly mode: MarketMode = 'mock';
  readonly siteUrl = SITE;
  private readonly getCandles: MockMarketplaceOptions['getCandles'];
  private readonly random: () => number;
  private readonly every: number;
  private nextId = 10_000_000;

  constructor(opts: MockMarketplaceOptions) {
    this.getCandles = opts.getCandles;
    this.random = opts.random ?? Math.random;
    this.every = opts.signalEveryMs ?? 12_000;
  }

  async me(): Promise<User | null> {
    return { ...USER };
  }

  private published = new Map<string, string>();
  async publishScript(input: {
    remoteId?: string;
    title: string;
  }): Promise<{ id: string; slug: string }> {
    const id = input.remoteId ?? `scr_mock_${this.nextId++}`;
    const slug = `${input.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-mock`;
    this.published.set(id, slug);
    return { id, slug };
  }
  async unpublishScript(remoteId: string): Promise<void> {
    this.published.delete(remoteId);
  }

  async feed(): Promise<FeedItem[]> {
    return LISTINGS.map((f) => ({ ...f, listing: { ...f.listing }, symbols: [...f.symbols] }));
  }

  private find(listingId: string): FeedItem {
    const f = LISTINGS.find((l) => l.listing.id === listingId || l.listing.slug === listingId);
    if (!f) throw new MarketError('Listing not found', { status: 404, code: 'not_found' });
    return f;
  }

  private async history(f: FeedItem, symbol: string): Promise<SignalEvent[]> {
    const candles = await this.getCandles(symbol, f.timeframe, 500);
    const close = candles.map((c) => c.close);
    const [fastLen, slowLen] = f.listing.slug === 'mean-reversion-scalper' ? [9, 21] : [12, 26];
    const fast = ema(close, fastLen);
    const slow = ema(close, slowLen);
    const lIdx = LISTINGS.indexOf(f) + 1;
    const out: SignalEvent[] = [];
    let lastEntry = -1;
    let lastSide: SignalSide | null = null;
    const push = (i: number, side: SignalSide, note: string) => {
      const c = candles[i] as Candle;
      const p = c.close;
      out.push({
        id: lIdx * 1_000_000 + i,
        listing_id: f.listing.id,
        listing_slug: f.listing.slug,
        listing_title: f.listing.title,
        symbol,
        interval: f.timeframe,
        bar_time: c.time,
        side,
        price: p,
        stop_loss: side === 'buy' ? p * 0.98 : side === 'sell' ? p * 1.02 : null,
        take_profit: side === 'buy' ? p * 1.04 : side === 'sell' ? p * 0.96 : null,
        note,
        created_at: c.time + 1,
      });
    };
    for (let i = 1; i < candles.length; i++) {
      const [a0, b0, a1, b1] = [fast[i - 1], slow[i - 1], fast[i], slow[i]];
      if (a0 == null || b0 == null || a1 == null || b1 == null) continue;
      let side: SignalSide | null = null;
      if (a0 <= b0 && a1 > b1) side = 'buy';
      else if (a0 >= b0 && a1 < b1) side = 'sell';
      if (!side) continue;
      // close the previous position halfway between the two crosses
      if (lastEntry >= 0 && lastSide) {
        const mid = Math.floor((lastEntry + i) / 2);
        if (mid > lastEntry && mid < i) push(mid, 'close', `Exit ${lastSide}`);
      }
      push(i, side, side === 'buy' ? 'EMA cross up' : 'EMA cross down');
      lastEntry = i;
      lastSide = side;
    }
    return out;
  }

  async signals(q: SignalQuery): Promise<SignalEvent[]> {
    const lists = LISTINGS.filter(
      (f) => f.kind === 'strategy' && (!q.listingId || f.listing.id === q.listingId),
    );
    const all: SignalEvent[] = [];
    for (const f of lists) {
      const syms = q.symbol ? f.symbols.filter((s) => s === q.symbol) : f.symbols;
      for (const s of syms) all.push(...(await this.history(f, s)));
    }
    const filtered = all
      .filter((e) => q.sinceId === undefined || e.id > q.sinceId)
      .sort((a, b) => a.bar_time - b.bar_time || a.id - b.id);
    return filtered.slice(-(q.limit ?? 500));
  }

  async listingSignals(
    listingId: string,
    q: { symbol?: string; limit?: number },
  ): Promise<SignalEvent[]> {
    const f = this.find(listingId);
    if (f.kind !== 'strategy') return [];
    return this.signals({ listingId: f.listing.id, symbol: q.symbol, limit: q.limit });
  }

  async series(
    listingId: string,
    q: { symbol: string; interval: string; limit?: number },
  ): Promise<RunResult> {
    const f = this.find(listingId);
    const t0 = performance.now();
    const candles = await this.getCandles(q.symbol, q.interval, Math.min(q.limit ?? 500, 1000));
    const close = candles.map((c) => c.close);
    const pts = (vals: (number | null)[]): [number, number | null][] =>
      candles.map((c, i) => [c.time, vals[i] ?? null]);
    const base: RunResult = {
      bars: candles.length,
      duration_ms: 0,
      logs: [],
      signals: [],
      plots: [],
      hlines: [],
    };
    if (f.listing.slug === 'trend-ribbon') {
      base.plots = [
        { name: 'Fast', pane: 'price', color: '#38bdf8', points: pts(ema(close, 8)) },
        { name: 'Mid', pane: 'price', color: '#a78bfa', points: pts(ema(close, 21)) },
        { name: 'Slow', pane: 'price', color: '#f472b6', points: pts(ema(close, 55)) },
      ];
    } else if (f.listing.slug === 'smart-money-oscillator') {
      base.plots = [{ name: 'SMO', pane: 'new', color: '#22d3ee', points: pts(oscillator(close)) }];
      base.hlines = [
        { name: 'Overbought', value: 80, pane: 'new', color: '#f0616d' },
        { name: 'Oversold', value: 20, pane: 'new', color: '#2ebd85' },
      ];
    } else {
      base.signals = (await this.history(f, q.symbol)).map((e) => ({
        bar_time: e.bar_time,
        side: e.side,
        price: e.price,
        stop_loss: e.stop_loss,
        take_profit: e.take_profit,
        note: e.note,
      }));
    }
    base.duration_ms = Math.round(performance.now() - t0);
    return base;
  }

  streamSignals(
    onEvent: (e: SignalEvent) => void,
    onStatus?: (s: SignalStreamStatus) => void,
  ): () => void {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const strategies = LISTINGS.filter((f) => f.kind === 'strategy');
    const sides: SignalSide[] = ['buy', 'close', 'sell', 'close'];
    let n = 0;
    const emit = async () => {
      timer = null;
      if (stopped) return;
      const f = strategies[Math.floor(this.random() * strategies.length)] as FeedItem;
      const symbol = f.symbols[Math.floor(this.random() * f.symbols.length)] as string;
      try {
        const candles = await this.getCandles(symbol, f.timeframe, 2);
        const last = candles[candles.length - 1];
        if (last && !stopped) {
          const side = sides[n++ % sides.length] as SignalSide;
          const p = last.close;
          onEvent({
            id: this.nextId++,
            listing_id: f.listing.id,
            listing_slug: f.listing.slug,
            listing_title: f.listing.title,
            symbol,
            interval: f.timeframe,
            bar_time: last.time,
            side,
            price: p,
            stop_loss: side === 'buy' ? p * 0.98 : side === 'sell' ? p * 1.02 : null,
            take_profit: side === 'buy' ? p * 1.04 : side === 'sell' ? p * 0.96 : null,
            note: side === 'close' ? 'Take profit / exit' : `Mock ${side} signal`,
            created_at: Date.now(),
          });
        }
      } catch {
        /* candle source failed: skip this round */
      }
      if (!stopped) timer = setTimeout(() => void emit(), this.every);
    };
    onStatus?.('connecting');
    queueMicrotask(() => {
      if (!stopped) onStatus?.('open');
    });
    timer = setTimeout(() => void emit(), Math.min(4000, this.every));
    return () => {
      if (stopped) return;
      stopped = true;
      if (timer) clearTimeout(timer);
      onStatus?.('closed');
    };
  }

  loginUrl(redirect: string): string {
    return `${SITE}/login?redirect=${encodeURIComponent(redirect)}`;
  }
  browseUrl(): string {
    return `${SITE}/strategies`;
  }
  tokensUrl(): string {
    return `${SITE}/dashboard/tokens`;
  }
}
