import { beforeEach, expect, it, vi } from 'vitest';
import type { AuthSession } from '../market/auth';
import { pack, unpack } from './codec';
import type { Host } from './engine';

const db = vi.hoisted(() => new Map<string, unknown>());
vi.mock('./store', () => ({
  idbStore: {
    load: async () => new Map(structuredClone([...db])),
    save: async (changes: Map<string, unknown>) => {
      for (const [k, v] of structuredClone([...changes]))
        if (v === undefined) db.delete(k);
        else db.set(k, v);
    },
  },
}));
const disk = new Map<string, string>();
const localStorage = {
  getItem: (k: string) => disk.get(k) ?? null,
  setItem: (k: string, v: string) => void disk.set(k, v),
  removeItem: (k: string) => void disk.delete(k),
  key: (i: number) => [...disk.keys()][i] ?? null,
  get length() {
    return disk.size;
  },
};
const events = { addEventListener: () => undefined, removeEventListener: () => undefined };
vi.stubGlobal('localStorage', localStorage);
vi.stubGlobal('window', { localStorage, ...events });
vi.stubGlobal('document', { hidden: false, ...events });
const { SyncController } = await import('./sync');
const { NO_NOTES, notes } = await import('./notes');

const BASE = 'https://t.test';
const token = (sub: string) => `x.${btoa(JSON.stringify({ sub, sid: `s-${sub}` }))}.x`;
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const secret = {
  id: '1',
  type: 'trend',
  color: '#fff',
  points: [
    { time: 1, price: 1 },
    { time: 2, price: 2 },
  ],
};
const host = {
  busy: () => false,
  markets: () => ['binance:BTCUSDT'],
  readDrawings: () => [secret],
  writeDrawings: () => true,
  readItems: () => [],
  writeItems: () => 'done',
  readWatchlist: () => [],
  writeWatchlist: () => true,
  readFolders: () => [],
  writeFolders: () => true,
  readTheme: () => ({ id: 'dark' }),
  writeTheme: () => true,
  readPaper: () => null,
  swapPaper: async () => 'done',
  checkPaper: async () => true,
  setup: () => ({ tree: 0, cells: [], sync: {} }),
  resetSetup: () => true,
  watched: () => [],
} as unknown as Host;

/** Somebody who can sign out, and somebody else who signs in. */
function person() {
  let user: string | null = 'A';
  const listeners = new Set<() => void>();
  const session = {
    current: () => ({
      status: user ? 'signed-in' : 'signed-out',
      user: user && { id: user, email: `${user}@x.io` },
      via: 'oauth',
    }),
    onChange: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
    accessToken: async () => user && token(user),
    currentToken: () => user && token(user),
    refresh: async () => false,
  } as unknown as AuthSession;
  return { session, be: (u: string | null) => ((user = u), listeners.forEach((l) => l())) };
}

beforeEach(() => {
  db.clear();
  disk.clear();
  notes.set(NO_NOTES);
  const flag = { on: true, user: 'A', email: 'A@x.io', base: BASE, sid: 's-A' };
  disk.set('openwick.sync.v1', JSON.stringify(flag));
  db.set('main', {
    ...{ user: 'A', email: 'A@x.io', device: 'dA', deviceName: 'pc', generation: 'gA' },
    ...{ kinds: ['drawings'], since: 0, handled: '', mark: 0, setupAt: Date.now(), sending: null },
  });
});

// Every request can be the one during which the other person signs in.
it.each(['GET ', 'GET /pull', 'POST /push'])(
  'nothing of one account reaches another one that signs in during %s',
  async (slow) => {
    const { session, be } = person();
    let release = () => {};
    const answer = new Promise<void>((r) => (release = r));
    const sent: string[] = [];
    let waits = false;
    let held = 0;
    vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
      const auth = (o.headers as Record<string, string>).Authorization!;
      const { sub } = JSON.parse(atob(auth.split('.')[1]!)) as { sub: string };
      const path = url.replace(`${BASE}/api/v1/sync`, '').split('?')[0]!;
      const what = `${o.method} ${path}`;
      sent.push(`${sub} ${what}`);
      if (waits && sub === 'A' && what === slow) {
        held++;
        await answer;
      }
      if (path === '')
        return Response.json({
          ...{
            on: true,
            joined: true,
            level: 'chart',
            kinds: ['drawings'],
            plan: 'plus',
            devices: [],
          },
        });
      if (path === '/pull')
        return new Response(pack({ seq: 0, more: false, items: [] }, []) as BodyInit);
      if (path === '/push') {
        const { items } = unpack<{ items: { base_rev: number }[] }>(
          new Uint8Array(await new Response(o.body).arrayBuffer()),
        ).header;
        return Response.json({
          results: items.map((i) => ({ status: 'saved', rev: i.base_rev + 1 })),
        });
      }
      return Response.json({ generation: `g${sub}`, device: `d${sub}` });
    });
    waits = slow !== 'GET ';
    const c = new SyncController(session, BASE, host);
    c.start();
    await pause();
    if (!waits) {
      waits = true;
      c.now(); // asks again what the account can do
    }
    await vi.waitFor(() => expect(held).toBe(1));
    be(null);
    await pause();
    be('B');
    await pause();
    release();
    await pause(100);
    // Only what the account can do was asked for B. Nothing was joined or sent.
    expect(sent.filter((x) => x.startsWith('B'))).toEqual(['B GET ']);
    expect(JSON.parse(disk.get('openwick.sync.v1')!)).toMatchObject({ user: 'A' });
    expect((db.get('main') as { user: string }).user).toBe('A');
    expect(c.get()).toMatchObject({ email: 'B@x.io' });
    expect(c.get().state).not.toBe('on');
    c.stop();
  },
);

it('backups of somebody else are not shown', async () => {
  const { session, be } = person();
  vi.stubGlobal('fetch', async () => Response.json({}, { status: 404 }));
  const c = new SyncController(session, BASE, host);
  c.start();
  await pause();
  db.set('b/1', { at: 1, owner: 'A@x.io' });
  db.set('b/2', { at: 2, owner: '' });
  expect(await c.backups()).toHaveLength(2);
  be('B');
  await pause();
  expect((await c.backups()).map((b) => b.id)).toEqual(['b/2']);
  await expect(c.restoreBackup('b/1')).rejects.toThrow('not there');
  c.stop();
});

it('waits as long as the server says, and then goes on by itself', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const { session } = person();
    const sent: string[] = [];
    const end = Date.now() + 40 * 60_000;
    vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
      const path = url.replace(`${BASE}/api/v1/sync`, '').split('?')[0]!;
      sent.push(`${o.method} ${path}`);
      if (path === '')
        return Response.json({
          ...{
            on: true,
            joined: true,
            level: 'chart',
            kinds: ['drawings'],
            plan: 'plus',
            devices: [],
          },
        });
      if (path === '/pull')
        return new Response(pack({ seq: 0, more: false, items: [] }, []) as BodyInit);
      if (Date.now() < end)
        return Response.json({ error: 'sync_day_limit', retry_at: end }, { status: 429 });
      return Response.json({ results: [{ status: 'saved', rev: 1 }] });
    });
    const c = new SyncController(session, BASE, host);
    c.start();
    const note = /^Sync takes a break and goes on at .*saved on this device/;
    await vi.waitFor(() => expect(c.get().note ?? '').toMatch(note));
    const before = sent.length;
    // Neither edits nor the button ask again before that.
    for (let i = 0; i < 30; i++) {
      c.plan(0);
      c.now();
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(sent).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(12 * 60_000);
    await vi.waitFor(() => expect(c.get().note).toBeNull());
    expect(sent.slice(before)).toContain('POST /push');
    c.stop();
  } finally {
    vi.useRealTimers();
  }
});

it('turning sync on is the decision of the person who did it', async () => {
  const { session, be } = person();
  disk.delete('openwick.sync.v1');
  db.clear();
  const sent: string[] = [];
  vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
    sent.push(`${o.method} ${url.replace(`${BASE}/api/v1/sync`, '').split('?')[0]}`);
    return Response.json({ on: false, level: 'chart', kinds: ['drawings'], plan: 'plus' });
  });
  // Another window is syncing.
  let free = () => {};
  const wait = new Promise<void>((r) => (free = r));
  let waiting = false;
  const request = async (_: string, work: () => unknown) => {
    waiting = true;
    await wait;
    return work();
  };
  vi.stubGlobal('navigator', { locks: { request } });
  const c = new SyncController(session, BASE, host);
  c.start();
  await pause();
  void c.turnOn();
  await vi.waitFor(() => expect(waiting).toBe(true));
  be(null);
  await pause();
  be('B');
  await pause();
  free();
  await pause(50);
  expect(sent.filter((x) => !x.startsWith('GET'))).toEqual([]);
  expect([disk.has('openwick.sync.v1'), db.size]).toEqual([false, 0]);
  expect(c.get()).toMatchObject({ state: 'off', email: 'B@x.io', note: null, working: false });
  c.stop();
  vi.unstubAllGlobals();
});

it.each(['trial', 'plan'])(
  'nor is a %s that somebody else started a reason to sync',
  async (how) => {
    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('window', { localStorage, ...events });
    vi.stubGlobal('document', { hidden: false, ...events });
    const { session, be } = person();
    disk.delete('openwick.sync.v1');
    db.clear();
    const sent: string[] = [];
    let level = 'none';
    let free = () => {};
    const wait = new Promise<void>((r) => (free = r));
    vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
      const path = url.replace(BASE, '').split('?')[0]!;
      sent.push(`${o.method} ${path}`);
      if (/trial/.test(path)) await wait;
      return Response.json({ on: false, level, kinds: ['drawings'], plan: 'free', trial: 14 });
    });
    const c = new SyncController(session, BASE, host);
    c.start();
    await pause();
    if (how === 'trial') void c.startTrial();
    else await c.turnOn(); // no plan yet: A goes to the website to choose one
    await pause();
    be(null);
    await pause();
    be('B');
    await pause();
    level = 'chart'; // B has one
    free();
    await (c as unknown as { back(): Promise<void> }).back();
    await pause(50);
    if (how === 'trial') expect(sent.some((x) => /POST.*trial/.test(x))).toBe(true);
    expect(sent.filter((x) => /sync\/(join|push)/.test(x))).toEqual([]);
    expect([disk.has('openwick.sync.v1'), db.size]).toEqual([false, 0]);
    c.stop();
  },
);
