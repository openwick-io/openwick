import { describe, expect, it, vi } from 'vitest';
import { BinanceRestProvider } from './binance';
import { backfill } from './exchange-common';

const bar = (time: number) => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1 });
const HOUR = 3600_000;

describe('a long history', () => {
  /** A market whose first bar is at 10; `skip` bars of a page are lost, as at an exchange that counts `end` itself. */
  const market = (skip: number) =>
    vi.fn((n: number, end = 5000) =>
      Promise.resolve(
        Array.from({ length: n - skip }, (_, i) => end - n + skip + i)
          .filter((t) => t >= 10)
          .map(bar),
      ),
    );
  it.each([0, 1])('has no holes and nothing twice (%i lost)', async (skip) => {
    const get = market(skip);
    const o = { limit: 1500, before: 4000, page: 100, step: 1, parallel: 6 };
    const got = await backfill(o, get);
    expect(got.map((c) => c.time)).toEqual(Array.from({ length: 1500 }, (_, i) => 2500 + i));
    const all = await backfill({ ...o, limit: 9000 }, get);
    expect(all[0]?.time).toBe(10);
    expect(all).toHaveLength(3990);
    expect(await backfill({ ...o, before: 10 }, get)).toEqual([]);
  });
  it('still fills the first load when a page is one short', async () => {
    const got = await backfill({ limit: 300, page: 100, step: 1, parallel: 5 }, market(1));
    expect(got).toHaveLength(300);
  });

  it('comes from Binance side by side, and never from before 1970', async () => {
    const ends: number[] = [];
    let open = 0;
    let most = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      const u = new URL(url);
      const end = Number(u.searchParams.get('endTime'));
      ends.push(end);
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 2));
      open--;
      const last = Math.floor(end / HOUR);
      const rows = Array.from({ length: 1000 }, (_, i) => (last - 999 + i) * HOUR)
        .filter((t) => t >= 0)
        .map((t) => [t, '1', '1', '1', '1', '1']);
      return new Response(JSON.stringify(rows));
    });
    const p = new BinanceRestProvider();
    const req = { symbol: 'BTCUSDT', timeframe: '1h' as const, before: 400_000 * HOUR };
    const r = await p.getKlines({ ...req, limit: 6000 });
    expect(r.candles).toHaveLength(6000);
    expect(r.candles.every((c, i) => !i || c.time - r.candles[i - 1]!.time === HOUR)).toBe(true);
    expect(most).toBe(6);
    ends.length = 0;
    await p.getKlines({ ...req, before: 1500 * HOUR, limit: 6000 });
    expect(ends.every((e) => e > 0)).toBe(true);
    vi.unstubAllGlobals();
  });
});
