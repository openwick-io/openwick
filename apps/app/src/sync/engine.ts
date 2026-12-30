import type { Drawing } from '@openwick/chart';
import {
  DEFAULT_WATCHLIST,
  legacyStorageSymbol,
  migrateSymbolList,
  normalizeSymbolId,
} from '../data';
import type { LayoutPreset } from '../state/workspace';
import { compress, decompress } from './codec';
import { nameFrom, same } from './json';
import {
  mergeList,
  mergeLayout,
  sameList,
  sameLayout,
  type DrawingsDoc,
  type LayoutDoc,
  type WatchDoc,
} from './merge';
import { drawingsRec, NO_NOTES, type LocalNotes, type Notes } from './notes';
import {
  cleanPreset,
  packDrawings,
  packKept,
  packLayout,
  packPaper,
  packSetup,
  canSync,
  packWatch,
  readDrawings,
  readKept,
  readLayout,
  readPaper,
  readWatch,
  isUnusedPaper,
  parsePaper,
  type Kept,
  type PaperAccount,
  type PaperDoc,
  type Setup,
} from './records';

/**
 * Account sync, one round: finish what was being sent, fetch news, merge, send. It may be interrupted between any two steps:
 * - What this device and the server last had in common (the base) moves only after the merged data was saved here.
 * - A version that loses is stored before the merge is applied.
 * - What is sent is stored first and sent again unchanged until there is an answer.
 * Reading, merging and applying happen without waiting in between, so an edit can never fall into the gap.
 */
export interface Host {
  /** The user is drawing or dragging: do not touch the charts now. */
  busy(): boolean;
  /** Markets that have drawings on this device. */
  markets(): string[];
  readDrawings(market: string): Drawing[];
  /** Saves and shows them. False when there is no room. */
  writeDrawings(market: string, items: Drawing[]): boolean;
  readLayouts(): LayoutPreset[];
  writeLayouts(list: LayoutPreset[]): boolean;
  readWatchlist(): string[];
  writeWatchlist(list: string[]): boolean;
  /** The paper trading account as it is stored, or null. */
  readPaper(): string | null;
  /** Replaces it, unless it is not `before` any more. Null removes it. No order is filled in between. */
  swapPaper(before: string | null, next: string | null): Promise<'done' | 'changed' | 'full'>;
  /** False: this app cannot handle this account. Throws when that cannot be said now. */
  checkPaper(account: PaperAccount): Promise<boolean>;
  /** The one of this device was replaced, although the user had traded with it. `device`: which one goes on. */
  paperLost?(account: PaperAccount, device: string): void;
  /** Another device runs the paper account now, or this one does again. */
  paperMoved?(): void;
  setup(): Setup;
  /** Opens the charts a new installation starts with. */
  resetSetup(): boolean;
  /** Drawings of this market that an alert follows. */
  watched(market: string): string[];
  /** Other devices deleted a lot and the user has to decide; null: decided. */
  ask?(l: Losses | null): void;
  /** Another device moved such a drawing; the alert was left as it is. */
  alertLeft?(market: string): void;
}

export interface Item {
  kind: string;
  name: string;
  rev: number;
  seq: number;
  deleted: boolean;
  device: string;
  at: number;
  data: Uint8Array;
}
export interface Sending {
  kind: string;
  name: string;
  base_rev: number;
  write_id: string;
  /** null: delete. */
  data: Uint8Array | null;
}
export type Answer = { status: 'saved' | 'conflict' | 'full' | 'not_yours'; rev?: number };
export interface Server {
  pull(generation: string, since: number): Promise<{ seq: number; more: boolean; items: Item[] }>;
  push(generation: string, items: Sending[]): Promise<Answer[]>;
}

/** Saves all changes together or none. `undefined` deletes. */
export interface Store {
  load(): Promise<Map<string, unknown>>;
  save(changes: Map<string, unknown>): Promise<void>;
}

export interface Main {
  user: string;
  email: string;
  device: string;
  deviceName: string;
  generation: string;
  /** What the plan allows. */
  kinds: string[];
  since: number;
  /** The kinds this version of the app understood when it read up to `since`. */
  handled: string;
  mark: number;
  setupAt: number;
  sending: (Sending & { doc: unknown })[] | null;
}
/** `acts`: Notes.paper.acts when both sides were the same. Only on this device. */
type PaperBase = PaperDoc & { acts?: number };
/** What is known about a record on the server. */
interface Entry {
  rev: number;
  doc: unknown;
  /** This device cannot be sure that it had `doc`: merge as if for the first time. */
  unsure?: boolean;
  /** Not shown on this device (newer app, no room), and never written over. */
  held?: { rev: number; raw: unknown; at: number };
}
export interface KeptEntry {
  kept: Kept;
  at: number;
  rev: number;
}
export interface SetupEntry {
  device: string;
  raw: unknown;
  at: number;
}

export class Busy extends Error {}
export class StorageFull extends Error {}

const HANDLED = 'drawings,kept,layout,paper,setup,watchlist:1';
export const MAX_LAYOUTS = 50;
/** As many as the app keeps (sanitizeWorkspace). */
export const MAX_WATCHED = 500;
const MAX_RECORD = 1024 * 1024;
const MAX_PUSH = 1.9 * 1024 * 1024;
const MAX_ITEMS = 100;
const SETUP_EVERY = 60_000;
export const KEPT_FOR = 30 * 86_400_000;

const entryKey = (kind: string, name: string) => `r/${kind}/${name}`;
/** Names of markets are part of a storage key, so only real ones. Imported files exist only on this device. */
export function isSyncedMarket(name: string): boolean {
  const id = normalizeSymbolId(name);
  return !!id && !id.startsWith('csv:') && legacyStorageSymbol(id) === name;
}

/** Nobody touched it yet: such a list is not uploaded, and gives way to the one of the account. */
export const isDefaultWatchlist = (list: readonly string[]): boolean =>
  same(list, migrateSymbolList(DEFAULT_WATCHLIST));

export interface Outcome {
  /** Records that are larger than the server takes. */
  tooBig: string[];
  /** The account has no room left. */
  full: boolean;
  /** Records another version of the app has to show. */
  held: number;
  /** Markets with drawings on this device that cannot be synced. */
  odd: string[];
  /** This device has no room for more layouts. */
  many: boolean;
  /** Other devices deleted so much that the user has to decide first. Nothing of it was applied yet. */
  ask: Losses | null;
  /** The paper account of this device was replaced by the one of the server. */
  paper: boolean;
  /** The paper account on the server needs a newer app. */
  paperNewer: boolean;
}
/** How many things of this device other devices deleted. */
export interface Losses {
  drawings: number;
  layouts: number;
}
/** What the user decided about `losses`: delete them here too, or keep them (and bring them back everywhere). */
export interface Decision {
  losses: Losses;
  keep: boolean;
}
/** More than 20 at once, or more than half of what is here. */
const isMuch = (l: Losses, here: Losses): boolean =>
  l.drawings + l.layouts > 20 ||
  (here.drawings >= 5 && l.drawings > here.drawings / 2) ||
  (here.layouts >= 5 && l.layouts > here.layouts / 2);

const nothing = (): Outcome => ({
  tooBig: [],
  full: false,
  held: 0,
  odd: [],
  many: false,
  ask: null,
  paper: false,
  paperNewer: false,
});

export class Engine {
  private data = new Map<string, unknown>();
  private changes = new Map<string, unknown>();
  /** Refused in this run, so not tried again before the next one. */
  private readonly skip = new Set<string>();
  private out: Outcome = nothing();

  /** Whether deletions may be applied now, or are collected in `waiting` (record → how many). */
  /** This device may send. If not (no plan), its paper account is its own. */
  private sends = true;
  private paperOdd = false;
  private deletions: 'collect' | 'apply' | 'keep' = 'collect';
  private readonly waiting = new Map<string, number>();

  constructor(
    private readonly store: Store,
    private readonly server: Server,
    private readonly host: Host,
    private readonly notes: LocalNotes,
    private readonly now: () => number = Date.now,
    private readonly random: () => string = () => crypto.randomUUID().replace(/-/g, ''),
  ) {}

  // ---- stored state
  private get main(): Main {
    return this.data.get('main') as Main;
  }
  private put(key: string, value: unknown): void {
    this.changes.set(key, value);
    if (value === undefined) this.data.delete(key);
    else this.data.set(key, value);
  }
  private setMain(patch: Partial<Main>): void {
    this.put('main', { ...this.main, ...patch });
  }
  private async commit(): Promise<void> {
    if (!this.changes.size) return;
    const c = this.changes;
    this.changes = new Map();
    await this.store.save(c);
  }
  private entry(kind: string, name: string): Entry | undefined {
    return this.data.get(entryKey(kind, name)) as Entry | undefined;
  }
  private names(kind: string): string[] {
    const p = `r/${kind}/`;
    return [...this.data.keys()].filter((k) => k.startsWith(p)).map((k) => k.slice(p.length));
  }
  private myNotes(): Notes {
    return this.notes.get() ?? NO_NOTES;
  }

  /** `claim`: this device wants to run the paper account from now on. It does as soon as the server has accepted that. */
  async run(opts: {
    send: boolean;
    setupNow?: boolean;
    claim?: boolean;
    decision?: Decision;
  }): Promise<Outcome> {
    this.sends = opts.send;
    this.data = await this.store.load();
    this.changes = new Map();
    this.out = nothing();
    this.skip.clear();
    if (!this.main) return this.out;
    if (this.myNotes().mark < this.main.mark) {
      // The system stopped the app before the last changes were on disk, or the data was cleared.
      for (const kind of ['drawings', 'layout', 'watchlist', 'paper'])
        for (const name of this.names(kind))
          this.put(entryKey(kind, name), { ...this.entry(kind, name), unsure: true });
      await this.commit();
      this.saveNotes({ ...this.myNotes(), mark: this.main.mark });
    }
    if (this.main.handled !== HANDLED) this.setMain({ since: 0, handled: HANDLED });
    if (this.main.sending) await this.send();
    for (let round = 0; round < 20; round++) {
      await this.pull();
      await this.mergeAll(opts.decision);
      this.out.odd = [];
      if (!opts.send || !(await this.collect(opts)) || !(await this.send())) break;
    }
    // Why something is held back: made with a newer version, or something on this device.
    for (const m of this.names('drawings')) {
      if (this.waiting.has(entryKey('drawings', m))) continue;
      const h = this.entry('drawings', m)?.held;
      if (!h) continue;
      if (h.raw !== null && !readDrawings(h.raw)) this.out.held++;
      else if (!this.out.odd.includes(m)) this.out.odd.push(m);
    }
    for (const id of this.names('layout')) {
      if (this.waiting.has(entryKey('layout', id))) continue;
      const h = this.entry('layout', id)?.held;
      if (!h) continue;
      if (h.raw !== null && !readLayout(h.raw, id)) this.out.held++;
      else this.out.many = true;
    }
    if (this.entry('watchlist', 'main')?.held) this.out.held++;
    if (this.entry('paper', 'main')?.held && this.paperOdd) {
      this.out.held++;
      this.out.paperNewer = true;
    }
    return this.out;
  }

  private saveNotes(n: Notes): void {
    if (!this.notes.set(n)) throw new StorageFull();
  }

  // ---- receiving
  private async pull(): Promise<void> {
    this.deletions = 'collect';
    for (;;) {
      const page = await this.server.pull(this.main.generation, this.main.since);
      if (page.seq < this.main.since) {
        // The server went back to an older state: compare everything again. Deletions are in the notes.
        this.forgetServer();
        await this.commit();
        continue;
      }
      const layouts = new Map<string, { raw: unknown; rev: number; at: number }>();
      for (const i of page.items) {
        if ((this.entry(i.kind, i.name)?.rev ?? 0) >= i.rev) continue; // sent by this device
        const raw = i.deleted ? null : await decompress(i.data).catch(() => undefined);
        if (i.kind === 'drawings') await this.mergeDrawings(i.name, { raw, rev: i.rev, at: i.at });
        else if (i.kind === 'layout') layouts.set(i.name, { raw, rev: i.rev, at: i.at });
        else if (i.kind === 'watchlist' && i.name === 'main')
          this.mergeWatchlist({ raw, rev: i.rev, at: i.at });
        else if (i.kind === 'paper' && i.name === 'main')
          await this.mergePaper({ raw, rev: i.rev, at: i.at });
        else if (i.kind === 'setup') {
          this.put(entryKey('setup', i.name), { rev: i.rev, doc: null });
          this.put(`s/${i.name}`, i.deleted ? undefined : { device: i.name, raw, at: i.at });
        } else if (i.kind === 'kept') {
          const kept = readKept(raw);
          if (kept) this.put(`k/${i.name}`, { kept, at: i.at, rev: i.rev } satisfies KeptEntry);
        }
      }
      if (layouts.size) await this.mergeLayouts(layouts);
      const last = page.items.at(-1);
      this.setMain({ since: page.more && last ? last.seq : page.seq });
      await this.commit();
      if (!page.more) return;
    }
  }

  forgetServer(): void {
    for (const k of [...this.data.keys()]) if (/^[rs]\//.test(k)) this.put(k, undefined);
    this.setMain({ since: 0, sending: null });
  }

  /** Also without news: finds what was lost here, and applies what had to wait. */
  private async mergeAll(decision?: Decision): Promise<void> {
    const n = this.myNotes();
    const markets = new Set([
      ...this.host.markets(),
      ...this.names('drawings'),
      ...Object.keys(n.gone)
        .filter((k) => k.startsWith('drawings/'))
        .map((k) => k.slice(9)),
    ]);
    const merge = async () => {
      this.waiting.clear();
      for (const m of markets) if (isSyncedMarket(m)) await this.mergeDrawings(m, null);
      await this.mergeLayouts(new Map());
    };
    this.mergeWatchlist(null);
    await this.mergePaper(null);
    this.deletions = 'collect';
    await merge();
    this.out.ask = null;
    if (this.waiting.size) {
      const losses = this.losses();
      const known =
        decision &&
        losses.drawings <= decision.losses.drawings &&
        losses.layouts <= decision.losses.layouts;
      if (known || !isMuch(losses, this.here())) {
        this.deletions = known && decision.keep ? 'keep' : 'apply';
        await merge();
      } else this.out.ask = losses;
    }
    await this.commit();
  }
  private losses(): Losses {
    const l = { drawings: 0, layouts: 0 };
    for (const [k, n] of this.waiting) l[k.startsWith('r/layout/') ? 'layouts' : 'drawings'] += n;
    return l;
  }
  private here(): Losses {
    const markets = this.host.markets().filter(isSyncedMarket);
    return {
      drawings: markets.reduce((n, m) => n + this.host.readDrawings(m).length, 0),
      layouts: this.host.readLayouts().length,
    };
  }

  /** Versions that would be lost and are not stored yet. */
  private unkept(list: Kept[]): [string, Kept][] {
    return list
      .map((kept): [string, Kept] => [`k/${nameFrom(kept)}`, kept])
      .filter(([k]) => !this.data.has(k));
  }
  private async keep(list: [string, Kept][]): Promise<void> {
    for (const [k, kept] of list) this.put(k, { kept, at: this.now(), rev: 0 } satisfies KeptEntry);
    await this.commit();
  }
  /** Goes up with everything that is applied or sent, here and in the sync state. */
  private nextMark(): number {
    const mark = Math.max(this.myNotes().mark, this.main.mark) + 1;
    this.setMain({ mark });
    return mark;
  }

  private localDrawings(market: string): DrawingsDoc {
    const n = this.myNotes();
    const rec = drawingsRec(market);
    const items = JSON.parse(JSON.stringify(this.host.readDrawings(market))) as Drawing[];
    const here = new Set(items.map((d) => d.id));
    const only = (m: Record<string, number> | undefined, keep: (id: string) => boolean) =>
      Object.fromEntries(Object.entries(m ?? {}).filter(([id]) => keep(id)));
    return {
      items,
      t: only(n.t[rec], (id) => here.has(id)),
      removed: only(n.gone[rec], (id) => !here.has(id)),
    };
  }

  private async mergeDrawings(
    market: string,
    news: { raw: unknown; rev: number; at: number } | null,
  ): Promise<void> {
    const key = entryKey('drawings', market);
    for (;;) {
      const e = this.entry('drawings', market);
      const from = news ?? e?.held;
      let theirs = (e?.doc ?? null) as DrawingsDoc | null;
      let rev = e?.rev ?? 0;
      if (from && from.raw !== null) {
        const doc = isSyncedMarket(market) ? readDrawings(from.raw) : null;
        if (!doc) {
          this.put(key, { rev, doc: null, ...e, held: from });
          return;
        }
        theirs = doc;
      }
      if (from) rev = from.rev;
      const base = e?.unsure ? null : ((e?.doc ?? null) as DrawingsDoc | null);
      const mine = this.localDrawings(market);
      if (!readDrawings(packDrawings(mine))) {
        // Drawings here that a record cannot hold: this market does not sync, and nothing of it is touched.
        if (from) this.put(key, { rev: 0, doc: null, ...e, held: from });
        return;
      }
      const { doc, lost } = mergeList(base, mine, theirs);
      const left = new Set(doc.items.map((d) => d.id));
      const dropped = mine.items.filter((d) => !left.has(d.id));
      if (dropped.length && this.deletions === 'collect') {
        this.waiting.set(key, dropped.length);
        if (from) this.put(key, { rev: 0, doc: null, ...e, held: from });
        return;
      }
      const back = this.deletions === 'keep' ? dropped : [];
      for (const d of back) {
        doc.items.push(d);
        doc.t[d.id] = Math.max(this.now(), (doc.removed[d.id] ?? 0) + 1);
        delete doc.removed[d.id];
      }
      const fresh = this.unkept(lost.map((drawing) => ({ kind: 'drawing', market, drawing })));
      if (fresh.length) {
        await this.keep(fresh);
        continue; // the user may have changed something meanwhile
      }
      if (back.length || !sameList(mine, doc)) this.applyDrawings(market, mine, doc);
      if (from || e?.unsure) this.put(key, { rev, doc: theirs } satisfies Entry);
      return;
    }
  }

  private applyDrawings(market: string, mine: DrawingsDoc, doc: DrawingsDoc): void {
    if (this.host.busy()) throw new Busy();
    const n = this.myNotes();
    const rec = drawingsRec(market);
    const old = new Map(mine.items.map((d) => [d.id, d]));
    const moved = new Set(
      doc.items.filter((d) => old.has(d.id) && !same(old.get(d.id), d)).map((d) => d.id),
    );
    const far = this.host.watched(market).filter((id) => moved.has(id));
    // First the notes: a crash in between then looks like a loss, and that is repaired. The other way round it could look like an edit.
    this.saveNotes({
      ...n,
      mark: this.nextMark(),
      t: { ...n.t, [rec]: doc.t },
      gone: { ...n.gone, [rec]: doc.removed },
      far: [...new Set([...n.far, ...far.map((id) => `${market}/${id}`)])],
    });
    if (!same(mine.items, doc.items) && !this.host.writeDrawings(market, doc.items)) {
      this.notes.set(n);
      throw new StorageFull();
    }
    if (far.length) this.host.alertLeft?.(market);
  }

  private localWatchlist(untouched: boolean): WatchDoc {
    const n = this.myNotes();
    const list = this.host.readWatchlist().filter(canSync);
    const here = new Set(list);
    const only = (o: Record<string, number> | undefined, present: boolean) =>
      Object.entries(o ?? {}).filter(([id]) => canSync(id) && here.has(id) === present);
    const [t, removed] = [only(n.t.watchlist, true), only(n.gone.watchlist, false)];
    // Edited at least once on this device: then it is the user's, even if it looks like the default again.
    const mine = !untouched || !isDefaultWatchlist(list) || t.length > 0 || removed.length > 0;
    return {
      items: mine ? list.map((id) => ({ id })) : [],
      t: Object.fromEntries(t),
      removed: Object.fromEntries(removed),
    };
  }

  private mergeWatchlist(news: { raw: unknown; rev: number; at: number } | null): void {
    const key = entryKey('watchlist', 'main');
    const e = this.entry('watchlist', 'main');
    const from = news ?? e?.held;
    const known = (e?.doc ?? null) as WatchDoc | null;
    const theirs = from ? readWatch(from.raw) : known;
    if (from && !theirs) return this.put(key, { rev: 0, doc: null, ...e, held: from });
    const mine = this.localWatchlist(!known);
    const { doc } = mergeList(e?.unsure ? null : known, mine, theirs);
    for (const { id } of doc.items.splice(MAX_WATCHED)) {
      delete doc.t[id];
      doc.removed[id] = this.now();
    }
    if (!sameList(mine, doc)) {
      const n = this.myNotes();
      this.saveNotes({
        ...n,
        mark: this.nextMark(),
        t: { ...n.t, watchlist: doc.t },
        gone: { ...n.gone, watchlist: doc.removed },
      });
      const files = this.host.readWatchlist().filter((x) => !canSync(x));
      if (!this.host.writeWatchlist([...doc.items.map((x) => x.id), ...files])) {
        this.notes.set(n);
        throw new StorageFull();
      }
    }
    if (from || e?.unsure) this.put(key, { rev: from?.rev ?? e!.rev, doc: theirs } satisfies Entry);
  }

  /**
   * Two paper accounts cannot be added up, so one device runs it and the others show it. If two changed it anyway, the one on
   * the server goes on. That of this device is kept if the user had traded with it: orders that were only filled here are
   * filled there as well.
   */
  private async mergePaper(news: { raw: unknown; rev: number; at: number } | null): Promise<void> {
    const key = entryKey('paper', 'main');
    const e = this.entry('paper', 'main');
    const from = news ?? e?.held;
    const known = (e?.doc ?? null) as PaperBase | null;
    let theirs = known;
    if (from) {
      theirs = from.raw === null ? null : readPaper(from.raw);
      this.paperOdd = false;
      const good = theirs && (await this.host.checkPaper(theirs.account).catch(() => null));
      if (from.raw !== null && !good) {
        this.paperOdd = good !== null || !theirs;
        // It goes on with a newer app. Filling orders here as well would only make a second account.
        const n = this.myNotes();
        if (this.sends && this.paperOdd && !n.paper.away)
          this.saveNotes({ ...n, paper: { ...n.paper, away: theirs?.device ?? 'newer' } });
        return this.put(key, { rev: 0, doc: null, ...e, held: from });
      }
    }
    const me = this.main.device;
    for (;;) {
      const raw = this.host.readPaper();
      const mine = parsePaper(raw);
      const { paper } = this.myNotes();
      const base = e?.unsure ? null : known;
      let lost = false;
      let take = false;
      if (theirs && (!mine || same(mine, theirs.account))) take = true;
      else if (theirs && mine && !base) {
        // The server may have gone back to an older state while this device ran the account.
        const ran = theirs.device === me && !paper.away && !e?.unsure;
        take = !ran && (isUnusedPaper(mine) || !isUnusedPaper(theirs.account));
        lost = take && !isUnusedPaper(mine);
      } else if (theirs && base) {
        const moved = !same(theirs.account, base.account) || theirs.device !== base.device;
        take = same(mine, base.account) || moved;
        lost = take && !same(mine, base.account) && paper.acts !== base.acts;
      }
      if (theirs && take) {
        const equal = same(mine, theirs.account);
        const fresh = lost && mine ? this.unkept([{ kind: 'paper', account: mine }]) : [];
        if (fresh.length) {
          await this.keep(fresh);
          continue; // an order may have been filled meanwhile
        }
        if (!equal && this.host.busy()) throw new Busy();
        const away = this.sends && theirs.device !== me ? theirs.device : null;
        // Stops filling orders here before anything else.
        if (!equal || away !== paper.away) {
          const n = this.myNotes();
          this.saveNotes({ ...n, mark: this.nextMark(), paper: { ...n.paper, away } });
        }
        if (!equal) {
          const done = await this.host.swapPaper(raw, JSON.stringify(theirs.account));
          if (done === 'changed') continue;
          if (done === 'full') throw new StorageFull();
          this.out.paper = true;
        }
        const { acts } = this.myNotes().paper;
        if (from || !e || e.unsure || known?.acts !== acts)
          this.put(key, { rev: from?.rev ?? e!.rev, doc: { ...theirs, acts } } satisfies Entry);
        if (lost && mine && !e?.unsure) this.host.paperLost?.(mine, theirs.device);
        return;
      }
      if (paper.away) {
        const n = this.myNotes();
        this.saveNotes({ ...n, mark: this.nextMark(), paper: { ...n.paper, away: null } });
      }
      if (from || e?.unsure) {
        const doc = theirs && { ...theirs, acts: known?.acts };
        this.put(key, { rev: from?.rev ?? e!.rev, doc } satisfies Entry);
      }
      return;
    }
  }

  private async mergeLayouts(
    news: Map<string, { raw: unknown; rev: number; at: number }>,
  ): Promise<void> {
    for (;;) {
      const n = this.myNotes();
      const before = this.host.readLayouts();
      let list = [...before];
      const t = { ...n.t.layout };
      const gone = { ...n.gone.layout };
      const lost: LayoutPreset[] = [];
      const entries: [string, Entry][] = [];
      const names = new Set([
        ...news.keys(),
        ...this.names('layout'),
        ...before.map((p) => p.id),
        ...Object.keys(gone),
      ]);
      for (const id of names) {
        const e = this.entry('layout', id);
        const from = news.get(id) ?? e?.held;
        let theirs = (e?.doc ?? null) as LayoutDoc | null;
        if (from) {
          const doc = from.raw === null ? { gone: from.at } : readLayout(from.raw, id);
          const there = list.some((p) => p.id === id);
          if (!doc || ('layout' in doc && !there && list.length >= MAX_LAYOUTS)) {
            entries.push([id, { rev: 0, doc: null, ...e, held: from }]);
            continue;
          }
          theirs = doc;
        }
        const at = list.findIndex((p) => p.id === id);
        const clean = at < 0 ? null : cleanPreset(list[at]);
        const mine: LayoutDoc | null = clean
          ? { layout: clean, t: t[id] ?? 0 }
          : gone[id] !== undefined
            ? { gone: gone[id] }
            : null;
        const base = e?.unsure ? null : ((e?.doc ?? null) as LayoutDoc | null);
        const m = mergeLayout(base, mine, theirs);
        if (m.lost) lost.push(m.lost);
        if (m.doc && !sameLayout(m.doc, mine)) {
          if ('gone' in m.doc && at >= 0 && this.deletions === 'collect') {
            this.waiting.set(entryKey('layout', id), 1);
            if (from) entries.push([id, { rev: 0, doc: null, ...e, held: from }]);
            continue;
          }
          if ('gone' in m.doc && at >= 0 && this.deletions === 'keep') {
            t[id] = Math.max(this.now(), m.doc.gone + 1);
            delete gone[id];
          } else if ('gone' in m.doc) {
            list = list.filter((p) => p.id !== id);
            gone[id] = m.doc.gone;
            delete t[id];
          } else {
            const layout = m.doc.layout;
            list = at < 0 ? [...list, layout] : list.map((p, i) => (i === at ? layout : p));
            t[id] = m.doc.t;
            delete gone[id];
          }
        }
        if (m.both) {
          const copy = `lp-${nameFrom(id, m.both)}`;
          if (!list.some((p) => p.id === copy) && gone[copy] === undefined) {
            const name = `${m.both.name.slice(0, 30)} (${this.main.deviceName})`.slice(0, 60);
            if (list.length < MAX_LAYOUTS) {
              list = [...list, { ...m.both, id: copy, name }];
              t[copy] = this.now();
            } else lost.push(m.both);
          }
        }
        if (from || e?.unsure) entries.push([id, { rev: from?.rev ?? e!.rev, doc: theirs }]);
      }
      // Saving a layout writes over the one with the same name, so names must differ. The same choice on every device.
      const byName = new Map<string, string>();
      for (const p of [...list].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        let name = p.name;
        for (let i = 2; byName.has(name.toLowerCase()); i++) name = `${p.name.slice(0, 55)} ${i}`;
        byName.set(name.toLowerCase(), p.id);
        if (name !== p.name) {
          list = list.map((x) => (x.id === p.id ? { ...x, name } : x));
          t[p.id] = Math.max(this.now(), (t[p.id] ?? 0) + 1);
        }
      }
      const fresh = this.unkept(lost.map((layout) => ({ kind: 'layout', layout })));
      if (fresh.length) {
        await this.keep(fresh);
        continue;
      }
      const changed = !same(before, list);
      if (changed && this.host.busy()) throw new Busy();
      if (changed || !same(n.gone.layout ?? {}, gone) || !same(n.t.layout ?? {}, t))
        this.saveNotes({
          ...n,
          mark: this.nextMark(),
          t: { ...n.t, layout: t },
          gone: { ...n.gone, layout: gone },
        });
      if (changed && !this.host.writeLayouts(list)) {
        this.notes.set(n);
        throw new StorageFull();
      }
      for (const [id, e] of entries) this.put(entryKey('layout', id), e);
      return;
    }
  }

  // ---- sending
  private async collect({
    setupNow,
    claim,
  }: {
    setupNow?: boolean;
    claim?: boolean;
  }): Promise<boolean> {
    const list: { kind: string; name: string; rev: number; doc: unknown; body: object | null }[] =
      [];
    const now = this.now();
    const p = this.entry('paper', 'main');
    const account = p?.held ? null : parsePaper(this.host.readPaper());
    if (account) {
      const base = (p?.doc ?? null) as PaperBase | null;
      const { away, acts } = this.myNotes().paper;
      const { device } = this.main;
      const doc: PaperBase = { account, device, acts };
      if (
        base
          ? (claim || !away) && (base.device !== device || !same(account, base.account))
          : !isUnusedPaper(account)
      )
        list.push({ kind: 'paper', name: 'main', rev: p?.rev ?? 0, doc, body: packPaper(doc) });
    }
    for (const [k, v] of this.data) {
      if (!k.startsWith('k/')) continue;
      const e = v as KeptEntry;
      const old = e.at < now - KEPT_FOR;
      if (e.rev && !old) continue;
      if (!e.rev && old) this.put(k, undefined);
      else {
        const body = old ? null : packKept(e.kept);
        list.push({ kind: 'kept', name: k.slice(2), rev: e.rev, doc: e, body });
      }
    }
    const n = this.myNotes();
    for (const m of new Set([...this.host.markets(), ...this.names('drawings')])) {
      const e = this.entry('drawings', m);
      if (!isSyncedMarket(m) || e?.held || this.waiting.has(entryKey('drawings', m))) continue;
      const doc = this.localDrawings(m);
      const base = (e?.doc ?? null) as DrawingsDoc | null;
      if (sameList(doc, base) || (!base && !doc.items.length)) continue;
      if (!readDrawings(packDrawings(doc))) {
        this.out.odd.push(m);
        continue;
      }
      list.push({ kind: 'drawings', name: m, rev: e?.rev ?? 0, doc, body: packDrawings(doc) });
    }
    const presets = new Map(this.host.readLayouts().map((p) => [p.id, p]));
    for (const id of new Set([...presets.keys(), ...this.names('layout')])) {
      const e = this.entry('layout', id);
      if (e?.held || this.waiting.has(entryKey('layout', id))) continue;
      const base = (e?.doc ?? null) as LayoutDoc | null;
      const layout = presets.has(id) ? cleanPreset(presets.get(id)) : null;
      const gone = n.gone.layout?.[id];
      const doc: LayoutDoc | null = layout
        ? { layout, t: n.t.layout?.[id] ?? 0 }
        : gone !== undefined
          ? { gone }
          : null;
      if (!doc || sameLayout(doc, base) || (!base && 'gone' in doc)) continue;
      const body = 'gone' in doc ? null : packLayout(doc);
      list.push({ kind: 'layout', name: id, rev: e?.rev ?? 0, doc, body });
    }
    const w = this.entry('watchlist', 'main');
    if (!w?.held) {
      const base = (w?.doc ?? null) as WatchDoc | null;
      const doc = this.localWatchlist(!base);
      if (!sameList(doc, base) && (base || doc.items.length || Object.keys(doc.removed).length))
        list.push({ kind: 'watchlist', name: 'main', rev: w?.rev ?? 0, doc, body: packWatch(doc) });
    }
    const { device, setupAt } = this.main;
    if (setupNow || now - setupAt >= SETUP_EVERY || now < setupAt) {
      const e = this.entry('setup', device);
      const body = packSetup(this.host.setup());
      const doc = nameFrom(body);
      if (e?.doc !== doc) list.push({ kind: 'setup', name: device, rev: e?.rev ?? 0, doc, body });
    }

    const sending: NonNullable<Main['sending']> = [];
    let size = 0;
    for (const x of list) {
      if (!this.main.kinds.includes(x.kind) || this.skip.has(entryKey(x.kind, x.name))) continue;
      const data = x.body && (await compress(x.body));
      if (data && data.length > MAX_RECORD) {
        this.out.tooBig.push(x.name);
        continue;
      }
      if (sending.length === MAX_ITEMS || size + (data?.length ?? 0) > MAX_PUSH) break;
      size += data?.length ?? 0;
      sending.push({
        kind: x.kind,
        name: x.name,
        base_rev: x.rev,
        write_id: this.random(),
        data,
        doc: x.doc,
      });
    }
    if (!sending.length) {
      await this.commit();
      return false;
    }
    this.saveNotes({ ...this.myNotes(), mark: this.nextMark() });
    this.setMain({
      sending,
      ...(sending.some((x) => x.kind === 'setup') ? { setupAt: now } : {}),
    });
    await this.commit();
    return true;
  }

  /** True: there may be more to do. */
  private async send(): Promise<boolean> {
    const list = this.main.sending ?? [];
    let answers: Answer[];
    try {
      answers = await this.server.push(this.main.generation, list);
    } catch (e) {
      // Refused as a whole: nothing was saved. Without an answer it may have been, so the same is sent again next time.
      if (isRefusal(e)) {
        this.setMain({ sending: null });
        await this.commit();
      }
      throw e;
    }
    list.forEach((x, i) => {
      const a = answers[i];
      const key = entryKey(x.kind, x.name);
      if (a?.status === 'saved') {
        if (x.kind === 'kept') {
          const k = `k/${x.name}`;
          this.put(k, x.data ? { ...(x.doc as KeptEntry), rev: a.rev } : undefined);
        } else {
          const e = this.data.get(key) as Entry | undefined;
          if ((e?.rev ?? 0) < (a.rev ?? 0))
            this.put(key, {
              rev: a.rev!,
              doc: x.doc,
              // It was sent, but what is on this device may still be older.
              ...(e?.unsure ? { unsure: true } : {}),
            } satisfies Entry);
        }
      } else if (x.kind === 'kept' && a?.status === 'conflict') {
        // The name comes from the content: another device saved, or removed, exactly this one.
        this.put(`k/${x.name}`, x.data ? { ...(x.doc as KeptEntry), rev: a.rev || 1 } : undefined);
      } else if (a?.status !== 'conflict') {
        this.skip.add(key);
        if (a?.status === 'full') this.out.full = true;
      }
    });
    this.setMain({ sending: null });
    await this.commit();
    // Only now: the account is run by the one the server has accepted.
    const n = this.myNotes();
    if (n.paper.away && list.some((x, i) => x.kind === 'paper' && answers[i]?.status === 'saved'))
      this.saveNotes({ ...n, paper: { ...n.paper, away: null } });
    return true;
  }
}

/** The server answered and saved nothing. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message = code,
  ) {
    super(message);
  }
}
const isRefusal = (e: unknown) =>
  e instanceof Refused && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 401;
