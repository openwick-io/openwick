import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateDemoCandles } from '../data/demo';
import type { Timeframe } from '../data/types';
import { MockMarketplace } from './mock';
import { createMarketplaceClient } from './index';
import { MockAuth } from './auth';

const getCandles = async (symbol: string, interval: string, limit: number) =>
  generateDemoCandles(
    symbol,
    (interval === 'any' ? '1h' : interval) as Timeframe,
    limit,
    Date.UTC(2026, 0, 1),
  );

describe('MockMarketplace', () => {
  afterEach(() => vi.useRealTimers());
  const m = new MockMarketplace({ getCandles, random: () => 0 });

  it('has a user and a feed with strategies and indicators', async () => {
    expect((await m.me())?.display_name).toBe('Demo Trader');
    const feed = await m.feed();
    expect(feed).toHaveLength(4);
    expect(feed.filter((f) => f.kind === 'strategy')).toHaveLength(2);
    expect(feed.some((f) => f.status === 'past_due')).toBe(true);
  });

  it('derives signal history from candles', async () => {
    const feed = await m.feed();
    const strat = feed[0]!.listing;
    const candles = await getCandles('BTCUSDT', strat.timeframe, 500);
    const times = new Set(candles.map((c) => c.time));
    const sigs = await m.listingSignals(strat.id, { symbol: 'BTCUSDT' });
    expect(sigs.length).toBeGreaterThan(2);
    for (const s of sigs) {
      expect(times.has(s.bar_time)).toBe(true);
      expect(s.symbol).toBe('BTCUSDT');
      if (s.side === 'buy') expect(s.stop_loss!).toBeLessThan(s.price);
      if (s.side === 'sell') expect(s.stop_loss!).toBeGreaterThan(s.price);
    }
    expect(await m.listingSignals(feed[2]!.listing.id, {})).toEqual([]);
    expect((await m.signals({ symbol: 'SOLUSDT', limit: 3 })).length).toBeLessThanOrEqual(3);
  });

  it('returns indicator series aligned to candles', async () => {
    const feed = await m.feed();
    const ribbon = await m.series(feed[2]!.listing.id, { symbol: 'BTCUSDT', interval: '1h' });
    expect(ribbon.plots).toHaveLength(3);
    expect(ribbon.plots.every((p) => p.pane === 'price' && p.points.length === ribbon.bars)).toBe(
      true,
    );
    const osc = await m.series(feed[3]!.listing.slug, { symbol: 'BTCUSDT', interval: '15m' });
    expect(osc.plots[0]!.pane).toBe('new');
    expect(osc.hlines.map((h) => h.value)).toEqual([80, 20]);
    for (const [, v] of osc.plots[0]!.points) if (v !== null) expect(v).toBeGreaterThanOrEqual(0);
    await expect(m.series('missing', { symbol: 'X', interval: '1h' })).rejects.toThrow();
  });

  it('streams signals until stopped', async () => {
    vi.useFakeTimers();
    const mm = new MockMarketplace({ getCandles, random: () => 0, signalEveryMs: 1000 });
    const got: number[] = [];
    const stop = mm.streamSignals((e) => got.push(e.id));
    await vi.advanceTimersByTimeAsync(3500);
    expect(got.length).toBeGreaterThanOrEqual(3);
    stop();
    const n = got.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(got.length).toBe(n);
    expect(new Set(got).size).toBe(got.length);
  });
});

describe('createMarketplaceClient', () => {
  it('picks the right mode', () => {
    const session = new MockAuth();
    const base = {
      getCandles,
      session,
      signedIn: false,
      platformUrl: 'https://openwick.io',
    };
    expect(createMarketplaceClient({ ...base, mock: true, embedded: false })?.mode).toBe('mock');
    expect(createMarketplaceClient({ ...base, mock: false, embedded: true })?.mode).toBe('web');
    expect(createMarketplaceClient({ ...base, mock: false, embedded: false })).toBeNull();
    expect(
      createMarketplaceClient({ ...base, mock: false, embedded: false, signedIn: true })?.mode,
    ).toBe('token');
    expect(
      createMarketplaceClient({
        ...base,
        mock: false,
        embedded: false,
        signedIn: true,
        platformUrl: 'bad url',
      }),
    ).toBeNull();
  });
});
