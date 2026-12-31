import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '@openwick/chart';
import { TOOLS } from '@openwick/chart';
import definitions from '../../../../crates/mcp/tools.json';
import { setupText } from '../components/AgentSettings';
import type { DataProvider, KlinesRequest } from '../data';
import { loadHistory } from './history';
import { AGENT_KEY, AgentStore, type AgentCall, type AgentShell } from './store';
import type { Cell } from '../state/useCell';
import { applyPatch, focusCell, setLayoutId } from '../state/layouts';
import { defaultWorkspace, type Workspace } from '../state/workspace';
import { TOOL_INFO, createRunner, makeDrawing, type AgentHost } from './tools';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000 - (1_800_000_000_000 % HOUR);

function memoryStorage() {
  const m = new Map<string, string>();
  const storage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { localStorage: storage });
  return m;
}
let storage: Map<string, string>;
beforeEach(() => {
  storage = memoryStorage();
});

function shell() {
  let send: (c: AgentCall) => void = () => undefined;
  let refuse: (c: { tool: string; client: string }) => void = () => undefined;
  const replies = new Map<number, { result: unknown; error: string | null }>();
  const modes: string[] = [];
  const s: AgentShell = {
    setMode: async (m) => void modes.push(m),
    command: async () => '/opt/openwick',
    onCall: async (cb) => void (send = cb),
    onRefused: async (cb) => void (refuse = cb),
    reply: async (id, result, error) => void replies.set(id, { result, error }),
  };
  let id = 0;
  const call = async (tool: string, args: unknown = {}) => {
    const n = ++id;
    send({ id: n, tool, args, client: 'Test' });
    await vi.waitFor(() => expect(replies.has(n)).toBe(true));
    return replies.get(n);
  };
  return { s, modes, call, refuse: (c: { tool: string; client: string }) => refuse(c) };
}
const TOOLS_INFO = {
  look: { title: 'Look', readOnly: true },
  change: { title: 'Change', readOnly: false },
};

describe('agent store', () => {
  it('is off until switched on, and remembers the choice', async () => {
    const a = shell();
    const store = new AgentStore(a.s);
    expect(store.get().mode).toBe('off');
    expect(a.modes).toEqual([]);
    await store.setMode('read');
    expect(JSON.parse(storage.get(AGENT_KEY) as string).mode).toBe('read');
    const b = shell();
    new AgentStore(b.s);
    await vi.waitFor(() => expect(b.modes).toEqual(['read']));
  });

  it('refuses changes in "look only", also when the switch moves while a change waits', async () => {
    const a = shell();
    const store = new AgentStore(a.s);
    const ran: string[] = [];
    store.attach(async (t) => ran.push(t), TOOLS_INFO);
    await store.setMode('read');
    expect((await a.call('look'))?.error).toBeNull();
    expect((await a.call('change'))?.error).toContain('switched this off');
    expect((await a.call('unknown'))?.error).toContain('switched this off');
    expect(ran).toEqual(['look']);
    expect(store.get().log[0]?.error).toContain('switched');

    await store.setMode('control');
    let release = () => undefined as void;
    store.attach(async (t) => {
      ran.push(t);
      await new Promise<void>((r) => (release = r));
    }, TOOLS_INFO);
    const first = a.call('change');
    const second = a.call('change');
    await vi.waitFor(() => expect(ran.length).toBe(2));
    await store.setMode('off');
    release();
    expect((await first)?.error).toBeNull();
    expect((await second)?.error).toContain('switched this off');
  });

  it('lists what the desktop side refused', async () => {
    const a = shell();
    const store = new AgentStore(a.s);
    store.attach(async () => null, TOOLS_INFO);
    await store.setMode('read');
    a.refuse({ tool: 'change', client: 'Test' });
    expect(store.get().log[0]).toMatchObject({
      title: 'Change',
      change: true,
      error: 'not allowed',
    });
  });

  it('runs changes one after the other', async () => {
    const a = shell();
    const store = new AgentStore(a.s);
    let list: number[] = [];
    store.attach(async (_, args) => {
      const before = list;
      await new Promise((r) => setTimeout(r, 5));
      list = [...before, args.n as number];
    }, TOOLS_INFO);
    await store.setMode('control');
    await Promise.all([1, 2, 3, 4].map((n) => a.call('change', { n })));
    expect(list).toEqual([1, 2, 3, 4]);
  });

  it('switches back to off when the desktop side fails', async () => {
    const a = shell();
    a.s.setMode = async () => Promise.reject('no port');
    const store = new AgentStore(a.s);
    await store.setMode('control');
    expect(store.get()).toMatchObject({ mode: 'off', error: 'no port' });
  });
});

describe('price history', () => {
  const candle = (time: number): Candle => ({
    time,
    open: 1,
    high: 1,
    low: 1,
    close: 1,
    volume: 1,
  });
  /** Like an exchange: at most 1000 candles, the newest one still open. */
  const exchange = (total: number, synthetic = false, gap = (_: Candle) => false) => {
    const calls: KlinesRequest[] = [];
    const p: DataProvider = {
      id: 'x',
      label: 'x',
      async getKlines(r) {
        calls.push(r);
        const limit = r.limit ?? 500;
        const all = Array.from({ length: total }, (_, i) => candle(NOW - (total - 1 - i) * HOUR));
        const older = synthetic
          ? all
          : all.filter((c) => c.time < (r.before ?? Infinity) && !gap(c));
        return {
          candles: older.slice(-(synthetic ? limit : Math.min(1000, limit))),
          source: 'x',
          synthetic,
        };
      },
    };
    return { p, calls };
  };

  it('joins pages without gaps or doubles and leaves out the open candle', async () => {
    const { p, calls } = exchange(9000);
    const h = await loadHistory(p, 'S', '1h', 2500, undefined, NOW + 1);
    expect(calls.length).toBe(3);
    expect(h.candles.length).toBe(2500);
    expect(h.candles[2499]?.time).toBe(NOW - HOUR);
    expect(
      h.candles.every((c, i, l) => i === 0 || c.time - (l[i - 1] as Candle).time === HOUR),
    ).toBe(true);
  });
  it('misses nothing where the exchange was down', async () => {
    const down = (c: Candle) => c.time > NOW - 2200 * HOUR && c.time < NOW - 1500 * HOUR;
    const h = await loadHistory(exchange(9000, false, down).p, 'S', '1h', 5000, undefined, NOW + 1);
    const steps = h.candles.slice(1).map((c, i) => (c.time - (h.candles[i] as Candle).time) / HOUR);
    expect(steps.filter((s) => s !== 1)).toEqual([700]);
    expect(h.candles.length).toBe(5000);
  });
  it('stops at the start of the market', async () => {
    const h = await loadHistory(exchange(1500).p, 'S', '1h', 20_000, undefined, NOW + 1);
    expect(h.candles.length).toBe(1499);
  });
  it('never asks for a time before 1970', async () => {
    const { p, calls } = exchange(1500);
    await loadHistory(p, 'S', '1M', 20_000, undefined, NOW + 1);
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every((c) => c.before === undefined || c.before > 0)).toBe(true);
  });
  it('takes invented prices in one piece', async () => {
    const h = await loadHistory(exchange(20_000, true).p, 'S', '1h', 3000, undefined, NOW + 1);
    expect(h.candles.length).toBe(3000);
    expect(h.synthetic).toBe(true);
  });
  it('honours before', async () => {
    const h = await loadHistory(exchange(5000).p, 'S', '1h', 100, NOW - 50 * HOUR, NOW + 1);
    expect(h.candles[99]?.time).toBe(NOW - 51 * HOUR);
  });
});

describe('tools', () => {
  it('has a handler for every tool in the shared list', async () => {
    const run = createRunner({} as AgentHost);
    for (const d of definitions.filter((x) => x.where === 'app')) {
      const error = await run(d.name, {}).then(
        () => '',
        (e: Error) => e.message,
      );
      expect(error, d.name).not.toContain('Unknown tool');
    }
    await expect(run('constructor', {})).rejects.toThrow('Unknown tool');
    expect(TOOL_INFO.add_drawings?.readOnly).toBe(false);
  });

  describe('set_chart', () => {
    const setup = (ws: Workspace) => {
      const cell = {
        chart: { getVisibleTimeRange: () => ({ from: 0, to: 1 }) },
        data: { state: { status: 'ready', source: 'demo', synthetic: true } },
        candlesRef: { current: [] },
        replay: { view: null },
        studies: [],
        runs: {},
        drawings: [],
      } as unknown as Cell;
      const h = {
        ws: () => ws,
        cell: () => cell,
        change: (fn: (w: Workspace) => Workspace) => void (ws = fn(ws)),
        patch: (p: Partial<Workspace>) => void (ws = applyPatch(ws, p)),
        demo: () => true,
      } as unknown as AgentHost;
      const run = createRunner(h);
      return {
        ws: () => ws,
        user: h.change,
        set: async (a: Record<string, unknown>) =>
          (await run('set_chart', a)) as { chart: number; symbol: string },
      };
    };
    const three = () => setLayoutId(defaultWorkspace(), '3');

    it('returns the number that selects the same chart again', async () => {
      const calls = [{ add: 'below' }, { close: true }, { layout: '4' }, { focus: 2 }];
      for (const args of calls.map((c) => ({ focus: 1, ...c }))) {
        const t = setup(three());
        const { chart } = await t.set(args);
        const slot = t.ws().focused;
        await t.set({ focus: chart });
        expect(t.ws().focused, JSON.stringify(args)).toBe(slot);
      }
    });

    it('changes nothing when the call is not valid', async () => {
      const t = setup(three());
      const before = t.ws();
      for (const bad of [
        { focus: 4 },
        { focus: 0 },
        { close: 'true' },
        { add: 'left' },
        { add: 'right', close: true },
        { add: 'right', timeframe: '7x' },
        { layout: '1', close: true },
      ])
        await expect(t.set(bad), JSON.stringify(bad)).rejects.toThrow();
      expect(t.ws()).toBe(before);
    });

    it('stops when the user picks or closes another chart while a market is looked up', async () => {
      const change = [(w: Workspace) => focusCell(w, 2), (w: Workspace) => setLayoutId(w, '1')];
      for (const fn of change) {
        const t = setup(three());
        const call = t.set({ focus: 3, close: true, symbol: 'binance:DOGEUSDT' });
        t.user(fn);
        const after = t.ws();
        await expect(call).rejects.toThrow('in the meantime');
        expect(t.ws()).toBe(after);
      }
    });
  });

  describe('update_watchlist', () => {
    const [btc, eth, sol] = ['binance:BTCUSDT', 'binance:ETHUSDT', 'binance:SOLUSDT'];
    const setup = () => {
      let ws: Workspace = { ...defaultWorkspace(), watchlist: [btc!, eth!] };
      const run = createRunner({
        ws: () => ws,
        patch: (p: Partial<Workspace>) => void (ws = applyPatch(ws, p)),
      } as unknown as AgentHost);
      return {
        ws: () => ws,
        call: (a: Record<string, unknown>) => run('update_watchlist', a),
      };
    };

    it('sorts markets into folders', async () => {
      const t = setup();
      expect(await t.call({ add: [eth, sol], folder: 'Alts' })).toEqual({
        watchlist: [btc, eth, sol],
        watchlist_folders: [{ name: 'Alts', markets: [eth, sol] }],
      });
      // Without a folder everything stays where it is; the name does not depend on upper case.
      await t.call({ add: [eth, 'kraken:BTCUSD'] });
      expect(await t.call({ add: [btc], folder: 'alts' })).toMatchObject({
        watchlist_folders: [{ name: 'Alts', markets: [eth, sol, btc] }],
      });
      expect(
        await t.call({ rename_folder: { from: 'Alts', to: 'Main' }, add: [sol], folder: '' }),
      ).toEqual({
        watchlist: [eth, 'kraken:BTCUSD', btc, sol],
        watchlist_folders: [{ name: 'Main', markets: [eth, btc] }],
      });
      expect(await t.call({ remove: [eth], remove_folders: ['Main'] })).toEqual({
        watchlist: ['kraken:BTCUSD', btc, sol],
        watchlist_folders: [],
      });
    });

    it('changes nothing when the call is not valid', async () => {
      const t = setup();
      await t.call({ folder: 'A' });
      await t.call({ folder: 'B' });
      const before = t.ws();
      for (const bad of [
        { remove: [btc], remove_folders: ['nope'] },
        { remove: [btc], rename_folder: { from: 'A', to: 'b' } },
        { rename_folder: { from: 'A' } },
        { rename_folder: null },
        { add: [sol], folder: '  ' },
        { add: [sol], folder: 3 },
        { add: ['bad symbol!'], folder: 'C' },
      ])
        await expect(t.call(bad), JSON.stringify(bad)).rejects.toThrow();
      expect(t.ws()).toBe(before);
    });
  });

  it('makes every drawing from the number of points it asks for', () => {
    for (const t of TOOLS) {
      const n = typeof t.anchors === 'number' ? (t.place ?? t.anchors) : 3;
      const points = Array.from({ length: n }, (_, i) => ({
        time: NOW + i * HOUR,
        price: 100 + i,
      }));
      const d = makeDrawing({ type: t.type, points, text: 'x' });
      if (typeof t.anchors === 'number') expect(d.points.length, t.type).toBe(t.anchors);
      expect(d.points.every((p) => Number.isFinite(p.time) && Number.isFinite(p.price))).toBe(true);
    }
  });
  it('explains wrong drawings', () => {
    const p = { time: NOW, price: 1 };
    expect(() => makeDrawing({ type: 'nope', points: [p] })).toThrow('no drawing tool');
    expect(() => makeDrawing({ type: 'trend', points: [p] })).toThrow('exactly 2');
    expect(() => makeDrawing({ type: 'hline', points: [{ time: NOW / 1000, price: 1 }] })).toThrow(
      'milliseconds',
    );
    expect(() => makeDrawing({ type: 'hline', points: [{ time: NOW, price: NaN }] })).toThrow(
      'number',
    );
    expect(() => makeDrawing({ type: 'hline', points: [p], color: 'red' })).toThrow('color');
  });
});

describe('setup text', () => {
  it('quotes paths with spaces and escapes them in JSON', () => {
    expect(setupText('Claude Code', '/usr/bin/openwick-app')).toBe(
      'claude mcp add --scope user openwick -- /usr/bin/openwick-app mcp',
    );
    expect(setupText('Codex', '/Applications/My Apps/o')).toContain(
      '"/Applications/My Apps/o" mcp',
    );
    const win = 'C:\\Users\\A B\\openwick.exe';
    const json = JSON.parse(setupText('Claude Desktop, Cursor and others', win));
    expect(json.mcpServers.openwick).toEqual({ command: win, args: ['mcp'] });
  });
});
