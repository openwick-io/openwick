import { describe, expect, it, vi } from 'vitest';
import { HttpMarketplaceClient } from './http';

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const USER = { id: 'u', username: 'x' };

describe('HttpMarketplaceClient token getter + refresh retry', () => {
  it('reads the token on every request and retries exactly once after a 401 refresh', async () => {
    let token = 'owk_old00000';
    const seen: (string | undefined)[] = [];
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).Authorization;
      seen.push(auth);
      return auth === 'Bearer owk_new00000' ? json(USER) : json({ error: 'expired' }, 401);
    }) as unknown as typeof fetch;
    const onUnauthorized = vi.fn(async () => {
      token = 'owk_new00000';
      return true;
    });
    const c = new HttpMarketplaceClient({
      siteUrl: 'https://o.io',
      token: () => token,
      onUnauthorized,
      fetchImpl: f,
    });
    expect(c.mode).toBe('token');
    expect(await c.me()).toEqual(USER);
    expect(seen).toEqual(['Bearer owk_old00000', 'Bearer owk_new00000']);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('does not loop when the retry is also 401, and skips retry when refresh fails', async () => {
    const f = vi.fn(async () => json({ error: 'x' }, 401)) as unknown as typeof fetch;
    const ok = vi.fn(async () => true);
    const c = new HttpMarketplaceClient({
      siteUrl: 'https://o.io',
      token: () => 'owk_tok00000',
      onUnauthorized: ok,
      fetchImpl: f,
    });
    expect(await c.me()).toBeNull(); // 401 => signed out
    expect(f).toHaveBeenCalledTimes(2);
    expect(ok).toHaveBeenCalledTimes(1);

    const f2 = vi.fn(async () => json({}, 401)) as unknown as typeof fetch;
    const c2 = new HttpMarketplaceClient({
      siteUrl: 'https://o.io',
      token: () => 'owk_tok00000',
      onUnauthorized: async () => false,
      fetchImpl: f2,
    });
    await c2.me();
    expect(f2).toHaveBeenCalledTimes(1);
  });

  it('cookie mode never refreshes', async () => {
    const f = vi.fn(async () => json({}, 401)) as unknown as typeof fetch;
    const un = vi.fn(async () => true);
    const c = new HttpMarketplaceClient({ siteUrl: '', onUnauthorized: un, fetchImpl: f });
    expect(c.mode).toBe('web');
    await c.me();
    expect(un).not.toHaveBeenCalled();
  });
});
