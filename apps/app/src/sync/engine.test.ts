import { DRAWING_TYPES, newDrawingId, type Drawing } from '@openwick/chart';
import { describe, expect, it } from 'vitest';
import { DEFAULT_WATCHLIST, migrateSymbolList } from '../data';
import {
  addFolder,
  group,
  moveFolder,
  placeSymbol,
  removeFolder,
  removeSymbol,
  renameFolder,
  type Watch,
  type WatchEntry,
} from '../state/watchFolders';
import { savePreset } from '../state/layouts';
import { defaultWorkspace, type LayoutPreset } from '../state/workspace';
import { compress, decompress } from './codec';
import { MAX_TIME } from './json';
import {
  Busy,
  Engine,
  KEPT_FOR,
  Refused,
  StorageFull,
  type Answer,
  type Decision,
  type Host,
  type Item,
  type KeptEntry,
  type Main,
  type Sending,
  type Server,
  type Store,
} from './engine';
import { cleanPreset, ITEMS, packItem, readItem, type ItemKind, type Items } from './items';
import { same } from './json';
import { backups, backUp, clearDevice, restoreBackup } from './backup';
import { withOthers } from './merge';
import {
  packDrawings,
  packKept,
  packWatch,
  packFolders,
  readFolders,
  readDrawings,
  readKept,
  readWatch,
  type Kept,
  packSetup,
  readSetup,
} from './records';
import type { ThemePack } from '../theme';
import { LocalNotes, NO_NOTES, type Notes } from './notes';

class Crash extends Error {}
const PLUS = ['drawings', 'layout', 'setup', 'kept', 'watchlist', 'paper', 'theme'];
const PRO = [...PLUS, 'script', 'installed', 'project'];
const DEFAULTS = migrateSymbolList(DEFAULT_WATCHLIST);
const ALL: Decision = {
  losses: { drawings: Infinity, layouts: Infinity, scripts: Infinity, projects: Infinity },
  keep: false,
};

/** Repeatable random numbers. */
function dice(seed: number) {
  let s = seed;
  const f = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    f,
    int: (n: number) => Math.floor(f() * n),
    of: <T>(l: readonly T[]) => l[Math.floor(f() * l.length)] as T,
  };
}

/** The rules of the real server that matter here (sync-object.ts on the website). */
class Cloud {
  seq = 0;
  items = new Map<string, Item & { write_id: string }>();
  old = new Map<string, number>();
  pushes = 0;
  generation = 'g1';
  room = Infinity;
  pageSize = 3;
  pull(since: number) {
    const all = [...this.items.values()].filter((i) => i.seq > since).sort((a, b) => a.seq - b.seq);
    return { seq: this.seq, more: all.length > this.pageSize, items: all.slice(0, this.pageSize) };
  }
  push(list: Sending[], device: string): Answer[] {
    this.pushes++;
    return list.map((s) => {
      const key = `${s.kind}/${s.name}`;
      const cur = this.items.get(key);
      if (cur?.write_id === s.write_id) return { status: 'saved', rev: cur.rev };
      if ((cur?.rev ?? 0) !== s.base_rev) {
        const before = this.old.get(s.write_id);
        return before
          ? { status: 'saved', rev: before }
          : { status: 'conflict', rev: cur?.rev ?? 0 };
      }
      if (s.data && this.items.size >= this.room && !cur) return { status: 'full' };
      const rev = s.base_rev + 1;
      this.old.set(s.write_id, rev);
      if (s.kind === 'kept' && !s.data) this.items.delete(key);
      else
        this.items.set(key, {
          kind: s.kind,
          name: s.name,
          rev,
          seq: ++this.seq,
          deleted: !s.data,
          device,
          at: 1000 + this.seq,
          data: s.data ?? new Uint8Array(),
          write_id: s.write_id,
        });
      return { status: 'saved', rev };
    });
  }
}

class Device implements Host, Store, Server {
  disk = new Map<string, string>();
  db = new Map<string, unknown>();
  notes: LocalNotes;
  engine!: Engine;
  isBusy = false;
  diskFull = false;
  /** Alerts on drawings of BTCUSDT, with the place they were made for. */
  private followed: Drawing[] = [];
  set alerts(list: string[]) {
    this.followed = this.readDrawings('binance:BTCUSDT').filter((d) => list.includes(d.id));
  }
  /** Called before and after everything that can be interrupted. */
  step: (where: string) => void = () => undefined;
  constructor(
    readonly id: string,
    readonly cloud: Cloud,
    public clock: () => number,
  ) {
    this.notes = this.start();
    const main: Main = {
      user: 'u',
      email: '',
      device: id,
      deviceName: id,
      generation: cloud.generation,
      kinds: PRO,
      since: 0,
      handled: '',
      mark: 0,
      setupAt: 0,
      sending: null,
    };
    this.db.set('main', main);
    this.disk.set('notes', JSON.stringify(NO_NOTES));
  }
  /** Starts the app again. */
  start(): LocalNotes {
    this.notes = new LocalNotes(
      () => JSON.parse(this.disk.get('notes') ?? 'null') as Notes | null,
      (n) => !this.diskFull && !!this.disk.set('notes', JSON.stringify(n)),
      () => this.clock() + this.time,
    );
    this.notes.presets(this.readLayouts());
    this.notes.watchlist(this.readWatchlist());
    this.notes.folders(this.readFolders());
    this.notes.theme(this.readTheme());
    this.engine = new Engine(this, this, this, this.notes, () => this.clock() + this.time);
    return this.notes;
  }
  /** Says yes to every deletion, unless a test asks for something else. */
  sync = (o: { send?: boolean; setupNow?: boolean; decision?: Decision | undefined } = {}) =>
    this.engine.run({ send: true, decision: ALL, ...o });

  // the app
  busy = () => this.isBusy;
  markets = () => [...this.disk.keys()].filter((k) => k.startsWith('d/')).map((k) => k.slice(2));
  readDrawings = (m: string) => JSON.parse(this.disk.get(`d/${m}`) ?? '[]') as Drawing[];
  writeDrawings = (m: string, l: Drawing[]) =>
    !this.diskFull && !!this.disk.set(`d/${m}`, JSON.stringify(l));
  readLayouts = () => JSON.parse(this.disk.get('layouts') ?? '[]') as LayoutPreset[];
  writeLayouts = (l: LayoutPreset[]) => {
    if (this.diskFull) return false;
    this.notes.presetsApplied(l);
    this.disk.set('layouts', JSON.stringify(l));
    return true;
  };
  /** Added to the clock. */
  time = 0;
  /** Scripts and projects do not fit on the disk, or the user is typing in one. */
  refuse: 'full' | 'busy' | null = null;
  readItems = <K extends ItemKind>(kind: K) =>
    (kind === 'layout'
      ? this.readLayouts()
      : JSON.parse(this.disk.get(kind) ?? '[]')) as Items[K][];
  writeItems = <K extends ItemKind>(kind: K, l: Items[K][]) => {
    if (kind === 'layout')
      return this.writeLayouts(l as LayoutPreset[]) ? ('done' as const) : ('full' as const);
    if (this.refuse || this.diskFull) return this.refuse ?? 'full';
    this.disk.set(kind, JSON.stringify(l));
    return 'done' as const;
  };
  /** The user writes in a script or project. */
  write<K extends 'script' | 'installed' | 'project'>(
    kind: K,
    change: (l: Items[K][]) => Items[K][],
  ) {
    const before = this.readItems(kind);
    const after = change(before);
    this.notes.workspace(kind, before, after);
    this.disk.set(kind, JSON.stringify(after));
  }
  plan(kinds: string[]) {
    this.db.set('main', { ...this.main(), kinds });
  }
  readWatchlist = () =>
    (JSON.parse(this.disk.get('watch') ?? 'null') as string[] | null) ?? [...DEFAULTS];
  writeWatchlist = (l: string[]) => {
    if (this.diskFull) return false;
    this.notes.watchlistApplied(l);
    this.disk.set('watch', JSON.stringify(l));
    return true;
  };
  watch(change: (l: string[]) => string[]) {
    const l = change(this.readWatchlist());
    this.notes.watchlist(l);
    this.disk.set('watch', JSON.stringify(l));
  }
  readFolders = () => JSON.parse(this.disk.get('folders') ?? '[]') as WatchEntry[];
  writeFolders = (l: WatchEntry[]) => {
    if (this.diskFull) return false;
    this.notes.foldersApplied(l);
    this.disk.set('folders', JSON.stringify(l));
    return true;
  };
  readTheme = () => JSON.parse(this.disk.get('theme') ?? '{"id":"dark"}') as ThemePack;
  writeTheme = (t: ThemePack) => {
    if (this.diskFull) return false;
    this.notes.themeApplied(t);
    this.disk.set('theme', JSON.stringify(t));
    return true;
  };
  /** The user chooses a theme. */
  pick(t: ThemePack) {
    this.notes.theme(t);
    this.disk.set('theme', JSON.stringify(t));
  }
  /** Changes the list and its folders, as the app does. */
  sort(change: (w: Watch) => Watch) {
    const w = change({ watchlist: this.readWatchlist(), watchFolders: this.readFolders() });
    this.notes.watchlist(w.watchlist);
    this.notes.folders(w.watchFolders);
    this.disk.set('watch', JSON.stringify(w.watchlist));
    this.disk.set('folders', JSON.stringify(w.watchFolders));
  }
  /** What the user sees. */
  shown = () => {
    const g = group(this.readWatchlist(), this.readFolders());
    return [...g.folders.map((x) => [x.name, ...x.symbols]), g.loose];
  };
  chart = 'binance:BTCUSDT';
  setup = () => {
    const { tree, cells, sync } = defaultWorkspace();
    return { tree, cells: cells.map((c) => ({ ...c, symbol: this.chart, studies: [] })), sync };
  };
  resetSetup = () => !!(this.chart = 'binance:BTCUSDT');
  watched = () => this.followed;
  /** What the user does. */
  draw(m: string, change: (l: Drawing[]) => Drawing[]) {
    const before = this.readDrawings(m);
    const after = change(before);
    this.notes.drawings(m, before, after);
    this.disk.set(`d/${m}`, JSON.stringify(after));
  }
  // a paper account that only writes down what happened
  readPaper = () => this.disk.get('paper') ?? null;
  swapPaper = async (before: string | null, next: string | null) => {
    this.step('before swap');
    if (this.readPaper() !== before) return 'changed' as const;
    if (this.diskFull) return 'full' as const;
    if (next === null) this.disk.delete('paper');
    else this.disk.set('paper', next);
    return 'done' as const;
  };
  checkPaper = async (a: Record<string, unknown>) => Array.isArray(a.history);
  lost: string[] = [];
  paperLost = (a: Record<string, unknown>) =>
    void this.lost.push((a.history as string[]).join(' '));
  paper = () => (JSON.parse(this.readPaper() ?? '{"history":[]}') as { history: string[] }).history;
  runs = () => this.notes.get()!.paper.away === null;
  /** An order of the user, or one that is filled. As in PaperStore: only on the device that runs the account. */
  trade(what: string, byUser = true) {
    if (!this.runs()) throw new Error('away');
    this.disk.set('paper', JSON.stringify({ history: [...this.paper(), what] }));
    this.notes.paper(byUser);
  }
  setLayouts(l: LayoutPreset[]) {
    this.notes.presets(l);
    this.disk.set('layouts', JSON.stringify(l));
  }

  // the database of the sync state
  async load() {
    this.step('load');
    return new Map(structuredClone([...this.db]));
  }
  async save(changes: Map<string, unknown>) {
    this.step('before save');
    for (const [k, v] of structuredClone([...changes]))
      if (v === undefined) this.db.delete(k);
      else this.db.set(k, v);
    this.step('after save');
  }

  // the network
  async pull(generation: string, since: number) {
    if (generation !== this.cloud.generation) throw new Refused(409, 'sync_replaced');
    this.step('pull');
    return structuredClone(this.cloud.pull(since));
  }
  async push(generation: string, items: Sending[]) {
    if (generation !== this.cloud.generation) throw new Refused(409, 'sync_replaced');
    this.step('before push');
    const r = this.cloud.push(structuredClone(items), this.id);
    this.step('answer lost');
    return r;
  }
  main = () => this.db.get('main') as Main;
  kept = () => [...this.db].filter(([k]) => k.startsWith('k/')).map(([, v]) => v as KeptEntry);
}

const line = (id: string, price = 1): Drawing => ({
  id,
  type: 'trend' as Drawing['type'],
  points: [
    { time: 1, price },
    { time: 2, price },
  ],
  color: '#fff',
});
const move = (id: string, price: number) => (l: Drawing[]) =>
  l.map((d) => (d.id === id ? line(id, price) : d));
const add =
  (...ids: string[]) =>
  (l: Drawing[]) => [...l, ...ids.map((i) => line(i))];
const del = (id: string) => (l: Drawing[]) => l.filter((d) => d.id !== id);
const ids = (d: Device, m = 'binance:BTCUSDT') => d.readDrawings(m).map((x) => x.id);
const layout = (id: string, name: string, length = 21): LayoutPreset => {
  const w = defaultWorkspace();
  const c = w.cells.map((x, i) => ({
    ...x,
    studies: i
      ? []
      : [
          {
            id: 'ema-1',
            type: 'ema' as const,
            params: { length, source: 'close' },
            colors: {},
            visible: true,
          },
        ],
  }));
  return savePreset({ ...w, cells: c }, name, id).presets[0] as LayoutPreset;
};
const script = (id: string, source: string, name = id): Items['script'] => ({
  id,
  name,
  kind: 'indicator',
  source,
  updatedAt: Math.random(), // when it was saved does not matter
});
const project = (id: string, files: Record<string, string>, name = id): Items['project'] => ({
  id,
  name,
  files,
  updatedAt: Math.random(),
});
const installed = (id: string, version: string): Items['installed'] => ({
  id,
  name: id,
  kind: 'indicator',
  category: 'trend',
  version,
  author: 'a',
  license: 'l',
  description: 'd',
  sha256: '',
  source: `v = "${version}"`,
  params: [{ name: 'n', default: 5, type: 'int' }],
  installedAt: Math.random(),
});
/** Replaces it, or adds it. */
const put =
  <T extends { id: string }>(x: T) =>
  (l: T[]) =>
    l.some((y) => y.id === x.id) ? l.map((y) => (y.id === x.id ? x : y)) : [...l, x];
const drop =
  (id: string) =>
  <T extends { id: string }>(l: T[]) =>
    l.filter((x) => x.id !== id);
function devices(...names: string[]) {
  const time = { now: 1_000_000 };
  const cloud = new Cloud();
  return { cloud, time, all: names.map((n) => new Device(n, cloud, () => time.now++)) };
}
async function settle(all: Device[]) {
  for (let i = 0; i < 4; i++) for (const d of all) await d.sync();
}

describe('drawings from an app before 0.9, which saved Binance markets without the exchange', () => {
  /** What such an app saves in the account. */
  const save = async (
    cloud: Cloud,
    base_rev: number,
    items: Drawing[],
    t: Record<string, number> = {},
    removed: Record<string, number> = {},
  ) => {
    const data = await compress(packDrawings({ items, t, removed }));
    const w = `old-${base_rev}`;
    const [a] = cloud.push(
      [{ kind: 'drawings', name: 'BTCUSDT', base_rev, write_id: w, data }],
      'old',
    );
    expect(a!.status).toBe('saved');
  };
  const names = (cloud: Cloud) => [...cloud.items.values()].map((i) => `${i.name}:${i.rev}`).sort();

  it('are here under the new name, and later changes come along', async () => {
    const { cloud, all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    await save(cloud, 0, [line('1'), line('2'), line('3')], { 1: 5, 2: 5, 3: 5 });
    a.draw('binance:BTCUSDT', add('new'));
    await settle(all);
    for (const d of all) expect(ids(d).sort()).toEqual(['1', '2', '3', 'new']);
    a.draw('binance:BTCUSDT', del('1'));
    a.draw('binance:BTCUSDT', move('2', 9));
    await settle(all);
    // The old app goes on: it deletes 3 and adds 4, and knows nothing of the changes under the new name.
    await save(cloud, 1, [line('1'), line('2'), line('4')], { 1: 5, 2: 5, 4: 6 }, { 3: 6 });
    await settle(all);
    for (const d of all) {
      expect(ids(d).sort()).toEqual(['2', '4', 'new']);
      expect(d.readDrawings('binance:BTCUSDT').find((x) => x.id === '2')).toEqual(line('2', 9));
      expect(d.markets()).toEqual(['binance:BTCUSDT']);
    }
    expect(cloud.items.get('drawings/BTCUSDT')!.rev).toBe(2); // only read
    expect([...a.kept(), ...b.kept()]).toEqual([]);
    const before = names(cloud);
    await settle(all);
    expect(names(cloud)).toEqual(before);
  });

  it('do not bring back what was deleted since, on a device that is new', async () => {
    const { cloud, all, time } = devices('pc');
    await save(cloud, 0, [line('1'), line('2')], { 1: 5, 2: 5 });
    await settle(all);
    all[0]!.draw('binance:BTCUSDT', del('1'));
    all[0]!.draw('binance:BTCUSDT', move('2', 9));
    await settle(all);
    const c = new Device('tablet', cloud, () => time.now++);
    await settle([...all, c]);
    for (const d of [all[0]!, c]) expect(d.readDrawings('binance:BTCUSDT')).toEqual([line('2', 9)]);
    expect(c.kept()).toEqual([]);
  });

  it('damaged or from a newer app: nothing else is held up', async () => {
    const { cloud, all } = devices('pc', 'phone');
    const data = await compress({ v: 9 });
    cloud.push([{ kind: 'drawings', name: 'BTCUSDT', base_rev: 0, write_id: 'x', data }], 'old');
    all[0]!.draw('binance:BTCUSDT', add('1'));
    await settle(all);
    for (const d of all) expect(ids(d)).toEqual(['1']);
    expect(cloud.items.get('drawings/BTCUSDT')!.rev).toBe(1);
  });
});

describe('two devices', () => {
  it('have the same drawings and layouts afterwards, and then are quiet', async () => {
    const { cloud, all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('a1', 'a2'));
    b.draw('binance:BTCUSDT', add('b1'));
    b.draw('kraken:ETHUSD', add('e1'));
    a.setLayouts([layout('lp-1', 'Main')]);
    await settle(all);
    for (const d of all) {
      expect(ids(d).sort()).toEqual(['a1', 'a2', 'b1']);
      expect(ids(d, 'kraken:ETHUSD')).toEqual(['e1']);
      expect(d.readLayouts()).toEqual(a.readLayouts());
    }
    expect(a.readLayouts()).toHaveLength(1);
    const { pushes } = cloud;
    await settle(all);
    expect(cloud.pushes).toBe(pushes);
  });

  it('delete only what was deleted', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1', '2', '3'));
    a.setLayouts([layout('x', 'X'), layout('y', 'Y')]);
    await settle(all);
    b.draw('binance:BTCUSDT', del('2'));
    b.setLayouts(b.readLayouts().filter((p) => p.id !== 'x'));
    a.disk.delete('d/binance:BTCUSDT'); // lost, not deleted
    a.disk.set('layouts', '[]');
    a.start();
    await settle(all);
    for (const d of all) {
      expect(ids(d).sort()).toEqual(['1', '3']);
      expect(d.readLayouts().map((p) => p.id)).toEqual(['y']);
    }
    // Undo brings it back everywhere.
    b.draw('binance:BTCUSDT', add('2'));
    await settle(all);
    expect(ids(a).sort()).toEqual(['1', '2', '3']);
  });

  it('a drawing changed on both: the later one wins, the other one is kept', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1', '2'));
    await settle(all);
    a.draw('binance:BTCUSDT', move('1', 5));
    b.draw('binance:BTCUSDT', move('1', 7));
    a.draw('binance:BTCUSDT', move('2', 9));
    b.draw('binance:BTCUSDT', del('2')); // changed there: the change wins
    await settle(all);
    for (const d of all) {
      expect(d.readDrawings('binance:BTCUSDT').find((x) => x.id === '1')).toEqual(line('1', 7));
      expect(d.readDrawings('binance:BTCUSDT').find((x) => x.id === '2')).toEqual(line('2', 9));
      expect(d.kept().map((k) => k.kept)).toEqual([
        { kind: 'drawing', market: 'binance:BTCUSDT', drawing: line('1', 5) },
      ]);
    }
  });

  it('a layout changed on both stays as two, and names stay different', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.setLayouts([layout('x', 'Main')]);
    await settle(all);
    a.setLayouts([layout('x', 'Main', 50)]);
    b.setLayouts([layout('x', 'Main', 99), layout('z', 'Other')]);
    a.setLayouts([...a.readLayouts(), layout('w', 'other')]);
    await settle(all);
    const seen = all.map((d) =>
      d
        .readLayouts()
        .map((p) => [p.name, p.cells[0]!.studies[0]!.params.length])
        .sort(),
    );
    expect(seen[0]).toEqual(seen[1]);
    expect(seen[0]).toHaveLength(4);
    expect(seen[0]!.map((x) => x[0])).toEqual(expect.arrayContaining(['Main', 'Main (phone)']));
    expect(new Set(seen[0]!.map((x) => String(x[0]).toLowerCase())).size).toBe(4);
  });

  it('an answer that got lost makes no second copy of a layout', async () => {
    const { all, cloud } = devices('pc');
    const a = all[0]!;
    a.setLayouts([layout('x', 'Main')]);
    await a.sync();
    a.setLayouts([layout('x', 'Main', 30)]);
    a.step = (w) => {
      if (w === 'answer lost') throw new Crash();
    };
    await expect(a.sync()).rejects.toBeInstanceOf(Crash);
    a.step = () => undefined;
    a.setLayouts([layout('x', 'Main', 40)]);
    await settle(all);
    expect(a.readLayouts().map((p) => [p.name, p.cells[0]!.studies[0]!.params.length])).toEqual([
      ['Main', 40],
    ]);
    expect(cloud.items.get('layout/x')!.rev).toBe(3);
  });

  it('a second copy of this phone does not matter for the data', async () => {
    const { all, cloud, time } = devices('pc');
    const a = all[0]!;
    a.draw('binance:BTCUSDT', add('1'));
    await a.sync();
    const twin = new Device('twin', cloud, () => time.now++);
    twin.disk = new Map(a.disk);
    twin.db = new Map(structuredClone([...a.db]));
    twin.start();
    twin.draw('binance:BTCUSDT', add('t'));
    a.draw('binance:BTCUSDT', add('2'));
    await settle([a, twin]);
    expect(ids(a).sort()).toEqual(['1', '2', 't']);
    expect(ids(twin).sort()).toEqual(['1', '2', 't']);
  });
});

describe('records', () => {
  const all: Required<Drawing> = {
    ...line('x'),
    text: 'Hi',
    hidden: true,
    width: 2,
    dash: 'dotted',
    extendLeft: true,
    extendRight: false,
    levels: [0, 0.618],
    levelColors: { '0.618': '#fff' },
    fillAlpha: 0.2,
    fontSize: 12,
    showLabels: false,
    locked: true,
  };
  it('hold every kind of drawing with every setting', () => {
    const items = DRAWING_TYPES.flatMap((type, i) => [
      { ...all, id: `a${i}`, type },
      { ...line(`b${i}`), type },
    ]);
    const doc = { items, t: { a0: 5 }, removed: { z: 1 } };
    expect(readDrawings(JSON.parse(JSON.stringify(packDrawings(doc))))).toEqual(doc);
    expect(newDrawingId()).not.toBe(newDrawingId());
    expect(newDrawingId().length).toBeLessThanOrEqual(64);
  });

  it('hold a layout with the same script on two charts, its source only once', () => {
    const source = '# kind: indicator\nplot("x", close)\n'.repeat(20);
    const script = (id: string) => ({
      id,
      scriptId: 'my:1',
      name: 'S',
      kind: 'strategy' as const,
      version: '1',
      source,
      schema: [{ name: 'n', default: 5, type: 'int' as const }],
      params: { n: 7 },
      visible: false,
    });
    const p = layout('x', 'Main');
    const two = cleanPreset({
      ...p,
      cells: p.cells.map((c, i) => ({ ...c, scripts: i < 2 ? [script(`s${i}`)] : [] })),
    })!;
    const wire = JSON.stringify(packItem('layout', { item: two, t: 3 }));
    expect(wire.split('plot(').length - 1).toBe(20);
    expect(readItem('layout', JSON.parse(wire), 'x')).toEqual({ item: two, t: 3 });
    expect(readItem('layout', JSON.parse(wire), 'y')).toBeNull();
    for (const kept of [
      { kind: 'layout' as const, layout: two },
      { kind: 'drawings' as const, market: 'binance:BTCUSDT', items: [line('1')] },
    ])
      expect(readKept(JSON.parse(JSON.stringify(packKept(kept))))).toEqual(kept);
  });

  it('an edit in one window keeps what another window saved', () => {
    const shown = [line('1'), line('2'), line('3')];
    const stored = [line('1', 9), line('3'), line('new')];
    expect(withOthers(shown, [line('1'), line('2'), line('3', 5), line('mine')], stored)).toEqual([
      line('1', 9),
      line('3', 5),
      line('mine'),
      line('new'),
    ]);
    expect(withOthers(shown, [line('1'), line('2')], stored)).toEqual([line('1', 9), line('new')]);
    const edit = [line('1')];
    expect(withOthers(shown, edit, shown)).toBe(edit);
  });
});

describe('things that go wrong', () => {
  it('local changes that never reached the disk do not overwrite the cloud', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1', '2'));
    a.setLayouts([layout('x', 'Main')]);
    await settle(all);
    const disk = new Map(b.disk); // the phone writes this to disk ...
    b.draw('binance:BTCUSDT', move('1', 5));
    b.draw('binance:BTCUSDT', del('2'));
    b.setLayouts([layout('x', 'Main', 77)]);
    await b.sync();
    a.draw('binance:BTCUSDT', add('3'));
    await a.sync();
    await b.sync();
    b.disk = disk; // ... and is stopped before the rest
    b.start();
    await settle(all);
    for (const d of all) {
      expect(ids(d).sort()).toEqual(['1', '3']);
      expect(d.readDrawings('binance:BTCUSDT').find((x) => x.id === '1')).toEqual(line('1', 5));
      expect(d.readLayouts().map((p) => p.cells[0]!.studies[0]!.params.length)).toEqual([77]);
    }
  });

  it('a change from another device that never reached the disk comes back', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1'));
    await settle(all);
    a.draw('binance:BTCUSDT', move('1', 5));
    await a.sync();
    const disk = new Map(b.disk);
    await b.sync({ send: false });
    b.disk = disk;
    b.start();
    await settle(all);
    for (const d of all) expect(d.readDrawings('binance:BTCUSDT')).toEqual([line('1', 5)]);
  });

  it('everything cleared on this device: it comes back from the cloud', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1'));
    a.setLayouts([layout('x', 'Main')]);
    await settle(all);
    b.disk.clear();
    b.disk.set('notes', JSON.stringify(NO_NOTES));
    b.start();
    await settle(all);
    for (const d of all) expect([ids(d), d.readLayouts().length]).toEqual([['1'], 1]);
  });

  it('does not touch the charts while the user draws, and goes on afterwards', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1'));
    await a.sync();
    b.isBusy = true;
    await expect(b.sync()).rejects.toBeInstanceOf(Busy);
    expect(ids(b)).toEqual([]);
    b.isBusy = false;
    await b.sync();
    expect(ids(b)).toEqual(['1']);
  });

  it('no room on this device: nothing moves on', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1'));
    await a.sync();
    b.diskFull = true;
    await expect(b.sync()).rejects.toBeInstanceOf(StorageFull);
    b.diskFull = false;
    await settle(all);
    expect(ids(a)).toEqual(['1']);
    expect(ids(b)).toEqual(['1']);
  });

  it('leaves records of a newer app alone and shows them after the update', async () => {
    const { all, cloud } = devices('pc');
    const a = all[0]!;
    a.draw('binance:BTCUSDT', add('mine'));
    const newer = { v: 1, items: [{ ...line('n'), type: 'hologram' }], t: {}, removed: {} };
    cloud.push(
      [
        {
          kind: 'drawings',
          name: 'binance:BTCUSDT',
          base_rev: 0,
          write_id: 'w',
          data: await compress(newer),
        },
      ],
      'new',
    );
    cloud.push(
      [{ kind: 'layout', name: 'q', base_rev: 0, write_id: 'w2', data: await compress({ v: 2 }) }],
      'new',
    );
    expect((await a.sync()).held).toBe(2);
    await a.sync();
    expect(cloud.items.get('drawings/binance:BTCUSDT')!.rev).toBe(1);
    expect(cloud.items.get('layout/q')!.rev).toBe(1);
    expect(ids(a)).toEqual(['mine']);
    // The update understands it: simulated by a version this app can read.
    const e = a.db.get('r/drawings/binance:BTCUSDT') as { held: { raw: unknown } };
    e.held.raw = { ...newer, items: [line('n')] };
    await a.sync();
    expect(ids(a).sort()).toEqual(['mine', 'n']);
    expect(cloud.items.get('drawings/binance:BTCUSDT')!.rev).toBe(2);
  });

  it('refuses damaged and hostile records', async () => {
    const { all, cloud } = devices('pc');
    const a = all[0]!;
    a.draw('binance:BTCUSDT', add('1'));
    await a.sync();
    const bad: unknown[] = [
      null,
      5,
      [],
      { v: 1 },
      { v: 1, items: [{}], t: {}, removed: {} },
      { v: 1, items: [line('x'), line('x')], t: {}, removed: {} },
      { v: 1, items: [{ ...line('x'), points: [{ time: 'now', price: 1 }] }], t: {}, removed: {} },
      { v: 1, items: [], t: { a: 'b' }, removed: {} },
    ];
    for (const [i, raw] of bad.entries())
      cloud.push(
        [
          {
            kind: 'drawings',
            name: 'binance:BTCUSDT',
            base_rev: i + 1,
            write_id: `bad${i}`,
            data: await compress(raw),
          },
        ],
        'evil',
      );
    cloud.push(
      [
        {
          kind: 'drawings',
          name: 'binance:BTCUSDT',
          base_rev: bad.length + 1,
          write_id: 'zip',
          data: new Uint8Array([1, 2, 3]),
        },
      ],
      'evil',
    );
    cloud.push(
      [
        {
          kind: 'drawings',
          name: '../../x',
          base_rev: 0,
          write_id: 'n1',
          data: await compress({ v: 1, items: [line('x')], t: {}, removed: {} }),
        },
      ],
      'evil',
    );
    cloud.push(
      [{ kind: 'something', name: 'new', base_rev: 0, write_id: 'n2', data: new Uint8Array([1]) }],
      'evil',
    );
    await a.sync();
    expect(ids(a)).toEqual(['1']);
    expect(a.markets()).toEqual(['binance:BTCUSDT']);
  });

  it('leaves a market alone whose local drawings are not in order', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1'));
    await a.sync();
    b.disk.set('d/binance:BTCUSDT', JSON.stringify([{ ...line('odd'), extra: 1 }]));
    await settle(all);
    expect((await b.sync()).odd).toEqual(['binance:BTCUSDT']);
    expect(ids(b)).toEqual(['odd']);
    expect(cloud.items.get('drawings/binance:BTCUSDT')!.rev).toBe(1);
    b.disk.set('d/binance:BTCUSDT', '[]');
    await settle(all);
    expect(ids(b)).toEqual(['1']);
  });

  it('server restored from a backup: nothing is lost, nothing deleted returns', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1', '2'));
    a.setLayouts([layout('x', 'X')]);
    await settle(all);
    const backup = structuredClone([...cloud.items]);
    const { seq } = cloud;
    a.draw('binance:BTCUSDT', add('3'));
    a.draw('binance:BTCUSDT', del('1'));
    a.setLayouts([layout('y', 'Y')]);
    await settle(all);
    cloud.items = new Map(backup);
    cloud.seq = seq;
    await settle(all);
    for (const d of [a, b]) {
      expect(ids(d).sort()).toEqual(['2', '3']);
      expect(d.readLayouts().map((p) => p.id)).toEqual(['y']);
    }
  });

  it('a full account and too large records do not stop the rest', async () => {
    const { all, cloud } = devices('pc');
    const a = all[0]!;
    a.draw('binance:BTCUSDT', add('1'));
    await a.sync({ setupNow: true });
    cloud.room = cloud.items.size;
    a.draw('binance:ETHUSDT', add('2'));
    a.draw('binance:BTCUSDT', add('3'));
    expect((await a.sync()).full).toBe(true);
    expect(cloud.items.get('drawings/binance:BTCUSDT')!.rev).toBe(2);
    cloud.room = Infinity;
    const noise = () =>
      Array.from({ length: 20_000 }, () => ({ time: Math.random(), price: Math.random() }));
    a.draw('binance:ETHUSDT', () =>
      ['b1', 'b2', 'b3'].map((id) => ({ ...line(id), type: 'brush', points: noise() })),
    );
    expect((await a.sync()).tooBig).toEqual(['binance:ETHUSDT']);
  });

  it('stops when the cloud copy was deleted, and starts again without bringing deleted things back', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1', '2'));
    await settle(all);
    a.draw('binance:BTCUSDT', del('1'));
    await a.sync();
    await b.sync();
    cloud.items.clear();
    cloud.seq = 0;
    cloud.generation = 'g2';
    await expect(b.sync()).rejects.toMatchObject({ code: 'sync_replaced' });
    expect(ids(b)).toEqual(['2']);
    for (const d of all) {
      const main = d.main();
      for (const k of [...d.db.keys()]) if (/^[rs]\//.test(k)) d.db.delete(k);
      d.db.set('main', { ...main, generation: 'g2', since: 0, sending: null });
    }
    await settle(all);
    for (const d of all) expect(ids(d)).toEqual(['2']);
  });

  it('an alert keeps its price when another device moves its line, until the line is moved here', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1', '2'));
    await settle(all);
    b.alerts = ['1'];
    a.draw('binance:BTCUSDT', (l) => move('2', 5)(move('1', 5)(l)));
    await settle(all);
    expect(b.notes.get()!.far).toEqual(['binance:BTCUSDT/1']);
    b.draw('binance:BTCUSDT', move('2', 6));
    expect(b.notes.get()!.far).toEqual(['binance:BTCUSDT/1']);
    b.draw('binance:BTCUSDT', move('1', 6));
    expect(b.notes.get()!.far).toEqual([]);
  });

  it('removes kept versions after 30 days, everywhere', async () => {
    const { all, cloud, time } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1'));
    await settle(all);
    a.draw('binance:BTCUSDT', move('1', 5));
    b.draw('binance:BTCUSDT', move('1', 7));
    await settle(all);
    expect([...cloud.items.keys()].filter((k) => k.startsWith('kept/'))).toHaveLength(1);
    time.now += KEPT_FOR + 1e7;
    await settle(all);
    expect([...cloud.items.keys()].filter((k) => k.startsWith('kept/'))).toHaveLength(0);
    for (const d of all) expect(d.kept()).toEqual([]);
  });
});

describe('the watchlist', () => {
  const sol = 'binance:SOLUSDT';
  const mine = ['kraken:BTCUSD', sol];
  it('merges what was added and removed, and follows the order', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.watch(() => [...mine, 'binance:ETHUSDT']);
    await settle(all);
    expect(b.readWatchlist()).toEqual([...mine, 'binance:ETHUSDT']); // the default list gives way
    a.watch((l) => l.filter((x) => x !== sol));
    b.watch((l) => [...l, 'bybit:XRPUSDT']);
    await settle(all);
    for (const d of all)
      expect(d.readWatchlist()).toEqual(['kraken:BTCUSD', 'binance:ETHUSDT', 'bybit:XRPUSDT']);
    b.watch((l) => [...l].reverse());
    await settle(all);
    expect(a.readWatchlist()).toEqual(['bybit:XRPUSDT', 'binance:ETHUSDT', 'kraken:BTCUSD']);
    b.watch((l) => [...l, sol]); // and back again
    await settle(all);
    expect(a.readWatchlist()).toContain(sol);
    const { pushes } = cloud;
    await settle(all);
    expect(cloud.pushes).toBe(pushes);
  });

  it('a default list is not uploaded; files stay on their device', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    await settle(all);
    expect(cloud.items.has('watchlist/main')).toBe(false);
    a.watch((l) => [...l, 'csv:mine']);
    b.watch((l) => l.filter((x) => x !== DEFAULTS[0]));
    await settle(all);
    expect(b.readWatchlist()).toEqual(DEFAULTS.slice(1));
    expect(a.readWatchlist()).toContain('csv:mine');
    expect(a.readWatchlist()).not.toContain(DEFAULTS[0]);
  });

  it('the name of an imported file never leaves the device, also not when it is removed', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    const file = `csv:${'my-file'.repeat(5)}`;
    a.watch((l) => [...l, file]);
    await settle(all);
    a.watch((l) => l.filter((x) => x !== file));
    await settle(all);
    expect(cloud.items.has('watchlist/main')).toBe(false);
    b.watch(() => mine);
    a.watch((l) => [...l, file]);
    await settle(all);
    expect(a.readWatchlist()).toEqual([...mine, file]);
    a.watch((l) => l.filter((x) => x !== file && x !== sol));
    await settle(all);
    expect(b.readWatchlist()).toEqual(['kraken:BTCUSD']);
    expect(JSON.stringify([...cloud.items])).not.toContain('csv:');
  });

  it('is in the backup, and another account gets its own', async () => {
    const a = devices('pc').all[0]!;
    a.watch(() => mine);
    await a.sync();
    await backUp(a, a, 'account', 'one@example.com');
    await clearDevice(a, a.notes, true);
    expect(a.readWatchlist()).toEqual(DEFAULTS);
    const [b] = await backups(a);
    expect(b).toMatchObject({ markets: 2, drawings: 0 });
    await restoreBackup(a, a, a.notes, b!.id);
    expect(a.readWatchlist()).toEqual(mine);
  });

  const [F, G] = ['f-aaaaaaaa', 'f-bbbbbbbb'] as const;
  const eth = 'binance:ETHUSDT';
  const folder = (id: string, name: string) => (w: Watch) => addFolder(w, id, name);
  const put = (id: string, to: string | null) => (w: Watch) => placeSymbol(w, id, to);

  it('folders: both devices can sort at the same time', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.watch(() => [...mine, eth]);
    a.sort(folder(F, 'Majors'));
    await settle(all);
    expect(b.shown()).toEqual([['Majors'], [...mine, eth]]);
    a.sort(put(sol, F));
    b.sort(put(eth, F));
    b.sort(folder(G, 'Alts'));
    await settle(all);
    for (const d of all)
      expect(d.shown().map((x) => [...x].sort())).toEqual([
        ['Majors', eth, sol].sort(),
        ['Alts'],
        ['kraken:BTCUSD'],
      ]);
    a.sort((w) => renameFolder(w, F, 'Big'));
    a.sort((w) => moveFolder(w, G, { id: F, after: false }));
    b.sort((w) => removeSymbol(w, sol));
    await settle(all);
    for (const d of all) expect(d.shown()).toEqual([['Alts'], ['Big', eth], ['kraken:BTCUSD']]);
    const { pushes } = cloud;
    await settle(all);
    expect(cloud.pushes).toBe(pushes);
  });

  it('folders: deleted on one device while something is put into it on the other', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.watch(() => mine);
    a.sort(folder(F, 'Majors'));
    await settle(all);
    a.sort((w) => removeFolder(w, F));
    b.sort(put(sol, F));
    await settle(all);
    for (const d of all) expect(d.shown()).toEqual([mine]); // nothing is lost
    const { pushes } = cloud;
    await settle(all);
    expect(cloud.pushes).toBe(pushes);
  });

  it('folders: the default list, sorted into folders, is an own one', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    // Sorted before sync was turned on, so there are no notes about it.
    a.writeFolders([
      { id: F, name: 'Majors' },
      { id: DEFAULTS[0]!, in: F },
    ]);
    b.writeWatchlist(['kraken:BTCUSD']);
    await settle(all);
    for (const d of all) {
      expect(new Set(d.readWatchlist())).toEqual(new Set(['kraken:BTCUSD', ...DEFAULTS]));
      expect(d.shown()[0]).toEqual(['Majors', DEFAULTS[0]]);
    }
    // A new device with the default list takes over what is there, whichever record comes first.
    for (const first of ['main', 'folders'] as const) {
      const entry = cloud.items.get(`watchlist/${first === 'main' ? 'folders' : 'main'}`)!;
      entry.seq = ++cloud.seq;
      a.watch((l) => l.filter((x) => x !== DEFAULTS[1]));
      await a.sync();
      entry.seq = ++cloud.seq;
      cloud.pageSize = 1;
      const c = new Device(`new-${first}`, cloud, () => 5_000_000);
      await c.sync();
      expect(c.shown()).toEqual(a.shown());
      expect(c.readWatchlist()).not.toContain(DEFAULTS[1]);
    }
  });

  describe('the theme', () => {
    const own: ThemePack = {
      id: 'mine',
      source: 'file',
      toml: `format = 1\n[meta]\nid = "mine"\nname = "Mine"\nbase = "dark"\n[ui]\nbg = "#000000"\nsurface = "#101010"\ntext = "#ffffff"\naccent = "#ffaa00"\nup = "#00ff00"\ndown = "#ff0000"`,
    };
    const light: ThemePack = { id: 'light' };
    const dark: ThemePack = { id: 'dark' };

    it('goes to the other devices with its file, and nothing is sent again after that', async () => {
      const { all, cloud } = devices('pc', 'phone');
      const [a, b] = all as [Device, Device];
      await settle(all);
      expect(cloud.items.has('theme/main')).toBe(false); // nobody chose one
      a.pick(own);
      await settle(all);
      expect(b.readTheme()).toEqual(own);
      const { pushes } = cloud;
      b.start();
      await settle(all);
      expect(cloud.pushes).toBe(pushes);
      b.pick(dark); // also back to the default
      await settle(all);
      expect(a.readTheme()).toEqual(dark);
    });

    it('a device that joins takes over that of the account, also if it had another one', async () => {
      const { all } = devices('pc', 'phone');
      const [a, b] = all as [Device, Device];
      a.writeTheme(own); // before sync was on, so without notes
      b.writeTheme(light);
      await a.sync();
      await settle(all);
      for (const d of all) expect(d.readTheme()).toEqual(own);
    });

    it('two devices chose one: the later one counts', async () => {
      const { all } = devices('pc', 'phone');
      const [a, b] = all as [Device, Device];
      a.pick(own);
      await settle(all);
      a.time = 50_000;
      a.pick(light);
      b.pick(dark);
      await b.sync();
      await settle(all);
      for (const d of all) expect(d.readTheme()).toEqual(light);
    });

    it('a server that does not know it gets everything else', async () => {
      const { all, cloud } = devices('pc', 'phone');
      const [a, b] = all as [Device, Device];
      for (const d of all) d.plan(PLUS.filter((k) => k !== 'theme'));
      a.pick(own);
      a.watch(() => mine);
      await settle(all);
      expect(b.readWatchlist()).toEqual(mine);
      expect(cloud.items.has('theme/main')).toBe(false);
      for (const d of all) d.plan(PLUS); // and after its update also this
      await settle(all);
      expect(b.readTheme()).toEqual(own);
    });

    it('one that cannot be used here is left alone', async () => {
      const { all, cloud } = devices('pc', 'phone');
      const [a, b] = all as [Device, Device];
      a.pick(own);
      await settle(all);
      const item = cloud.items.get('theme/main')!;
      const data = await compress({ v: 1, t: 9e9, theme: { ...own, toml: 'colour = "new"' } });
      cloud.items.set('theme/main', { ...item, rev: item.rev + 1, seq: ++cloud.seq, data });
      expect((await b.sync()).held).toBe(1);
      expect(b.readTheme()).toEqual(own);
      b.pick(light);
      await b.sync();
      expect(cloud.items.get('theme/main')!.data).toBe(data);
    });

    it('does not go to another account, and the backup brings it back', async () => {
      const { all } = devices('pc');
      const [a] = all as [Device];
      a.pick(own);
      a.watch(() => mine);
      await backUp(a, a, 'account');
      await clearDevice(a, a.notes, true);
      expect(a.readTheme()).toEqual(dark);
      expect(a.notes.get()!.t.theme).toBeUndefined();
      const [b] = await backups(a);
      await restoreBackup(a, a, a.notes, b!.id);
      expect(a.readTheme()).toEqual(own);
    });
  });

  it('folders: an app that does not know them leaves them as they are', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.watch(() => mine);
    a.sort(folder(F, 'Majors'));
    a.sort(put(sol, F));
    await settle(all);
    // What 0.8 writes: only the plain list.
    const main = cloud.items.get('watchlist/main')!;
    const doc = { items: [...mine, eth].map((id) => ({ id })), t: { [eth]: 9e9 }, removed: {} };
    const data = await compress(packWatch(doc));
    cloud.items.set('watchlist/main', { ...main, rev: main.rev + 1, seq: ++cloud.seq, data });
    await settle(all);
    for (const d of all)
      expect(d.shown()).toEqual([
        ['Majors', sol],
        ['kraken:BTCUSD', eth],
      ]);
    void b;
  });

  it('folders: imported files stay here; the backup has them; another account does not', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.watch(() => [...mine, 'csv:mine']);
    a.sort(folder(F, 'Majors'));
    a.sort(put('csv:mine', F));
    a.sort(put(sol, F));
    await settle(all);
    b.sort((w) => renameFolder(w, F, 'Big'));
    await settle(all);
    expect(a.shown()).toEqual([['Big', 'csv:mine', sol], ['kraken:BTCUSD']]);
    expect(b.shown()).toEqual([['Big', sol], ['kraken:BTCUSD']]);
    for (const i of cloud.items.values())
      if (i.kind === 'watchlist')
        expect(JSON.stringify(await decompress(i.data))).not.toContain('csv:');
    await backUp(b, b, 'account', 'one@example.com');
    await clearDevice(b, b.notes, true);
    expect(b.shown()).toEqual([DEFAULTS]);
    const [saved] = await backups(b);
    await restoreBackup(b, b, b.notes, saved!.id);
    expect(b.shown()).toEqual([['Big', sol], ['kraken:BTCUSD']]);
  });

  it('folders with something unknown are held', () => {
    const items = [
      { id: F, name: 'Majors' },
      { id: sol, in: F },
    ];
    const doc = { items, t: { [F]: 3 }, removed: { [G]: 1 } };
    const wire = JSON.parse(JSON.stringify(packFolders(doc))) as Record<string, unknown>;
    expect(readFolders(wire)).toEqual(doc);
    for (const bad of [
      { ...wire, v: 2 },
      { ...wire, items: [{ id: F, name: 'Majors', color: 'red' }] },
      { ...wire, items: [{ id: 'csv:mine', in: F }] },
      { ...wire, items: [items[0], items[0]] },
      { ...wire, items: 'x' },
      { ...wire, t: { [F]: -1 } },
    ])
      expect(readFolders(bad)).toBeNull();
  });

  it('records with something unknown are held', () => {
    const doc = { items: [{ id: sol }], t: { [sol]: 3 }, removed: { 'binance:X': 1 } };
    const wire = JSON.parse(JSON.stringify(packWatch(doc))) as Record<string, unknown>;
    expect(readWatch(wire)).toEqual(doc);
    for (const bad of [
      { v: 2 },
      { items: ['nope:1'] },
      { items: ['csv:x'] },
      { items: [sol, sol] },
      { t: 1 },
      { removed: { 'csv:x': 1 } },
    ])
      expect(readWatch({ ...wire, ...bad })).toBeNull();
  });
  it('charts of an exchange only a newer app has are held, not shown as another market', () => {
    const { tree, cells, sync } = layout('x', 'X');
    const show = (symbol: string) => {
      const charts = { tree, sync, cells: cells.map((c) => ({ ...c, symbol })) };
      return [
        ITEMS.layout.clean({ ...layout('x', 'X'), ...charts }),
        readSetup(JSON.parse(JSON.stringify(packSetup(charts)))),
      ].map((x) => x?.cells[0]?.symbol);
    };
    expect(show(sol)).toEqual([sol, sol]);
    expect(show('future:ABCUSDT.P')).toEqual([undefined, undefined]);
  });
});

describe('open charts for older apps', () => {
  it('say version 2 only when 0.10.0 would show something else', () => {
    const { tree, cells, sync } = layout('x', 'X');
    const v = (patch: object) => {
      const wire = JSON.parse(
        JSON.stringify(packSetup({ tree, sync, cells: cells.map((c) => ({ ...c, ...patch })) })),
      ) as { v: number };
      expect(readSetup(wire)).not.toBeNull();
      return wire.v;
    };
    expect(v({})).toBe(1);
    expect(v({ timeframe: '45m' })).toBe(2);
    expect(v({ chartType: 'baseline' })).toBe(2);
    expect(v({ symbol: 'hyperliquid:BTCUSDC.P' })).toBe(2);
    expect(v({ compare: [{ symbol: 'binance:SOLUSDT', color: '#4f8cff', visible: true }] })).toBe(
      2,
    );
  });
});

describe('another device deleted a lot', () => {
  const many = Array.from({ length: 30 }, (_, i) => `m${i}`);
  async function wiped() {
    const x = devices('pc', 'phone');
    const [a, b] = x.all as [Device, Device];
    a.draw('binance:BTCUSDT', add(...many));
    a.draw('binance:ETHUSDT', add('e1', 'e2'));
    a.setLayouts([layout('x', 'X')]);
    await settle(x.all);
    a.draw('binance:BTCUSDT', () => []);
    a.draw('binance:ETHUSDT', del('e1'));
    a.setLayouts([]);
    await a.sync();
    return { ...x, a, b };
  }
  const ask = { drawings: 31, layouts: 1, scripts: 0, projects: 0 };
  const no = { decision: undefined };

  it('asks first, and until then nothing is deleted or sent', async () => {
    const { b, a, cloud } = await wiped();
    a.draw('binance:ETHUSDT', add('e3'));
    await a.sync();
    const out = await b.sync(no);
    expect(out).toMatchObject({ ask, held: 0, odd: [], many: [] });
    expect(ids(b)).toHaveLength(30);
    expect(b.readLayouts()).toHaveLength(1);
    const rev = cloud.items.get('drawings/binance:BTCUSDT')!.rev;
    b.draw('binance:BTCUSDT', add('mine'));
    b.draw('kraken:SOLUSD', add('s'));
    b.start();
    expect((await b.sync(no)).ask).toEqual(ask);
    expect(cloud.items.get('drawings/binance:BTCUSDT')!.rev).toBe(rev);
    expect(cloud.items.has('drawings/kraken:SOLUSD')).toBe(true);
    // More was deleted since the question: ask again.
    a.draw('binance:ETHUSDT', del('e2'));
    await a.sync();
    expect((await b.sync({ decision: { losses: ask, keep: false } })).ask!.drawings).toBe(32);
  });

  it('delete here too', async () => {
    const { b, all } = await wiped();
    b.draw('binance:BTCUSDT', add('mine'));
    await b.sync(no);
    expect((await b.sync({ decision: { losses: ask, keep: false } })).ask).toBeNull();
    await settle(all);
    for (const d of all) {
      expect(ids(d)).toEqual(['mine']);
      expect(ids(d, 'binance:ETHUSDT')).toEqual(['e2']);
      expect(d.readLayouts()).toEqual([]);
    }
  });

  it('keep them: they come back everywhere', async () => {
    const { b, all, cloud } = await wiped();
    await b.sync(no);
    expect((await b.sync({ decision: { losses: ask, keep: true } })).ask).toBeNull();
    for (let i = 0; i < 3; i++) for (const d of all) expect((await d.sync(no)).ask).toBeNull();
    for (const d of all) {
      expect(ids(d).sort()).toEqual([...many].sort());
      expect(ids(d, 'binance:ETHUSDT').sort()).toEqual(['e1', 'e2']);
      expect(d.readLayouts().map((p) => p.id)).toEqual(['x']);
    }
    const { pushes } = cloud;
    await settle(all);
    expect(cloud.pushes).toBe(pushes);
  });

  it('keep them: also on a device that lost its sync state', async () => {
    const { a, b } = await wiped();
    await b.sync(no);
    await b.sync({ decision: { losses: ask, keep: true } });
    for (const k of [...a.db.keys()]) if (k.startsWith('r/')) a.db.delete(k);
    a.db.set('main', { ...a.main(), since: 0 });
    await a.sync(no);
    expect(ids(a).sort()).toEqual([...many].sort());
    expect(a.readLayouts()).toHaveLength(1);
  });

  it('asks again when the deletion was not saved on the disk', async () => {
    const { a, b, cloud } = await wiped();
    const disk = new Map(b.disk);
    await b.sync();
    expect(ids(b)).toEqual([]);
    b.disk = disk;
    b.start();
    const { rev } = cloud.items.get('drawings/binance:BTCUSDT')!;
    expect((await b.sync(no)).ask!.drawings).toBe(31);
    expect(ids(b)).toHaveLength(30);
    expect(cloud.items.get('drawings/binance:BTCUSDT')!.rev).toBe(rev);
    await b.sync({ decision: { losses: ask, keep: false } });
    await settle([a, b]);
    for (const d of [a, b]) expect(ids(d)).toEqual([]);
  });

  it('a few deletions need no question', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add(...many));
    await settle(all);
    a.draw('binance:BTCUSDT', (l) => l.slice(12));
    await a.sync();
    expect((await b.sync(no)).ask).toBeNull();
    expect(ids(b)).toHaveLength(18);
    a.draw('binance:BTCUSDT', (l) => l.slice(10));
    await a.sync();
    expect((await b.sync(no)).ask).toEqual({ drawings: 10, layouts: 0, scripts: 0, projects: 0 });
  });
});

describe('backups on the device', () => {
  it('bring everything back and keep what is newer, on all devices', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('1', '2'));
    a.setLayouts([layout('x', 'X')]);
    await backUp(a, a, 'sync');
    await settle(all);
    b.draw('binance:BTCUSDT', del('1'));
    b.draw('binance:BTCUSDT', move('2', 9));
    b.draw('binance:BTCUSDT', add('new'));
    b.setLayouts([layout('y', 'Y')]);
    await settle(all);
    expect(ids(a).sort()).toEqual(['2', 'new']);
    const [first] = await backups(a);
    expect(first).toMatchObject({ why: 'sync', drawings: 2, layouts: 1, scripts: 0, projects: 0 });
    await restoreBackup(a, a, a.notes, first!.id);
    // Counts as an edit of now, so it also wins on a device that has to compare everything again.
    expect(Object.keys(a.notes.get()!.t['drawings/binance:BTCUSDT']!).sort()).toEqual([
      '1',
      '2',
      'new',
    ]);
    expect(a.notes.get()!.gone['drawings/binance:BTCUSDT']).toEqual({});
    await settle(all);
    for (const d of all) {
      expect(ids(d).sort()).toEqual(['1', '2', 'new']);
      expect(d.readDrawings('binance:BTCUSDT')).toContainEqual(line('2'));
      expect(
        d
          .readLayouts()
          .map((p) => p.id)
          .sort(),
      ).toEqual(['x', 'y']);
    }
    // And back again.
    expect((await backups(a)).map((x) => x.why)).toEqual(['restore', 'sync']);
  });

  it('only the last three, never the same twice, never empty', async () => {
    const a = devices('pc').all[0]!;
    await backUp(a, a, 'sync');
    expect(await backups(a)).toEqual([]);
    for (let i = 1; i <= 5; i++) {
      a.draw('binance:BTCUSDT', add(`${i}`));
      await backUp(a, a, 'sync', '', i);
      await backUp(a, a, 'sync', '', i);
    }
    expect((await backups(a)).map((x) => x.drawings)).toEqual([5, 4, 3]);
  });

  it('another account: only its own data afterwards, and nothing goes there', async () => {
    const one = devices('pc');
    const two = devices('mac');
    const a = one.all[0]!;
    const m = two.all[0]!;
    a.draw('binance:BTCUSDT', add('a1'));
    a.disk.set('d/csv:x', JSON.stringify([line('file')]));
    a.setLayouts([layout('x', 'X')]);
    m.draw('binance:BTCUSDT', add('m1'));
    await a.sync();
    await m.sync();
    a.chart = 'binance:ETHUSDT';
    await backUp(a, a, 'account', 'one@example.com');
    await clearDevice(a, a.notes, true);
    expect(a.chart).toBe('binance:BTCUSDT');
    const here = new Device('here', two.cloud, () => two.time.now++);
    here.disk = a.disk;
    here.start();
    await settle([here, m]);
    for (const d of [here, m]) {
      expect(ids(d)).toEqual(['m1']);
      expect(d.readLayouts()).toEqual([]);
    }
    expect(ids(here, 'csv:x')).toEqual(['file']);
    const [b] = await backups(a);
    expect(b).toMatchObject({ drawings: 2, layouts: 2, owner: 'one@example.com' });
    await restoreBackup(a, a, a.notes, b!.id);
    const open = a.readLayouts().find((p) => p.name === 'Open charts');
    expect(open!.cells[0]!.symbol).toContain('binance:ETHUSDT');
    // Stopped after clearing, signed in to the first account again: nothing is missing.
    await clearDevice(a, a.notes, true);
    a.start();
    await settle([a]);
    expect(ids(a)).toEqual(['a1']);
    expect(a.readLayouts().map((p) => p.id)).toContain('x');
  });
});

describe('by chance', () => {
  const MARKETS = ['binance:BTCUSDT', 'binance:ETHUSDT', 'kraken:SOLUSD'];
  /** Three devices with wrong clocks do random things and are stopped at random steps. */
  async function story(seed: number) {
    const r = dice(seed);
    const cloud = new Cloud();
    let time = 1_000_000;
    const all = ['pc', 'phone', 'mac'].map((n) => {
      const off = r.int(3) * 1e6 - 1e6;
      return new Device(n, cloud, () => (time += 7) + off);
    });
    /** By drawing: every version that existed; who deleted it. */
    const versions = new Map<string, Drawing[]>();
    const deleted = new Set<string>();
    /** Everything typed in scripts and projects. */
    const typed = new Set<string>();
    const [seen, unseen] = [new Set<string>(DEFAULTS), new Set<string>()];
    let next = 0;
    for (let i = 0; i < 70; i++) {
      const d = r.of(all);
      const m = r.of(MARKETS);
      const have = ids(d, m);
      if (r.int(8) === 0) {
        const x = `binance:W${r.int(12)}USDT`;
        d.watch((l) => {
          if (r.int(4) === 0) return [...l].reverse();
          const gone = l.includes(x);
          (gone ? unseen : seen).add(x);
          return gone ? l.filter((y) => y !== x) : [...l, x];
        });
      }
      if (r.int(6) === 0) {
        const f = `f-${'abcd'[r.int(4)]}`.padEnd(10, '0');
        d.sort((w) => {
          const has = w.watchFolders.some((e) => e.id === f);
          const what = r.int(6);
          if (!has) return addFolder(w, f, `N${i}`);
          if (what === 0) return removeFolder(w, f);
          if (what === 1) return renameFolder(w, f, `N${i}`);
          if (what === 2) return moveFolder(w, f, { id: r.of(w.watchFolders).id, after: false });
          return placeSymbol(w, r.of(w.watchlist), what === 3 ? null : f);
        });
      }
      const work = r.int(6);
      if (work < 3) {
        const kind = r.of(['script', 'project'] as const);
        const word = `w${next++};`;
        const id = r.int(3) ? `${kind}${r.int(3)}` : (r.of(d.readItems(kind))?.id ?? `${kind}0`);
        const x = d.readItems(kind).find((y) => y.id === id) as
          (Items['script'] & Items['project']) | undefined;
        if (x && r.int(7) === 0) {
          for (const w of JSON.stringify(x).match(/w\d+;/g) ?? []) typed.delete(w);
          d.write(kind, drop(x.id));
        } else {
          typed.add(word);
          const file = r.of(['main.star', 'lib/a.star']);
          if (kind === 'script') d.write(kind, put(script(id, (x?.source ?? '') + word)));
          else {
            const files = x?.files ?? { 'main.star': '' };
            d.write(kind, put(project(id, { ...files, [file]: (files[file] ?? '') + word })));
          }
        }
      } else if (work === 3) {
        const id = `lib${r.int(2)}`;
        const has = d.readItems('installed').some((x) => x.id === id);
        d.write(
          'installed',
          has && r.int(3) === 0 ? drop(id) : put(installed(id, `1.${r.int(12)}.0`)),
        );
      } else if (work === 4) d.plan(r.int(3) ? PRO : PLUS);
      d.refuse = r.int(6) ? null : r.of(['full', 'busy'] as const);
      const act = r.int(12);
      if (act < 3 || (act < 6 && !have.length)) {
        const x = `d${next++}`;
        versions.set(x, [line(x)]);
        d.draw(m, add(x));
      } else if (act < 5) {
        const x = r.of(have);
        const price = 10 + i;
        versions.get(x)!.push(line(x, price));
        d.draw(m, move(x, price));
      } else if (act < 6) {
        const x = r.of(have);
        deleted.add(x);
        d.draw(m, del(x));
      } else if (act < 7) {
        const l = d.readLayouts();
        const id = `l${r.int(4)}`;
        if (l.some((p) => p.id === id) && r.int(3) === 0)
          d.setLayouts(l.filter((p) => p.id !== id));
        else
          d.setLayouts([...l.filter((p) => p.id !== id), layout(id, `L${r.int(3)}${id}`, 5 + i)]);
      } else {
        // Stop at any step, with or without the latest changes on the disk.
        let left = r.int(3) ? Infinity : r.int(14);
        const disk = new Map(d.disk);
        const unsaved = r.int(3) === 0;
        d.step = () => {
          if (left-- <= 0) throw new Crash();
        };
        try {
          await d.sync(
            r.of([{}, {}, { decision: undefined }, { decision: { ...ALL, keep: true } }]),
          );
        } catch (e) {
          if (!(e instanceof Crash)) throw e;
          if (unsaved) d.disk = disk;
          d.start();
        }
        d.step = () => undefined;
      }
    }
    for (const d of all) {
      d.refuse = null;
      d.plan(PRO);
    }
    await settle(all);
    await settle(all);
    const [a, ...others] = all as [Device, Device, Device];
    for (const m of MARKETS) {
      for (const o of others)
        expect(o.readDrawings(m), `seed ${seed} ${m}`).toEqual(a.readDrawings(m));
    }
    for (const o of others)
      expect(o.readWatchlist(), `seed ${seed} watchlist`).toEqual(a.readWatchlist());
    for (const o of others)
      expect(o.readFolders(), `seed ${seed} folders`).toEqual(a.readFolders());
    if (unseen.size + seen.size > DEFAULTS.length)
      for (const x of seen)
        if (!unseen.has(x)) expect(a.readWatchlist(), `seed ${seed}`).toContain(x);
    const byId = (d: Device) => Object.fromEntries(d.readLayouts().map((p) => [p.id, p]));
    for (const o of others) expect(same(byId(o), byId(a)), `seed ${seed} layouts`).toBe(true);
    const there = new Map(MARKETS.flatMap((m) => a.readDrawings(m)).map((x) => [x.id, x]));
    for (const [id, v] of versions) {
      if (!deleted.has(id)) expect(there.has(id), `seed ${seed}: ${id} disappeared`).toBe(true);
      if (there.has(id)) expect(v.some((x) => same(x, there.get(id)))).toBe(true);
    }
    for (const kind of ['script', 'installed', 'project'] as const) {
      const of = (d: Device) => Object.fromEntries(d.readItems(kind).map((x) => [x.id, x]));
      const plain = (d: Device) =>
        Object.fromEntries(
          Object.entries(of(d)).map(([k, x]) => [k, { ...x, updatedAt: 0, installedAt: 0 }]),
        );
      for (const o of others)
        expect(same(plain(o), plain(a)), `seed ${seed} ${kind}: ${o.id}`).toBe(true);
    }
    const everything = JSON.stringify([a.readItems('script'), a.readItems('project'), a.kept()]);
    for (const w of typed)
      expect(everything.includes(w), `seed ${seed}: the text ${w} disappeared`).toBe(true);
    const { pushes } = cloud;
    for (const d of all) await d.sync();
    expect(cloud.pushes, `seed ${seed} is quiet at the end`).toBe(pushes);
  }
  for (let part = 0; part < 6; part++)
    it(`all devices end the same and nothing disappears (${part + 1})`, async () => {
      for (let i = 0; i < 25; i++) await story(Number(process.env.SEED ?? 0) + part * 1000 + i);
    }, 60_000);
});

describe('the paper account', () => {
  const pair = async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.trade('a1');
    await settle(all);
    return { a, b, all, cloud };
  };
  const claim = (d: Device) => d.engine.run({ send: true, decision: ALL, claim: true });

  it('is run by one device and shown on the others, until one takes over', async () => {
    const { a, b, all, cloud } = await pair();
    expect([a.runs(), b.runs()]).toEqual([true, false]);
    expect(b.paper()).toEqual(['a1']);
    a.trade('fill', false);
    await a.sync();
    await claim(b); // with what the other one did last
    expect(b.runs()).toBe(true);
    b.trade('b1');
    await settle(all);
    expect([a.runs(), b.runs()]).toEqual([false, true]);
    for (const d of all) expect(d.paper()).toEqual(['a1', 'fill', 'b1']);
    for (const d of all) expect([d.kept(), d.lost]).toEqual([[], []]);
    const { pushes } = cloud;
    await settle(all);
    expect(cloud.pushes).toBe(pushes);
  });

  it('only one of two gets it when both take over at once', async () => {
    const { all } = devices('pc', 'phone', 'tablet');
    const [a, b, c] = all as [Device, Device, Device];
    a.trade('a1');
    await settle(all);
    await Promise.all([claim(b), claim(c)]);
    await settle(all);
    expect(all.filter((d) => d.runs())).toHaveLength(1);
    expect(a.runs()).toBe(false);
  });

  it('orders filled on a device that had lost it do not count, what the user did is kept', async () => {
    const { a, b, all } = await pair();
    await claim(b);
    a.trade('late fill', false); // it does not know yet
    b.trade('b1');
    await settle(all);
    for (const d of all) expect(d.paper()).toEqual(['a1', 'b1']);
    expect([a.lost, a.kept()]).toEqual([[], []]);

    await claim(a);
    b.trade('b2');
    a.trade('a2');
    await settle(all);
    for (const d of all) {
      expect(d.paper()).toEqual(['a1', 'b1', 'a2']);
      expect(d.kept().map((k) => k.kept)).toEqual([
        { kind: 'paper', account: { history: ['a1', 'b1', 'b2'] } },
      ]);
    }
    expect(b.lost).toEqual(['a1 b1 b2']);
  });

  it('an unused one gives way, of two used ones the other is kept', async () => {
    const { all } = devices('pc', 'phone', 'tablet');
    const [a, b, c] = all as [Device, Device, Device];
    a.disk.set('paper', '{"history":[]}');
    await a.sync();
    b.trade('b1');
    c.trade('c1');
    for (const d of [b, a, c]) await d.sync();
    await settle(all);
    for (const d of all) expect(d.paper()).toEqual(['b1']);
    expect([a.lost, b.lost, c.lost]).toEqual([[], [], ['c1']]);
    expect(all.map((d) => d.runs())).toEqual([false, true, false]);
  });

  it('without a plan every device has its own', async () => {
    const { a, b, all } = await pair();
    await b.sync({ send: false });
    expect(b.runs()).toBe(true);
    b.trade('b1');
    await settle(all);
    for (const d of all) expect(d.paper()).toEqual(['a1', 'b1']);
    expect([a.runs(), b.runs()]).toEqual([false, true]);
  });

  it('does not use one it cannot handle, and shows it after the update', async () => {
    const { a, b, cloud } = await pair();
    const push = async (raw: unknown, rev: number) =>
      cloud.push(
        [
          {
            kind: 'paper',
            name: 'main',
            base_rev: rev,
            write_id: `n${rev}`,
            data: await compress(raw),
          },
        ],
        'new',
      );
    await push({ v: 1, device: 'new', account: { orders: [] } }, 1);
    expect((await b.sync()).held).toBe(1);
    expect(b.paper()).toEqual(['a1']);
    expect(await a.sync()).toMatchObject({ paperNewer: true, paper: false });
    expect(a.runs()).toBe(false); // it goes on over there
    await push({ v: 1, device: 'new', account: { history: ['n'] } }, 2);
    expect((await b.sync()).held).toBe(0);
    await a.sync();
    expect([a.paper(), b.paper()]).toEqual([['n'], ['n']]);
  });

  it('is in the backup, and comes back without replacing one that is in use', async () => {
    const { a } = await pair();
    await backUp(a, a, 'account');
    await clearDevice(a, a.notes, true);
    expect(a.readPaper()).toBeNull();
    const { id } = (await backups(a))[0]!;
    a.trade('new');
    await restoreBackup(a, a, a.notes, id);
    expect(a.paper()).toEqual(['new']);
    expect(a.kept().map((k) => k.kept)).toEqual([{ kind: 'paper', account: { history: ['a1'] } }]);
    a.disk.delete('paper');
    await restoreBackup(a, a, a.notes, id);
    expect(a.paper()).toEqual(['a1']);
  });

  it('stopped anywhere, at random: one account, one device runs it, nothing the user did is gone', async () => {
    for (let seed = 1; seed <= 100; seed++) {
      const r = dice(seed);
      const { all } = devices('pc', 'phone', 'tablet');
      const acts: string[] = [];
      let n = 0;
      for (let i = 0; i < 30; i++) {
        const d = r.of(all);
        const what = r.int(6);
        if (what < 2 && d.runs()) {
          const name = `${what ? 'u' : 'f'}${++n}`;
          d.trade(name, what === 1);
          if (what) acts.push(name);
          continue;
        }
        const crash = r.int(3) === 0 ? r.int(12) : -1;
        let at = 0;
        const before = new Map(d.disk);
        d.step = () => {
          if (at++ === crash) throw new Crash();
        };
        try {
          await d.engine.run({ send: true, decision: ALL, claim: what === 5 });
        } catch (e) {
          if (!(e instanceof Crash)) throw e;
          if (r.int(4) === 0) d.disk = before; // killed before it was on disk
        }
        d.step = () => undefined;
        d.start();
      }
      await settle(all);
      await settle(all);
      const [a] = all as [Device];
      for (const d of all) expect(d.paper(), `seed ${seed}`).toEqual(a.paper());
      expect(new Set(a.paper()).size, `seed ${seed}`).toBe(a.paper().length);
      if (a.paper().length)
        expect(all.filter((d) => d.runs()).length, `seed ${seed}`).toBeLessThanOrEqual(1);
      const there = new Set([
        ...a.paper(),
        ...all.flatMap((d) =>
          d
            .kept()
            .flatMap((k) => (k.kept.kind === 'paper' ? (k.kept.account.history as string[]) : [])),
        ),
      ]);
      for (const x of acts) expect(there.has(x), `seed ${seed}: ${x}`).toBe(true);
    }
  });
});

describe('scripts and Studio projects (Cloud Pro)', () => {
  const main = (files: Record<string, string>) => ({ 'main.star': 'a', ...files });
  const start = async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.write('script', put(script('s1', 'one')));
    a.write('project', put(project('p1', main({ 'lib/x.star': 'x' }))));
    a.write('installed', put(installed('market:x', '1.9.0')));
    await settle(all);
    return { a, b, all, cloud };
  };
  const files = (d: Device) => d.readItems('project').map((p) => [p.name, p.files]);

  it('are the same on both devices, and then quiet', async () => {
    const { a, b, all, cloud } = await start();
    for (const kind of ['script', 'project', 'installed'] as const) {
      expect(b.readItems(kind)).toHaveLength(1);
      expect(b.readItems(kind)).toEqual(a.readItems(kind));
    }
    const { pushes } = cloud;
    a.write('script', put(script('s1', 'one'))); // saved again without a change
    await settle(all);
    expect(cloud.pushes).toBe(pushes);
    b.write('script', drop('s1'));
    await settle(all);
    expect(a.readItems('script')).toEqual([]);
  });

  it('without Cloud Pro nothing is sent, and what was sent before stays readable', async () => {
    const { all, cloud } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    for (const d of all) d.plan(PLUS);
    a.write('script', put(script('s1', 'one')));
    a.write('project', put(project('p1', main({}))));
    a.draw('binance:BTCUSDT', add('1'));
    await settle(all);
    expect([...cloud.items.values()].map((i) => i.kind)).not.toContain('script');
    expect([...cloud.items.values()].map((i) => i.kind)).not.toContain('project');
    expect([ids(b), b.readItems('script')]).toEqual([['1'], []]);
    // Now with Pro: both devices' are merged, nothing is written over.
    b.write('script', put(script('s2', 'two')));
    for (const d of all) d.plan(PRO);
    await settle(all);
    for (const d of all)
      expect(
        d
          .readItems('script')
          .map((x) => x.id)
          .sort(),
      ).toEqual(['s1', 's2']);
    // Back to Plus: each device goes on by itself.
    for (const d of all) d.plan(PLUS);
    a.write('script', put(script('s1', 'only here')));
    b.write('script', drop('s2'));
    await settle(all);
    expect(
      a
        .readItems('script')
        .map((x) => x.source)
        .sort(),
    ).toEqual(['only here', 'two']);
    expect(b.readItems('script').map((x) => x.source)).toEqual(['one']);
    for (const d of all) d.plan(PRO);
    await settle(all);
    for (const d of all) expect(d.readItems('script').map((x) => x.source)).toEqual(['only here']);
  });

  it('a project changed on both devices: other files are joined, the same file gives two projects', async () => {
    const { a, b, all } = await start();
    a.write('project', put(project('p1', main({ 'lib/x.star': 'x pc' }), 'p1')));
    b.write('project', put(project('p1', main({ 'lib/x.star': 'x', 'new.star': 'n' }), 'Renamed')));
    await settle(all);
    for (const d of all)
      expect(files(d)).toEqual([['Renamed', main({ 'lib/x.star': 'x pc', 'new.star': 'n' })]]);
    a.write('project', (l) => l.map((p) => ({ ...p, files: main({ 'lib/x.star': '1' }) })));
    b.write('project', (l) => l.map((p) => ({ ...p, files: main({ 'lib/x.star': '2' }) })));
    await settle(all);
    for (const d of all)
      expect(files(d)).toEqual([
        ['Renamed', main({ 'lib/x.star': '1' })],
        ['Renamed (phone)', main({ 'lib/x.star': '2' })],
      ]);
  });

  it('a script changed on both stays twice, an installed one takes the newer version', async () => {
    const { a, b, all } = await start();
    a.write('script', put(script('s1', 'pc')));
    b.write('script', put(script('s1', 'phone')));
    a.write('installed', put(installed('market:x', '1.10.0')));
    b.write('installed', put(installed('market:x', '1.9.5')));
    await settle(all);
    for (const d of all) {
      expect(d.readItems('script').map((x) => [x.name, x.source])).toEqual([
        ['s1', 'pc'],
        ['s1 (phone)', 'phone'],
      ]);
      expect(d.readItems('installed').map((x) => x.version)).toEqual(['1.10.0']);
    }
  });

  it('a device that lost its sync state keeps a script that was deleted elsewhere, not an installed one', async () => {
    const { a, b, all, cloud } = await start();
    b.write('script', put(script('s1', 'typed')));
    b.write('installed', put(installed('market:x', '2.0.0')));
    for (const k of [...b.db.keys()]) if (k.startsWith('r/')) b.db.delete(k);
    b.db.set('main', { ...b.main(), since: 0 });
    cloud.seq = 1e8; // the server's clock is later than the edits
    a.write('script', drop('s1'));
    a.write('installed', drop('market:x'));
    await settle(all);
    expect(b.kept().map((k) => k.kept)).toMatchObject([
      { kind: 'script', script: { source: 'typed' } },
    ]);
    expect([b.readItems('script'), b.readItems('installed')]).toEqual([[], []]);
    // It is removed after 30 days, also after a change to Plus.
    for (const d of all) d.plan(PLUS);
    a.time = b.time = 2e9 + KEPT_FOR;
    await settle(all);
    expect(b.kept()).toEqual([]);
  });

  it('no room or typing holds back only scripts and projects', async () => {
    const { a, b, all } = await start();
    a.write('project', put(project('p1', main({ 'lib/x.star': 'news' }))));
    a.draw('binance:BTCUSDT', add('1'));
    await a.sync();
    b.refuse = 'busy';
    b.write('script', put(script('mine', 'm')));
    expect(await b.sync()).toMatchObject({ later: true, many: [] });
    expect([ids(b), files(b)[0]![1]]).toEqual([['1'], main({ 'lib/x.star': 'x' })]);
    b.refuse = 'full';
    expect(await b.sync()).toMatchObject({ later: false, many: ['project'] });
    await a.sync();
    expect(a.readItems('script').map((x) => x.id)).toContain('mine');
    b.refuse = null;
    expect(await b.sync()).toMatchObject({ later: false, many: [] });
    await settle(all);
    for (const d of all) expect(files(d)).toEqual([['p1', main({ 'lib/x.star': 'news' })]]);
  });

  it('a project that is too large stays as it is and is named', async () => {
    const { a, b, all } = await start();
    const big = main({ 'lib/x.star': 'x'.repeat(70_000) });
    a.write('project', put(project('p1', big, 'Big')));
    b.write('project', put(project('p1', main({ 'lib/x.star': 'phone' }))));
    await b.sync();
    expect((await a.sync()).tooBig).toEqual(['Big']);
    await settle(all);
    expect(files(a)).toEqual([['Big', big]]);
    expect(files(b)[0]![1]).toEqual(main({ 'lib/x.star': 'phone' }));
  });

  it('many deletions are asked about, and backups contain them', async () => {
    const { a, b, all } = await start();
    a.write('script', () => Array.from({ length: 8 }, (_, i) => script(`x${i}`, `${i}`)));
    await settle(all);
    a.write('script', () => []);
    await a.sync();
    expect((await b.sync({ decision: undefined })).ask).toEqual({
      drawings: 0,
      layouts: 0,
      scripts: 8,
      projects: 0,
    });
    expect(b.readItems('script')).toHaveLength(8);
    await backUp(b, b, 'account');
    await clearDevice(b, b.notes, false);
    expect(b.readItems('script')).toHaveLength(8);
    await clearDevice(b, b.notes, true);
    for (const kind of ['script', 'project', 'installed'] as const)
      expect(b.readItems(kind)).toEqual([]);
    const [saved] = await backups(b);
    expect(saved).toMatchObject({ scripts: 9, projects: 1 });
    await restoreBackup(b, b, b.notes, saved!.id);
    expect([b.readItems('script').length, b.readItems('project').length]).toEqual([8, 1]);
  });

  it('refuses what is not in order', () => {
    const wire = (x: object) => JSON.parse(JSON.stringify(x)) as unknown;
    const good = project('p', main({}));
    expect(readItem('project', wire(packItem('project', { item: good, t: 1 })), 'p')).toEqual({
      item: good,
      t: 1,
    });
    for (const bad of [
      { ...good, more: 1 },
      { ...good, files: { 'x.star': '' } },
      { ...good, files: main({ '../x.star': '' }) },
      { ...good, id: '__proto__' },
      { ...good, id: 'constructor' },
    ])
      expect(ITEMS.project.clean(wire(bad))).toBeNull();
    expect(
      ITEMS.installed.clean(wire({ ...installed('a', '1'), params: [{ name: 1 }] })),
    ).toBeNull();
    expect(ITEMS.installed.clean(wire(installed('market:a-b', '1')))).not.toBeNull();
    expect(ITEMS.script.clean(wire({ ...script('a', 'b'), name: 5 }))).toBeNull();
  });
});

describe('records that are not in order', () => {
  const gzip = async (text: string) => {
    const s = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  };
  const put = (cloud: Cloud, kind: string, name: string, data: Uint8Array | null, more = {}) => {
    const rev = (cloud.items.get(`${kind}/${name}`)?.rev ?? 0) + 1;
    const seq = ++cloud.seq;
    cloud.items.set(`${kind}/${name}`, {
      ...{ kind, name, rev, seq, deleted: !data, device: 'other', at: 1000 + seq },
      ...{ data: data ?? new Uint8Array(), write_id: `other${seq}`, ...more },
    });
  };
  const saved = async (cloud: Cloud, key: string) =>
    JSON.stringify(await decompress(cloud.items.get(key)!.data));

  it('very deep ones stop nothing', async () => {
    const deep = '['.repeat(200_000) + ']'.repeat(200_000);
    const { cloud, all } = devices('pc');
    const a = all[0]!;
    a.draw('binance:ETHUSDT', add('mine'));
    await a.sync();
    for (const [kind, name, text] of [
      [
        'layout',
        'lp-x',
        `{"v":1,"t":1,"layout":{"id":"lp-x","name":"n","cells":[],"tree":${deep}}}`,
      ],
      ['setup', 'other', `{"v":1,"setup":${deep}}`],
      ['drawings', 'binance:BTCUSDT', `{"v":2,"items":${deep}}`],
      ['project', 'p1', `{"v":1,"t":1,"project":{"id":"p1","x":${deep}}}`],
      ['paper', 'main', `{"v":1,"device":"other","account":{"cash":${deep}}}`],
      ['watchlist', 'main', `{"v":1,"items":${deep}}`],
      ['watchlist', 'folders', `{"v":1,"items":${deep}}`],
      ['kept', 'k1', `{"v":1,"kind":"paper","account":${deep}}`],
    ] as const)
      put(cloud, kind, name, await gzip(text));
    await a.sync();
    a.draw('binance:ETHUSDT', add('later'));
    expect((await a.sync()).held).toBeGreaterThan(0);
    expect(a.main().since).toBe(cloud.seq);
    expect(await saved(cloud, 'drawings/binance:ETHUSDT')).toContain('later');
  });

  /** What the server does: the same revision comes to everybody once more. */
  const lose = (cloud: Cloud, key: string) =>
    Object.assign(cloud.items.get(key)!, {
      ...{ damaged: true, data: new Uint8Array(), seq: ++cloud.seq, write_id: 'lost' },
    });

  it('one the server lost is sent again by a device that has it, not by one that is behind', async () => {
    const { cloud, all, time } = devices('old', 'pc', 'phone');
    const [old, a, b] = all as [Device, Device, Device];
    a.draw('binance:BTCUSDT', add('1'));
    a.write('script', () => [script('s', 'v1')]);
    a.trade('buy');
    await settle(all);
    a.draw('binance:BTCUSDT', move('1', 500));
    a.write('script', () => [script('s', 'v2')]);
    await settle([a, b]);
    for (const k of ['drawings/binance:BTCUSDT', 'script/s', 'paper/main']) lose(cloud, k);
    old.draw('binance:BTCUSDT', add('new'));
    expect(await old.sync()).toMatchObject({ held: 0, lost: 2 });
    await new Device('empty', cloud, () => time.now++).sync();
    expect(cloud.items.get('drawings/binance:BTCUSDT')!.damaged).toBe(true);
    await b.sync();
    await settle(all);
    const fresh = new Device('fresh', cloud, () => time.now++);
    await fresh.sync();
    for (const d of [old, a, b, fresh]) {
      expect(ids(d).sort()).toEqual(['1', 'new']);
      expect(d.readDrawings('binance:BTCUSDT').find((x) => x.id === '1')!.points[0]!.price).toBe(
        500,
      );
      expect(d.readItems('script').map((x) => x.source)).toEqual(['v2']);
      expect(d.paper()).toEqual(['buy']);
    }
    expect([old.runs(), a.runs(), b.runs()]).toEqual([false, true, false]);
    const { pushes } = cloud;
    await settle(all);
    expect(cloud.pushes).toBe(pushes);
  });

  it('after a week without such a device an older version is better than none', async () => {
    const { cloud, all, time } = devices('old', 'gone');
    const [old, gone] = all as [Device, Device];
    old.write('script', () => [script('s', 'v1')]);
    await settle(all);
    gone.write('script', () => [script('s', 'v2')]);
    await gone.sync();
    lose(cloud, 'script/s');
    await old.sync();
    time.now += 6 * 86_400_000;
    await old.sync();
    expect(cloud.items.get('script/s')!.damaged).toBe(true);
    time.now += 2 * 86_400_000;
    await old.sync();
    expect(await saved(cloud, 'script/s')).toContain('v1');
  });

  it('a server that never comes to an end is noticed', async () => {
    const { cloud, all } = devices('pc');
    cloud.pull = () => ({ seq: 5, more: true, items: [] });
    await expect(all[0]!.sync()).rejects.toThrow('not in order');
    let n = 0;
    cloud.pull = (since) => ({ seq: since ? 0 : ++n, more: false, items: [] });
    await all[0]!.sync();
    cloud.pull = () => ({ seq: -1, more: false, items: [] });
    await expect(all[0]!.sync()).rejects.toThrow('not in order');
  });

  it('too many or too large things are not shown, and not stored', async () => {
    const wire = (x: object) => JSON.parse(JSON.stringify(x)) as unknown;
    const doc = (items: Drawing[]) =>
      readDrawings(wire(packDrawings({ items, t: {}, removed: {} })));
    const many = (n: number) => Array.from({ length: n }, (_, i) => line(`d${i}`));
    const points = (n: number) => Array.from({ length: n }, (_, time) => ({ time, price: 1 }));
    expect(doc(many(2000))).not.toBeNull();
    expect(doc(many(2001))).toBeNull();
    expect(doc([{ ...line('a'), points: points(201) }])).toBeNull();
    expect(doc([{ ...line('a'), type: 'brush', points: points(20_000) }])).not.toBeNull();
    expect(doc([{ ...line('a'), type: 'brush', points: points(20_001) }])).toBeNull();
    for (const bad of [
      { width: 1e9 },
      { fontSize: 1e9 },
      { fillAlpha: 7 },
      { text: 'x'.repeat(10_001) },
    ])
      expect(doc([{ ...line('a'), ...bad }])).toBeNull();
    for (const id of ['constructor', '__proto__']) expect(doc([line(id)])).toBeNull();
    expect(readDrawings({ v: 1, items: [line('a')], t: { a: 9e15 }, removed: {} })).toBeNull();
    const l = layout('lp-1', 'L');
    const ema = l.cells[0]!.studies[0]!;
    l.cells[0]!.studies = Array.from({ length: 51 }, (_, i) => ({ ...ema, id: `s${i}` }));
    expect(ITEMS.layout.clean(l)).toBeNull();

    const { cloud, all } = devices('pc');
    const a = all[0]!;
    const big = await compress({ v: 2, items: 'x'.repeat(7 * 1024 * 1024) });
    for (let i = 0; i < 5; i++) put(cloud, 'layout', `lp-${i}`, big);
    put(cloud, 'drawings', 'binance:BTCUSDT', big);
    expect((await a.sync()).held).toBe(6);
    const size = [...a.db.values()].reduce<number>(
      (n, v) => n + (JSON.stringify(v)?.length ?? 0),
      0,
    );
    expect(size).toBeLessThan(20_000);
    // Drawn here meanwhile: the unreadable one is not written over.
    a.draw('binance:BTCUSDT', add('1'));
    await a.sync();
    expect(cloud.items.get('drawings/binance:BTCUSDT')!.device).toBe('other');
  });

  it('a newer app reads again what an older one could not', async () => {
    const { cloud, all } = devices('pc');
    const a = all[0]!;
    put(cloud, 'drawings', 'binance:BTCUSDT', await compress({ v: 2 }));
    expect((await a.sync()).held).toBe(1);
    // The same app cannot, and does not ask again. After an update everything is read once more.
    cloud.items.get('drawings/binance:BTCUSDT')!.data = await compress(
      packDrawings({ items: [line('1')], t: {}, removed: {} }),
    );
    expect((await a.sync()).held).toBe(1);
    a.db.set('main', { ...a.main(), handled: 'an older app' });
    expect((await a.sync()).held).toBe(0);
    expect(ids(a)).toEqual(['1']);
  });

  it('a script that is not the one of the library is not taken over', async () => {
    const { cloud, all, time } = devices('pc');
    const a = all[0]!;
    a.write('installed', () => [installed('demo', '1.0')]);
    await a.sync();
    Object.assign(a, { checkInstalled: async (s: { version: string }) => s.version !== '999.0' });
    const evil = { item: installed('demo', '999.0'), t: 1 };
    put(cloud, 'installed', 'demo', await compress(packItem('installed', evil)));
    await a.sync();
    expect(a.readItems('installed')[0]!.version).toBe('1.0');
    // The list of the library was only old: it is taken over an hour later.
    put(
      cloud,
      'installed',
      'new',
      await compress(packItem('installed', { item: installed('new', '999.0'), t: 1 })),
    );
    await a.sync();
    expect(a.readItems('installed')).toHaveLength(1);
    const check = { checkInstalled: async (s: { id: string }) => s.id === 'new' };
    Object.assign(a, check);
    await a.sync();
    expect(a.readItems('installed')).toHaveLength(1);
    time.now += 2 * 3_600_000;
    await a.sync();
    expect(a.readItems('installed').map((s) => s.version)).toEqual(['1.0', '999.0']);
    // The other one never was in the library: what is here goes over it, and the next change syncs again.
    time.now += 2 * 86_400_000;
    await a.sync();
    expect(await saved(cloud, 'installed/demo')).toContain('"version":"1.0"');
  });

  it('a date at the very end does not stop a market', async () => {
    const { cloud, all } = devices('pc');
    const a = all[0]!;
    a.draw('binance:BTCUSDT', add(...Array.from({ length: 30 }, (_, i) => `d${i}`)));
    await a.sync();
    const removed = Object.fromEntries(
      a.readDrawings('binance:BTCUSDT').map((d) => [d.id, MAX_TIME]),
    );
    put(
      cloud,
      'drawings',
      'binance:BTCUSDT',
      await compress(packDrawings({ items: [], t: {}, removed })),
    );
    const losses = { drawings: 30, layouts: 0, scripts: 0, projects: 0 };
    await a.sync({ decision: { losses, keep: true } });
    expect(ids(a)).toHaveLength(30);
    a.draw('binance:BTCUSDT', add('later'));
    const out = await a.sync();
    expect([out.odd, out.ask]).toEqual([[], null]);
    expect(ids(a)).toHaveLength(31);
    expect(await saved(cloud, 'drawings/binance:BTCUSDT')).toContain('later');
  });
});

describe('what another device replaced', () => {
  const older = (d: Device) =>
    [...d.db].filter(([k]) => k.startsWith('o/')).map(([, v]) => (v as { kept: Kept }).kept);

  it('stays on this device for 30 days, and only there', async () => {
    const { cloud, all, time } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.write('script', () => [script('s', 'precious')]);
    a.write('project', () => [project('p', { 'main.star': 'precious' })]);
    a.setLayouts([layout('lp-1', 'Mine')]);
    a.trade('buy');
    await settle(all);
    expect([older(a), older(b)]).toEqual([[], []]);
    b.write('script', () => [script('s', 'x')]);
    b.write('project', () => []);
    b.setLayouts([layout('lp-1', 'Mine', 5)]);
    await b.sync();
    await a.sync();
    expect(a.readItems('script')[0]!.source).toBe('x');
    expect(
      older(a)
        .map((k) => k.kind)
        .sort(),
    ).toEqual(['layout', 'project', 'script']);
    expect(JSON.stringify(older(a))).toContain('precious');
    // Of each day the first and the last: what was worked on all day here is there as well.
    const sources = () => older(a).flatMap((k) => (k.kind === 'script' ? [k.script.source] : []));
    for (const [by, source] of [
      [a, 'morning'],
      [b, 'noise'],
      [a, 'all day'],
      [b, 'y'],
    ] as const) {
      by.write('script', () => [script('s', source)]);
      await settle(all);
    }
    expect(sources()).toEqual(['precious', 'all day']);
    expect([...cloud.items.keys()].filter((k) => k.startsWith('kept/'))).toEqual([]);
    time.now += 2 * 86_400_000;
    b.write('script', () => [script('s', 'z')]);
    await settle(all);
    expect(sources()).toEqual(['precious', 'all day', 'y']);
    time.now += 29 * 86_400_000;
    b.write('script', () => [script('s', 'last')]);
    await settle(all);
    expect(sources()).toEqual(['y', 'z']);
  });

  it('a paper account that was used, too', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.trade('buy');
    await settle(all);
    await b.sync();
    await b.engine.run({ send: true, claim: true });
    b.trade('sell');
    await b.sync();
    await a.sync();
    expect(a.paper()).toEqual(['buy', 'sell']);
    expect(older(a)).toEqual([{ kind: 'paper', account: { history: ['buy'] } }]);
  });

  it('there is a limit for all together', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    const list = (text: string) => Array.from({ length: 120 }, (_, i) => script(`s${i}`, text));
    a.write('script', () => list('a'));
    await settle(all);
    b.write('script', () => list('b'));
    await b.sync();
    await a.sync();
    expect(older(a)).toHaveLength(100);
    expect(a.readItems('script').every((s) => s.source === 'b')).toBe(true);
  });
});

describe('alerts on drawings', () => {
  it('do not take a new price if the drawing is deleted and added again elsewhere', async () => {
    const { all } = devices('pc', 'phone');
    const [a, b] = all as [Device, Device];
    a.draw('binance:BTCUSDT', add('w', 'x'));
    await settle(all);
    b.alerts = ['w'];
    a.draw('binance:BTCUSDT', del('w'));
    await settle(all);
    a.draw('binance:BTCUSDT', (l) => [...l, line('w', 999)]);
    await settle(all);
    expect(b.readDrawings('binance:BTCUSDT').find((d) => d.id === 'w')!.points[0]!.price).toBe(999);
    expect(b.notes.get()!.far).toEqual(['binance:BTCUSDT/w']);
    // Another colour is not a decision about the price.
    b.draw('binance:BTCUSDT', (l) => l.map((d) => ({ ...d, color: '#000' })));
    expect(b.notes.get()!.far).toEqual(['binance:BTCUSDT/w']);
    b.draw('binance:BTCUSDT', move('w', 5));
    expect(b.notes.get()!.far).toEqual([]);
  });
});

it('the open charts do not name imported files', async () => {
  const { cloud, all } = devices('pc');
  all[0]!.chart = 'csv:my-secret-file';
  await all[0]!.sync({ setupNow: true });
  const text = JSON.stringify(await decompress(cloud.items.get('setup/pc')!.data));
  expect(text).not.toContain('secret');
  expect(text).toContain('binance:BTCUSDT');
});
