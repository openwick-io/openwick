import { describe, expect, it, vi } from 'vitest';
import { HttpMarketplaceClient } from './http';
import { MarketError } from './errors';
import { ScriptStore, type KeyValue } from '../scripts/store';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function client(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return handler(String(input), init ?? {});
  }) as unknown as typeof fetch;
  return {
    c: new HttpMarketplaceClient({ siteUrl: 'https://p.test', token: 'owk_t', fetchImpl: f }),
    calls,
  };
}

describe('publishScript', () => {
  it('creates a draft, then publishes it', async () => {
    const { c, calls } = client((url) =>
      url.endsWith('/publish')
        ? json({ id: 'scr_1', slug: 'x-1a2b' })
        : json({ id: 'scr_1', slug: 'x-1a2b' }, 201),
    );
    const r = await c.publishScript({ kind: 'indicator', title: 'My RSI', source: 'plot(1)' });
    expect(r).toEqual({ id: 'scr_1', slug: 'x-1a2b' });
    expect(calls.map((x) => `${x.init.method} ${x.url}`)).toEqual([
      'POST https://p.test/api/v1/scripts',
      'POST https://p.test/api/v1/scripts/scr_1/publish',
    ]);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      title: 'My RSI',
      source: 'plot(1)',
      kind: 'indicator',
    });
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer owk_t');
  });

  it('updates an already published script instead of creating a new one', async () => {
    const { c, calls } = client(() => json({ id: 'scr_9', slug: 's' }));
    await c.publishScript({ remoteId: 'scr_9', kind: 'strategy', title: 'T', source: 's' });
    expect(calls[0]!.init.method).toBe('PATCH');
    expect(calls[0]!.url).toBe('https://p.test/api/v1/scripts/scr_9');
    expect(JSON.parse(String(calls[0]!.init.body))).not.toHaveProperty('kind');
  });

  it('sends all files of a project instead of a single source', async () => {
    const { c, calls } = client(() => json({ id: 'scr_2', slug: 'm-1' }));
    const files = { 'main.star': 'plot(1)', 'lib/a.star': 'x = 1' };
    await c.publishScript({
      kind: 'indicator',
      title: 'M',
      source: files['main.star'],
      files,
      summary: 'Two files',
    });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      title: 'M',
      files,
      summary: 'Two files',
      kind: 'indicator',
    });
  });

  it('surfaces the server message and unpublishes', async () => {
    const bad = client(() => json({ error: 'insufficient_scope', message: 'Sign in again' }, 403));
    await expect(
      bad.c.publishScript({ kind: 'indicator', title: 'a', source: 'b' }),
    ).rejects.toThrow(MarketError);
    await expect(
      bad.c.publishScript({ kind: 'indicator', title: 'a', source: 'b' }),
    ).rejects.toThrow('Sign in again');
    const ok = client(() => json({ id: 'scr_1' }));
    await ok.c.unpublishScript('scr_1');
    expect(ok.calls[0]!.url).toBe('https://p.test/api/v1/scripts/scr_1/unpublish');
  });
});

describe('MyScript remote link', () => {
  const mem = (): KeyValue => {
    let data: unknown;
    return { load: () => data, save: (v: unknown) => void (data = v) } as KeyValue;
  };
  it('survives edits and reloads, and is cleaned when malformed', () => {
    const kv = mem();
    const s = new ScriptStore(kv);
    const a = s.saveMine({ name: 'A', source: 'plot(1)' });
    s.setRemote(a.id, { id: 'scr_1', slug: 'a-1', published: true });
    s.saveMine({ id: a.id, source: 'plot(2)' });
    expect(s.get().mine[0]!.remote).toEqual({ id: 'scr_1', slug: 'a-1', published: true });
    expect(new ScriptStore(kv).get().mine[0]!.remote?.slug).toBe('a-1');
    const junk = mem();
    junk.save({ installed: {}, mine: [{ id: 'x', source: 's', remote: { id: 5 } }] });
    expect(new ScriptStore(junk).get().mine[0]!.remote).toBeUndefined();
  });
});
