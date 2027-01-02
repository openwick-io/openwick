import { describe, expect, it, vi } from 'vitest';
import { HttpMarketplaceClient, normalizeSiteUrl } from './http';
import { MarketError } from './errors';
import type { SignalEvent } from './types';

const TOKEN = 'owk_secretSECRET123';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  });
  return { f: f as unknown as typeof fetch, calls };
}

const sig: SignalEvent = {
  id: 1,
  listing_id: 'L',
  listing_slug: 'l',
  listing_title: 'L',
  symbol: 'BTCUSDT',
  interval: '1h',
  bar_time: 1,
  side: 'buy',
  price: 1,
  stop_loss: null,
  take_profit: null,
  note: '',
  created_at: 1,
};

describe('normalizeSiteUrl', () => {
  it('normalises and validates', () => {
    expect(normalizeSiteUrl('')).toBe('');
    expect(normalizeSiteUrl('https://openwick.io/')).toBe('https://openwick.io');
    expect(normalizeSiteUrl(' http://localhost:5173// ')).toBe('http://localhost:5173');
    expect(() => normalizeSiteUrl('ftp://x')).toThrow(MarketError);
    expect(() => normalizeSiteUrl('nope')).toThrow(MarketError);
  });
});

describe('HttpMarketplaceClient', () => {
  it('the profile picture: with the sign-in, only real picture types, else null', async () => {
    let type = 'image/webp';
    let status = 200;
    const { f, calls } = fakeFetch(
      () =>
        new Response(new Uint8Array([1, 2, 255]), { status, headers: { 'content-type': type } }),
    );
    const c = new HttpMarketplaceClient({
      siteUrl: 'https://openwick.io',
      token: 'owk_x',
      fetchImpl: f,
    });
    expect(await c.picture()).toBe('data:image/webp;base64,AQL/');
    expect(calls[0]!.url).toBe('https://openwick.io/api/v1/me/avatar');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer owk_x');
    type = 'image/svg+xml';
    expect(await c.picture()).toBeNull();
    type = 'image/webp';
    status = 404;
    expect(await c.picture()).toBeNull();
  });

  it('cookie mode: same origin, credentials include, no auth header', async () => {
    const { f, calls } = fakeFetch(() => json({ items: [] }));
    const c = new HttpMarketplaceClient({ siteUrl: '', fetchImpl: f });
    expect(c.mode).toBe('web');
    await c.feed();
    expect(calls[0]!.url).toBe('/api/v1/subscriptions/feed');
    expect(calls[0]!.init.credentials).toBe('include');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('saves a draft and returns its page on the website', async () => {
    const { f, calls } = fakeFetch(() => json({ id: 'scr_1' }, 201));
    const c = new HttpMarketplaceClient({ siteUrl: 'https://o.io/', token: TOKEN, fetchImpl: f });
    const draft = {
      kind: 'indicator' as const,
      title: 'EMA',
      files: { 'main.star': 'plot("a", close)' },
      params: [],
    };
    expect(await c.saveDraft(draft)).toBe('https://o.io/creator/listings/scr_1');
    expect(calls[0]!.url).toBe('https://o.io/api/v1/drafts');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(draft);
  });

  it('token mode: bearer header, credentials omitted, token never in URL', async () => {
    const { f, calls } = fakeFetch(() => json({ items: [sig] }));
    const c = new HttpMarketplaceClient({ siteUrl: 'https://o.io/', token: TOKEN, fetchImpl: f });
    expect(c.mode).toBe('token');
    const items = await c.signals({ symbol: 'BTCUSDT', sinceId: 5, limit: 10 });
    expect(items).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://o.io/api/v1/signals?symbol=BTCUSDT&since_id=5&limit=10');
    expect(calls[0]!.url).not.toContain(TOKEN);
    expect(calls[0]!.init.credentials).toBe('omit');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it('me() returns null on 401', async () => {
    const { f } = fakeFetch(() => json({ ok: false, error: 'unauthorized' }, 401));
    expect(await new HttpMarketplaceClient({ siteUrl: '', fetchImpl: f }).me()).toBeNull();
  });

  it('parses error bodies and keeps the token out of messages', async () => {
    const { f } = fakeFetch(() =>
      json({ ok: false, error: 'forbidden', message: 'No access' }, 403),
    );
    const c = new HttpMarketplaceClient({ siteUrl: 'https://o.io', token: TOKEN, fetchImpl: f });
    const err = await c.series('abc', { symbol: 'BTCUSDT', interval: '1h' }).catch((e) => e);
    expect(err).toBeInstanceOf(MarketError);
    expect(err.status).toBe(403);
    expect(err.code).toBe('forbidden');
    expect(err.message).toBe('No access');
    expect(String(err.message) + String(err.stack)).not.toContain(TOKEN);
  });

  it('wraps network failures without leaking the token', async () => {
    const f = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const c = new HttpMarketplaceClient({ siteUrl: 'https://o.io', token: TOKEN, fetchImpl: f });
    const err = await c.feed().catch((e) => e);
    expect(err).toBeInstanceOf(MarketError);
    expect(err.message).not.toContain(TOKEN);
  });

  it('builds listing URLs', async () => {
    const { f, calls } = fakeFetch(() => json({ items: [] }));
    const c = new HttpMarketplaceClient({ siteUrl: 'https://o.io', fetchImpl: f });
    await c.listingSignals('id/1', { symbol: 'ETHUSDT', limit: 50 });
    expect(calls[0]!.url).toBe(
      'https://o.io/api/v1/listings/id%2F1/signals?symbol=ETHUSDT&limit=50',
    );
    expect(c.loginUrl('/app/')).toBe('https://o.io/login?redirect=%2Fapp%2F');
    expect(c.browseUrl()).toBe('https://o.io/strategies');
    expect(c.tokensUrl()).toBe('https://o.io/dashboard/tokens');
  });

  it('streams signals from SSE and stops cleanly', async () => {
    const enc = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
    });
    const { f, calls } = fakeFetch(
      () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    );
    const c = new HttpMarketplaceClient({ siteUrl: 'https://o.io', token: TOKEN, fetchImpl: f });
    const got: SignalEvent[] = [];
    const statuses: string[] = [];
    const stop = c.streamSignals(
      (e) => got.push(e),
      (s) => statuses.push(s),
    );
    await vi.waitFor(() => expect(statuses).toContain('open'));
    ctrl.enqueue(enc.encode(`: ping\n\nevent: signal\ndata: ${JSON.stringify(sig)}\n\n`));
    ctrl.enqueue(enc.encode('event: other\ndata: {}\n\nevent: signal\ndata: not-json\n\n'));
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(got[0]!.id).toBe(1);
    expect(calls[0]!.url).toBe('https://o.io/api/v1/signals/stream');
    expect((calls[0]!.init.headers as Record<string, string>).Accept).toBe('text/event-stream');
    stop();
    expect(statuses.at(-1)).toBe('closed');
    expect(calls[0]!.init.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('stream gives up on 401', async () => {
    const { f, calls } = fakeFetch(() => json({ ok: false, error: 'unauthorized' }, 401));
    const statuses: string[] = [];
    const c = new HttpMarketplaceClient({ siteUrl: '', fetchImpl: f });
    c.streamSignals(
      () => {},
      (s) => statuses.push(s),
    );
    await vi.waitFor(() => expect(statuses).toContain('closed'));
    expect(calls).toHaveLength(1);
  });
});
