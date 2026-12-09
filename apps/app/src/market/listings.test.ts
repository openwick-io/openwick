import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchListing,
  fetchListings,
  listingFiles,
  listingQueryString,
  normalise,
  type ListingDetail,
} from './listings';
import { MarketError } from './errors';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('listing queries', () => {
  it('builds a compact query string', () => {
    expect(listingQueryString({})).toBe('?limit=24');
    expect(
      listingQueryString({ q: '  rsi ', kind: 'strategy', sort: 'forks', cursor: 'c1', limit: 5 }),
    ).toBe('?q=rsi&kind=strategy&sort=forks&cursor=c1&limit=5');
    expect(listingQueryString({ sort: 'newest' })).toBe('?limit=24');
  });
});

describe('fetchListings', () => {
  it('reads the public list without credentials', async () => {
    const f = vi.fn(async () => json({ items: [{ slug: 'a' }], total: 7, next_cursor: 'n' }));
    vi.stubGlobal('fetch', f);
    const r = await fetchListings('https://openwick.io', { q: 'ema' });
    expect(r).toEqual({ items: [{ slug: 'a' }], total: 7, next_cursor: 'n' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://openwick.io/api/v1/listings?q=ema&limit=24');
    expect(init.headers).toEqual({ accept: 'application/json' });
  });
  it('tolerates a malformed body', async () => {
    vi.stubGlobal('fetch', async () => json({ items: 'x' }));
    expect(await fetchListings('https://openwick.io', {})).toEqual({
      items: [],
      total: 0,
      next_cursor: null,
    });
  });
  it('gives a friendly error when the site cannot be reached', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    await expect(fetchListings('https://openwick.io', {})).rejects.toThrow(
      /Could not reach the Openwick marketplace/,
    );
  });
  it('gives a friendly error on a server failure', async () => {
    vi.stubGlobal('fetch', async () => json({}, 500));
    await expect(fetchListings('https://openwick.io', {})).rejects.toBeInstanceOf(MarketError);
  });
});

describe('fetchListing', () => {
  it('encodes the slug and reports a missing listing', async () => {
    const f = vi.fn(async () => json({}, 404));
    vi.stubGlobal('fetch', f);
    await expect(fetchListing('https://openwick.io', 'a/b')).rejects.toThrow(/no longer available/);
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe(
      'https://openwick.io/api/v1/listings/a%2Fb',
    );
  });
});

describe('listingFiles', () => {
  const base = { slug: 's' } as ListingDetail;
  it('prefers files, falls back to source, or none', () => {
    expect(listingFiles({ ...base, files: { 'main.star': 'a', 'lib/x.star': 'b' } })).toEqual({
      'main.star': 'a',
      'lib/x.star': 'b',
    });
    expect(listingFiles({ ...base, source: 'plot(1)' })).toEqual({ 'main.star': 'plot(1)' });
    expect(listingFiles({ ...base, files: {} })).toBeNull();
  });
});

describe('normalise', () => {
  it('scales to 0..1 and handles flat or short series', () => {
    expect(normalise([10, 20, 15])).toEqual([0, 1, 0.5]);
    expect(normalise([3, 3])).toEqual([0.5, 0.5]);
    expect(normalise([1])).toEqual([]);
  });
});

describe('fetchListing shape', () => {
  it('rejects a response that is not a listing', async () => {
    vi.stubGlobal('fetch', async () => json({ items: [] }));
    await expect(fetchListing('https://openwick.io', 'x')).rejects.toThrow(/Unexpected response/);
  });
});
