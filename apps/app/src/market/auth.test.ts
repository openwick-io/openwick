import { describe, expect, it, vi } from 'vitest';
import {
  DeviceAuth,
  LoopbackAuth,
  ManualTokenAuth,
  MemoryStore,
  MockAuth,
  PlatformAuth,
  RedirectAuth,
  type AuthOptions,
  type BrowserEnv,
  type DeepLinks,
  type Invoke,
} from './auth';
import { challengeFor } from './pkce';
import type { User } from './types';

const BASE = 'https://platform.test';
const USER: User = {
  id: 'u1',
  email: 'a@b.c',
  username: 'test-user',
  display_name: 'Test User',
  avatar_url: null,
  role: 'user',
  is_creator: false,
  email_verified: true,
  created_at: '2026-01-01T00:00:00Z',
};

type Handler = (
  path: string,
  body: URLSearchParams,
  init: RequestInit,
) => Response | Promise<Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
const tok = (n: number, extra: Record<string, unknown> = {}) => ({
  access_token: `owk_access${n}xxxxxxxx`,
  token_type: 'Bearer',
  expires_in: 3600,
  refresh_token: `owkr_refresh${n}`,
  user: USER,
  ...extra,
});

function setup(handler: Handler, extra: Partial<AuthOptions> = {}) {
  const calls: { path: string; body: URLSearchParams }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(BASE, '');
    const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    calls.push({ path, body });
    return handler(path, body, init ?? {});
  }) as unknown as typeof fetch;
  const store = new MemoryStore();
  const clock = { t: 1_000_000 };
  const opts: AuthOptions = {
    platformUrl: BASE,
    fetchImpl,
    store,
    now: () => clock.t,
    setTimer: () => 0,
    clearTimer: () => undefined,
    ...extra,
  };
  return { opts, calls, store, clock };
}

describe('one more permission (account sync)', () => {
  function app() {
    let n = 0;
    let answer: 'yes' | 'no' | 'never' = 'yes';
    const scopes: (string | null)[] = [];
    const users: (string | null)[] = [];
    const invoke = (async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'auth_loopback_start') return { port: 4000 };
      if (cmd === 'open_external') {
        const q = new URL(String(args?.url)).searchParams;
        scopes.push(q.get('scope'));
        users.push(q.get('user'));
      }
      if (cmd !== 'auth_loopback_wait') return undefined;
      if (answer === 'never') return new Promise(() => undefined);
      return { code: 'C', state: answer === 'yes' ? args?.state : 'wrong' };
    }) as Invoke;
    const s = setup((path) => (path === '/oauth/token' ? json(tok(++n)) : json({})), { invoke });
    const revoked = () =>
      s.calls.filter((c) => c.path === '/oauth/revoke').map((c) => c.body.get('token'));
    return {
      ...s,
      auth: new PlatformAuth(s.opts),
      scopes,
      users,
      revoked,
      will: (a: typeof answer) => (answer = a),
    };
  }

  it('asks for it only then, and replaces the old session', async () => {
    const a = app();
    await a.auth.signIn({ kind: 'provider' });
    expect(a.revoked()).toEqual([]);
    expect(await a.auth.allow('sync')).toBe(true);
    expect(a.auth.currentToken()).toContain('access2');
    await vi.waitFor(() => expect(a.revoked()).toEqual(['owkr_refresh1']));
    expect(await a.store.get('openwick.auth.refresh')).toContain('owkr_refresh2');
    await a.auth.signIn({ kind: 'provider' });
    expect(a.scopes.map((x) => x?.split(' ').includes('sync'))).toEqual([false, true, false]);
  });

  it('cancelled or refused: still signed in with the old session', async () => {
    const a = app();
    await a.auth.signIn({ kind: 'provider' });
    a.will('never');
    const waiting = a.auth.allow('sync');
    await vi.waitFor(() => expect(a.auth.current().waiting).toBe('browser'));
    expect(a.auth.current().status).toBe('signed-in');
    a.auth.cancel();
    expect(await waiting).toBe(false);
    a.will('no');
    await expect(a.auth.allow('sync')).rejects.toThrow('did not match');
    expect(a.users).toEqual([null, USER.id, USER.id]); // only then it says who is asking
    expect(a.auth.current()).toMatchObject({ status: 'signed-in', waiting: null, user: USER });
    expect(a.auth.currentToken()).toContain('access1');
    expect(a.revoked()).toEqual([]);
  });
});

describe('deep-link sign-in (phones)', () => {
  function links(start: string[] = []) {
    let cb: ((urls: string[]) => void) | null = null;
    const l: DeepLinks = {
      current: async () => start,
      listen: async (f) => {
        cb = f;
        return () => (cb = null);
      },
    };
    return { l, open: (u: string) => cb?.([u]), listening: () => cb !== null };
  }
  const tokenHandler = (redirect: string) => (path: string, body: URLSearchParams) => {
    if (path !== '/oauth/token') return json({}, 404);
    expect(body.get('redirect_uri')).toBe(redirect);
    expect(body.get('code')).toBe('CODE9');
    return json(tok(9));
  };

  it('returns through openwick://auth/callback instead of a loopback port', async () => {
    const d = links();
    let authUrl = '';
    const invoke: Invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd !== 'open_external') throw new Error(`unexpected ${cmd}`);
      authUrl = String(args?.url);
      const state = new URL(authUrl).searchParams.get('state');
      setTimeout(() => d.open(`openwick://auth/callback?code=CODE9&state=${state}`), 0);
      return undefined as never;
    });
    const s = setup(tokenHandler('openwick://auth/callback'), { invoke, deepLinks: d.l });
    const auth = new PlatformAuth(s.opts);
    await auth.signIn({ kind: 'provider', provider: 'github' });
    expect(new URL(authUrl).searchParams.get('redirect_uri')).toBe('openwick://auth/callback');
    expect(invoke).not.toHaveBeenCalledWith('auth_loopback_start', expect.anything());
    expect(auth.current()).toMatchObject({ status: 'signed-in' });
    expect(s.store.map.has('openwick.auth.app-pending')).toBe(false);
    expect(d.listening()).toBe(false);
  });

  it('finishes the sign-in after the system restarted the app (the link started it)', async () => {
    // first run: the request is stored, then the app is "killed" before the browser comes back
    let state = '';
    const first = setup(() => json({}, 404), {
      invoke: (async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'open_external')
          state = new URL(String(args?.url)).searchParams.get('state') ?? '';
        return undefined;
      }) as Invoke,
      deepLinks: links().l,
    });
    const a = new PlatformAuth(first.opts);
    void a.signIn({ kind: 'provider' });
    await vi.waitFor(() => expect(state).not.toBe(''));
    // second run: same store, started by the deep link
    const d = links([`openwick://auth/callback?code=CODE9&state=${state}`]);
    const second = setup(tokenHandler('openwick://auth/callback'), {
      invoke: (async () => undefined) as Invoke,
      deepLinks: d.l,
      store: first.store,
    });
    const b = new PlatformAuth(second.opts);
    await b.restore();
    expect(b.current()).toMatchObject({ status: 'signed-in' });
    expect(first.store.map.has('openwick.auth.app-pending')).toBe(false);
  });

  it('finishes when the restarted app gets the link after start-up (not as its launch link)', async () => {
    let state = '';
    const first = setup(() => json({}, 404), {
      invoke: (async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'open_external')
          state = new URL(String(args?.url)).searchParams.get('state') ?? '';
        return undefined;
      }) as Invoke,
      deepLinks: links().l,
    });
    void new PlatformAuth(first.opts).signIn({ kind: 'provider' });
    await vi.waitFor(() => expect(state).not.toBe(''));
    const d = links();
    const second = setup(tokenHandler('openwick://auth/callback'), {
      invoke: (async () => undefined) as Invoke,
      deepLinks: d.l,
      store: first.store,
    });
    const b = new PlatformAuth(second.opts);
    await b.restore();
    expect(b.current().status).toBe('signed-out');
    await vi.waitFor(() => expect(d.listening()).toBe(true));
    d.open(`openwick://auth/callback?code=CODE9&state=${state}`);
    await vi.waitFor(() => expect(b.current()).toMatchObject({ status: 'signed-in' }));
  });

  it('rejects a link whose state does not match', async () => {
    const d = links();
    const invoke: Invoke = (async () => {
      setTimeout(() => d.open('openwick://auth/callback?code=CODE9&state=evil'), 0);
      return undefined;
    }) as Invoke;
    const s = setup(() => json({}, 404), { invoke, deepLinks: d.l });
    const auth = new PlatformAuth(s.opts);
    await auth.signIn({ kind: 'provider' });
    expect(auth.current()).toMatchObject({ status: 'error' });
    expect(auth.current().error).toMatch(/did not match/);
  });
});

describe('LoopbackAuth (desktop)', () => {
  it('runs PKCE through the Tauri commands and keeps the refresh token in the keychain only', async () => {
    let authUrl = '';
    let stateSeen = '';
    const invoke: Invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'auth_loopback_start') return { port: 4242 } as never;
      if (cmd === 'open_external') {
        authUrl = String(args?.url);
        return undefined as never;
      }
      if (cmd === 'auth_loopback_wait') {
        stateSeen = String(args?.state);
        return { code: 'CODE1', state: stateSeen } as never;
      }
      throw new Error(`unexpected ${cmd}`);
    });
    const s = setup(
      (path, body) => {
        if (path === '/oauth/token') {
          expect(body.get('grant_type')).toBe('authorization_code');
          expect(body.get('code')).toBe('CODE1');
          expect(body.get('redirect_uri')).toBe('http://127.0.0.1:4242/callback');
          // challenge sent to /authorize must be S256(verifier sent here)
          return challengeFor(body.get('code_verifier') ?? '').then((c) => {
            expect(new URL(authUrl).searchParams.get('code_challenge')).toBe(c);
            return json(tok(1));
          });
        }
        return json({}, 404);
      },
      { invoke, persistRefresh: true },
    );
    const auth = new LoopbackAuth(s.opts);
    await auth.signIn({ kind: 'provider', provider: 'google' });

    const u = new URL(authUrl);
    expect(u.origin + u.pathname).toBe(`${BASE}/oauth/authorize`);
    expect(u.searchParams.get('client_id')).toBe('openwick-app');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:4242/callback');
    expect(u.searchParams.get('state')).toBe(stateSeen);
    expect(invoke).toHaveBeenCalledWith('auth_loopback_start', { timeoutSecs: 180 });

    expect(auth.current()).toMatchObject({ status: 'signed-in', user: { username: 'test-user' } });
    expect(await auth.accessToken()).toBe('owk_access1xxxxxxxx');
    const stored = s.store.map.get('openwick.auth.refresh') ?? '';
    expect(stored).toContain('owkr_refresh1');
    expect(stored).not.toContain('owk_access1');
  });

  it('rejects a mismatched state from the loopback', async () => {
    const invoke: Invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'auth_loopback_start') return { port: 1 } as never;
      if (cmd === 'auth_loopback_wait') return { code: 'X', state: 'evil' } as never;
      return undefined as never;
    });
    const s = setup(() => json(tok(1)), { invoke });
    const auth = new LoopbackAuth(s.opts);
    await auth.signIn({ kind: 'provider', provider: 'github' });
    expect(auth.current().status).toBe('error');
    expect(s.calls.length).toBe(0); // never reached the token endpoint
  });

  it('surfaces loopback timeouts as an error', async () => {
    const invoke: Invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'auth_loopback_start') return { port: 1 } as never;
      if (cmd === 'auth_loopback_wait') throw new Error('timed out waiting for the browser');
      return undefined as never;
    });
    const auth = new LoopbackAuth(setup(() => json({}), { invoke }).opts);
    await auth.signIn({ kind: 'provider', provider: 'google' });
    expect(auth.current()).toMatchObject({
      status: 'error',
      error: 'timed out waiting for the browser',
    });
  });

  it('started without a connection: says so, stays quiet, and signs in later', async () => {
    let online = false;
    const f = (async (url: string) => {
      if (!online) throw new TypeError('offline');
      return String(url).endsWith('/oauth/token')
        ? new Response(JSON.stringify({ access_token: 'a2', refresh_token: 'r2', expires_in: 900 }))
        : new Response(JSON.stringify({ id: 'u1', display_name: 'One' }));
    }) as typeof fetch;
    const saved = new Map([
      [
        'openwick.auth.refresh',
        JSON.stringify({ v: 1, siteUrl: 'https://p.test', refresh_token: 'r1' }),
      ],
    ]);
    const s = new LoopbackAuth({
      platformUrl: 'https://p.test',
      fetchImpl: f,
      invoke: (async () => undefined) as never,
      store: {
        get: async (k: string) => saved.get(k) ?? null,
        set: async (k: string, v: string) => void saved.set(k, v),
        delete: async (k: string) => void saved.delete(k),
      },
      env: null as never,
    });
    await s.restore();
    expect(s.current()).toMatchObject({ status: 'error', offline: true, user: null });
    const seen: string[] = [];
    s.onChange((x) => seen.push(x.status));
    await s.retry();
    expect(seen).toEqual([]);
    expect(saved.size).toBe(1);
    online = true;
    await s.retry();
    expect(s.current()).toMatchObject({
      status: 'signed-in',
      offline: false,
      via: 'oauth',
      user: { id: 'u1' },
    });
    expect(saved.get('openwick.auth.refresh')).toContain('r2');
    s.dispose();
  });

  it('restores from the keychain with a rotating refresh', async () => {
    const s = setup(
      (path, body) => {
        expect(path).toBe('/oauth/token');
        expect(body.get('refresh_token')).toBe('owkr_stored');
        return json(tok(2));
      },
      { persistRefresh: true },
    );
    await s.store.set(
      'openwick.auth.refresh',
      JSON.stringify({ v: 1, siteUrl: BASE, refresh_token: 'owkr_stored' }),
    );
    const auth = new LoopbackAuth(s.opts);
    await auth.restore();
    expect(auth.current().status).toBe('signed-in');
    expect(JSON.parse(s.store.map.get('openwick.auth.refresh') ?? '{}').refresh_token).toBe(
      'owkr_refresh2',
    );
  });
});

describe('refresh', () => {
  async function signedIn(handler: Handler) {
    const s = setup(handler, { persistRefresh: true, sleep: async () => undefined });
    const auth = new PlatformAuth(s.opts);
    await auth.signIn({ kind: 'device' }).catch(() => undefined);
    return { s, auth };
  }
  function deviceHandler(onRefresh: Handler): Handler {
    return (path, body, init) => {
      if (path === '/oauth/device')
        return json({
          device_code: 'DC',
          user_code: 'ABCD-EFGH',
          verification_uri: `${BASE}/device`,
          interval: 1,
          expires_in: 600,
        });
      if (body.get('grant_type')?.includes('device_code')) return json(tok(1));
      if (body.get('grant_type') === 'refresh_token') return onRefresh(path, body, init);
      return json({ ok: true });
    };
  }

  it('refreshes when under 60 s are left, rotates, and is single-flight', async () => {
    let n = 1;
    const { s, auth } = await signedIn(deviceHandler(() => json(tok(++n))));
    // fresh token: no refresh
    expect(await auth.accessToken()).toBe('owk_access1xxxxxxxx');
    expect(s.calls.filter((c) => c.body.get('grant_type') === 'refresh_token')).toHaveLength(0);
    s.clock.t += 3600_000 - 30_000; // 30 s left
    const [a, b] = await Promise.all([auth.accessToken(), auth.accessToken()]);
    expect(a).toBe('owk_access2xxxxxxxx');
    expect(b).toBe(a);
    const refreshes = s.calls.filter((c) => c.body.get('grant_type') === 'refresh_token');
    expect(refreshes).toHaveLength(1);
    expect(refreshes[0]!.body.get('refresh_token')).toBe('owkr_refresh1');
    expect(auth.current().status).toBe('signed-in');
    expect(s.store.map.get('openwick.auth.refresh')).toContain('owkr_refresh2');
  });

  it('two windows with one stored session never use a token twice', async () => {
    let queue: Promise<unknown> = Promise.resolve();
    const locks = {
      request: (_: string, work: () => Promise<unknown>) => (queue = queue.then(work)),
    };
    vi.stubGlobal('navigator', { ...navigator, userAgent: navigator.userAgent, locks });
    try {
      const store = new MemoryStore();
      await store.set(
        'openwick.auth.refresh',
        JSON.stringify({ v: 1, siteUrl: BASE, refresh_token: 'owkr_refresh1' }),
      );
      const used: string[] = [];
      let n = 1;
      const s = setup(
        (_, body) => {
          used.push(body.get('refresh_token')!);
          return json(tok(++n));
        },
        { store },
      );
      const [one, two] = [new PlatformAuth(s.opts), new PlatformAuth(s.opts)];
      await one.restore();
      await two.restore();
      await Promise.all([one.refresh(), two.refresh()]);
      await one.refresh();
      expect(new Set(used).size).toBe(used.length);
      expect(used).toHaveLength(5);
      expect([one, two].map((x) => x.current().status)).toEqual(['signed-in', 'signed-in']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('goes signed-out and wipes storage when the refresh token is rejected (reuse/revoked)', async () => {
    const { s, auth } = await signedIn(deviceHandler(() => json({ error: 'invalid_grant' }, 400)));
    expect(await auth.refresh()).toBe(false);
    expect(auth.current()).toMatchObject({ status: 'signed-out', user: null });
    expect(auth.current().error).toMatch(/expired/i);
    expect(auth.currentToken()).toBeNull();
    expect(s.store.map.size).toBe(0);
  });

  it('keeps the session on a network error', async () => {
    const { auth } = await signedIn(
      deviceHandler(() => {
        throw new TypeError('offline');
      }),
    );
    expect(await auth.refresh()).toBe(false);
    expect(auth.current()).toMatchObject({ status: 'signed-in' });
    expect(auth.currentToken()).toBe('owk_access1xxxxxxxx');
  });

  it('sign out revokes the refresh token and clears everything', async () => {
    const { s, auth } = await signedIn(deviceHandler(() => json(tok(2))));
    await auth.signOut();
    expect(auth.current().status).toBe('signed-out');
    expect(auth.currentToken()).toBeNull();
    expect(s.store.map.size).toBe(0);
    const rev = s.calls.find((c) => c.path === '/oauth/revoke');
    expect(rev?.body.get('token')).toBe('owkr_refresh1');
  });
});

describe('DeviceAuth', () => {
  it('polls with pending then slow_down (+5 s) then succeeds, exposing the user code', async () => {
    const seq = ['authorization_pending', 'slow_down', 'ok'];
    const sleeps: number[] = [];
    const s = setup(
      (path) => {
        if (path === '/oauth/device')
          return json({
            device_code: 'DC',
            user_code: 'ABCD-EFGH',
            verification_uri: `${BASE}/device`,
            interval: 2,
            expires_in: 600,
          });
        const next = seq.shift();
        return next === 'ok' ? json(tok(1)) : json({ error: next }, 400);
      },
      {
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );
    const auth = new DeviceAuth(s.opts);
    const seen: (string | undefined)[] = [];
    auth.onChange((st) => seen.push(st.device?.userCode));
    await auth.signIn({ kind: 'device' });
    expect(seen).toContain('ABCD-EFGH');
    expect(sleeps).toEqual([2000, 2000, 7000]);
    expect(auth.current()).toMatchObject({ status: 'signed-in', via: 'device', device: null });
  });

  it('reports expiry and denial, and cancel() aborts quietly', async () => {
    for (const [code, re] of [
      ['expired_token', /expired/],
      ['access_denied', /denied/],
    ] as const) {
      const s = setup(
        (path) =>
          path === '/oauth/device'
            ? json({ device_code: 'DC', user_code: 'X', verification_uri: BASE, interval: 1 })
            : json({ error: code }, 400),
        { sleep: async () => undefined },
      );
      const auth = new DeviceAuth(s.opts);
      await auth.signIn({ kind: 'device' });
      expect(auth.current().error).toMatch(re);
    }
    const s = setup((path) =>
      path === '/oauth/device'
        ? json({ device_code: 'DC', user_code: 'X', verification_uri: BASE, interval: 1 })
        : json({ error: 'authorization_pending' }, 400),
    );
    const auth = new DeviceAuth(s.opts);
    const p = auth.signIn({ kind: 'device' });
    await vi.waitFor(() => expect(auth.current().device).not.toBeNull());
    auth.cancel();
    await p;
    expect(auth.current()).toMatchObject({ status: 'signed-out', error: null });
  });
});

describe('ManualTokenAuth', () => {
  it('validates the format, checks the token and stores it', async () => {
    const s = setup((path, _b, init) => {
      expect(path).toBe('/api/v1/auth/me');
      expect((init.headers as Record<string, string>).Authorization).toBe(
        'Bearer owk_goodtoken123',
      );
      return json(USER);
    });
    const auth = new ManualTokenAuth(s.opts);
    await auth.signIn({ kind: 'token', token: 'nope' });
    expect(auth.current().status).toBe('error');
    await auth.signIn({ kind: 'token', token: ' owk_goodtoken123 ' });
    expect(auth.current()).toMatchObject({ status: 'signed-in', via: 'token' });
    expect(auth.currentToken()).toBe('owk_goodtoken123');
    expect(s.store.map.get('openwick.market.connection')).toContain('owk_goodtoken123');
    // a 401 later cannot be refreshed: signed out
    expect(await auth.refresh()).toBe(false);
    expect(auth.current().status).toBe('signed-out');
  });

  it('rejects a token the platform does not accept', async () => {
    const auth = new ManualTokenAuth(setup(() => json({ error: 'unauthorized' }, 401)).opts);
    await auth.signIn({ kind: 'token', token: 'owk_badtoken12345' });
    expect(auth.current().error).toMatch(/rejected/);
  });
});

describe('RedirectAuth (web)', () => {
  function env(search = '') {
    const session = new Map<string, string>();
    const e: BrowserEnv & { assigned: string[]; replaced: string[] } = {
      assigned: [],
      replaced: [],
      location: {
        origin: 'http://app.test',
        pathname: '/',
        search,
        assign(u: string) {
          e.assigned.push(u);
        },
      },
      history: {
        replaceState(_d, _u, url) {
          e.replaced.push(String(url));
        },
      },
      session: {
        getItem: (k) => session.get(k) ?? null,
        setItem: (k, v) => void session.set(k, v),
        removeItem: (k) => void session.delete(k),
      },
    };
    return e;
  }

  it('redirects with PKCE, then completes the callback; web persists nothing by default', async () => {
    const e1 = env();
    const s = setup((path) => (path === '/oauth/token' ? json(tok(1)) : json({}, 404)), {
      env: e1,
    });
    const a1 = new RedirectAuth(s.opts);
    await a1.signIn({ kind: 'provider', provider: 'github' });
    const u = new URL(e1.assigned[0]!);
    expect(u.searchParams.get('redirect_uri')).toBe('http://app.test/');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    const state = u.searchParams.get('state')!;

    // same tab comes back
    const e2 = env(`?code=C&state=${state}&keep=1`);
    e2.session.setItem('openwick.auth.pending', e1.session.getItem('openwick.auth.pending')!);
    const a2 = new RedirectAuth({ ...s.opts, env: e2 });
    await a2.restore();
    expect(a2.current().status).toBe('signed-in');
    expect(e2.replaced).toEqual(['/?keep=1']); // code and state scrubbed from the address bar
    expect(e2.session.getItem('openwick.auth.pending')).toBeNull();
    expect(s.store.map.size).toBe(0); // no refresh token persisted without opt-in
  });

  it('cancelled while signed in (one more permission): stays signed in', async () => {
    const e1 = env();
    const s = setup((path) => (path === '/oauth/token' ? json(tok(2)) : json({}, 404)), {
      env: e1,
    });
    await new RedirectAuth(s.opts).signIn({ kind: 'provider' });
    const state = new URL(e1.assigned[0]!).searchParams.get('state')!;
    const back = async () => {
      const e2 = env(`?error=access_denied&state=${state}`);
      e2.session.setItem('openwick.auth.pending', e1.session.getItem('openwick.auth.pending')!);
      const a = new RedirectAuth({ ...s.opts, env: e2 });
      await a.restore();
      return a.current();
    };
    expect(await back()).toMatchObject({ status: 'error', error: 'access_denied' });
    await s.store.set(
      'openwick.auth.refresh',
      JSON.stringify({ v: 1, siteUrl: BASE, refresh_token: 'owkr_stored' }),
    );
    expect(await back()).toMatchObject({ status: 'signed-in', error: null });
  });

  it('persists the refresh token only with remember', async () => {
    const e1 = env();
    const s = setup(() => json(tok(1)), { env: e1 });
    await new RedirectAuth(s.opts).signIn(
      { kind: 'provider', provider: 'google' },
      { remember: true },
    );
    const state = new URL(e1.assigned[0]!).searchParams.get('state')!;
    const e2 = env(`?code=C&state=${state}`);
    e2.session.setItem('openwick.auth.pending', e1.session.getItem('openwick.auth.pending')!);
    await new RedirectAuth({ ...s.opts, env: e2 }).restore();
    expect(s.store.map.get('openwick.auth.refresh')).toContain('owkr_refresh1');
  });

  it('rejects a tampered state and never calls the token endpoint', async () => {
    const e1 = env();
    const s = setup(() => json(tok(1)), { env: e1 });
    await new RedirectAuth(s.opts).signIn({ kind: 'provider', provider: 'google' });
    const e2 = env('?code=C&state=tampered');
    e2.session.setItem('openwick.auth.pending', e1.session.getItem('openwick.auth.pending')!);
    const a = new RedirectAuth({ ...s.opts, env: e2 });
    await a.restore();
    expect(a.current()).toMatchObject({ status: 'error' });
    expect(a.current().error).toMatch(/rejected/);
    expect(s.calls).toHaveLength(0);
    expect(e2.session.getItem('openwick.auth.pending')).toBeNull();
  });

  it('ignores a callback-looking URL when nothing is pending', async () => {
    const s = setup(() => json(tok(1)), { env: env('?code=C&state=x') });
    const a = new RedirectAuth(s.opts);
    await a.restore();
    expect(a.current().status).toBe('signed-out');
    expect(s.calls).toHaveLength(0);
  });
});

describe('MockAuth', () => {
  it('signs in, refreshes and fails on demand', async () => {
    const m = new MockAuth();
    const seen: string[] = [];
    m.onChange((s) => seen.push(s.status));
    await m.signIn({ kind: 'provider', provider: 'google' });
    expect(m.currentToken()).toMatch(/^owk_/);
    expect(await m.refresh()).toBe(true);
    m.failRefresh = true;
    expect(await m.refresh()).toBe(false);
    expect(seen).toEqual(['signed-in', 'signed-out']);
  });
});

describe('keychainKey', () => {
  it('maps every storage key into the form the desktop keychain accepts', async () => {
    const { keychainKey } = await import('./auth');
    const ok = /^auth\.[a-z0-9._-]{1,64}$/;
    for (const k of [
      'openwick.auth.refresh',
      'openwick.market.connection',
      'openwick.auth.pending',
      'Weird Key!',
    ])
      expect(keychainKey(k)).toMatch(ok);
    expect(keychainKey('openwick.auth.refresh')).toBe('auth.refresh');
    expect(keychainKey('openwick.market.connection')).toBe('auth.market.connection');
  });
  it('KeychainStore sends the mapped key', async () => {
    const { KeychainStore } = await import('./auth');
    const calls: unknown[] = [];
    const store = new KeychainStore((async (cmd: string, args: unknown) => {
      calls.push([cmd, args]);
      return null;
    }) as never);
    await store.set('openwick.auth.refresh', 'v');
    await store.get('openwick.auth.refresh');
    await store.delete('openwick.auth.refresh');
    expect(calls).toEqual([
      ['keychain_set', { key: 'auth.refresh', value: 'v' }],
      ['keychain_get', { key: 'auth.refresh' }],
      ['keychain_delete', { key: 'auth.refresh' }],
    ]);
  });
});
