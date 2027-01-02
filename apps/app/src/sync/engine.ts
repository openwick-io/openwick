import type { Drawing } from '@openwick/chart';
import { DEFAULT_WATCHLIST, migrateSymbolList, normalizeSymbolId } from '../data';
import { version as APP_VERSION } from '../../package.json';
import { compress, decompress } from './codec';
import { ITEM_KINDS, ITEMS, packItem, readItem, type ItemKind, type Items } from './items';
import { MAX_TIME, nameFrom, same } from './json';
import {
  mergeDoc,
  mergeList,
  sameDoc,
  sameList,
  type Doc,
  type DrawingsDoc,
  type FoldersDoc,
  type WatchDoc,
} from './merge';
import { newMarketName } from '../state/oldNames';
import { drawingsRec, NO_NOTES, placeOf, type LocalNotes, type Notes } from './notes';
import {
  canSync,
  canSyncEntry,
  isUnusedPaper,
  packDrawings,
  packFolders,
  packKept,
  packPaper,
  packSetup,
  packThemeDoc,
  packWatch,
  parsePaper,
  readDrawings,
  readFolders,
  readKept,
  readPaper,
  readSetup,
  readThemeDoc,
  readWatch,
  type Kept,
  type PaperAccount,
  type PaperDoc,
  type Setup,
  type ThemeDoc,
} from './records';
import { DEFAULT_THEME_ID, type ThemePack } from '../theme';
import { MAX_ENTRIES, ordered, type WatchEntry } from '../state/watchFolders';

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
  /** Layouts, own and installed scripts, Studio projects. */
  readItems<K extends ItemKind>(kind: K): Items[K][];
  /** `busy`: the user is typing in one that would change. `copies`: of one that was changed on two devices, id → the copy with the version of this device. */
  writeItems<K extends ItemKind>(
    kind: K,
    list: Items[K][],
    copies: ReadonlyMap<string, string>,
  ): 'done' | 'full' | 'busy';
  readWatchlist(): string[];
  writeWatchlist(list: string[]): boolean;
  /** Folders of the watchlist, and what is in them. */
  readFolders(): WatchEntry[];
  writeFolders(list: WatchEntry[]): boolean;
  /** The theme of the app. Null: it is not on this device. */
  readTheme(): ThemePack | null;
  writeTheme(theme: ThemePack): boolean;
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
  /** Drawings of this market that an alert follows, and where the alert thinks they are. */
  watched(
    market: string,
  ): ({ id: string } & Pick<Drawing, 'points' | 'extendLeft' | 'extendRight'>)[];
  /** False: it says it is from the script library, and is not. */
  checkInstalled?(s: Items['installed']): Promise<boolean>;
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
  /** The server cannot read it any more. A device that still has it sends it again. */
  damaged?: boolean;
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
  /** Not shown on this device (newer app, no room), and never written over. `raw`: null is a deletion, undefined was not readable
   *  (its content is not stored: an update of the app fetches everything again). */
  held?: Held;
}
interface Held {
  rev: number;
  raw: unknown;
  at: number;
  /** The server lost the content, and a newer one than here: a device that has it sends it again. `lost`: when that was noticed. */
  lost?: number;
  /** Says it is from the library, and could not be found there: since when, and when that was checked last. */
  doubt?: { since: number; last: number };
}
export interface KeptEntry {
  kept: Kept;
  at: number;
  rev: number;
}
/** A version of this device that another one replaced or deleted (`o/…`). It stays on this device for 30 days. */
export interface OlderEntry {
  kept: Kept;
  at: number;
  size: number;
}
export interface SetupEntry {
  device: string;
  raw: unknown;
  at: number;
}

export class Busy extends Error {}
export class StorageFull extends Error {}

/** A newer app may understand more: it reads everything once again. */
const HANDLED = `drawings,folders,installed,kept,layout,paper,project,script,setup,theme,watchlist:${APP_VERSION}`;
/** As many as the app keeps (sanitizeWorkspace). */
export const MAX_WATCHED = 500;
const MAX_RECORD = 1024 * 1024;
const MAX_PUSH = 1.9 * 1024 * 1024;
const MAX_ITEMS = 100;
const SETUP_EVERY = 60_000;
const DAY = 86_400_000;
export const KEPT_FOR = 30 * DAY;
const MAX_OLDER = 100;
const MAX_OLDER_SIZE = 8 * 1024 * 1024;
/** Far more than an account can hold. */
const MAX_PAGES = 5000;
/** One record that surprises a reader must not stop all others. */
function attempt<T>(read: () => T | null): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

type News = Map<string, Held>;
const HOUR = 3_600_000;
/** So long a device that has the lost content can send it. Then an older one is better than none. */
const WAIT_FOR_LOST = 7 * DAY;
/** The list of the library can be a few hours old. After that such a record gives way to what is here. */
const DOUBT_FOR = DAY;
const after = (now: number, t: number) => Math.min(MAX_TIME, Math.max(now, t + 1));
const isItem = (kind: string): kind is ItemKind => (ITEM_KINDS as readonly string[]).includes(kind);
const entryKey = (kind: string, name: string) => `r/${kind}/${name}`;
/** Names of markets are part of a storage key, so only real ones. Imported files exist only on this device. */
export function isSyncedMarket(name: string): boolean {
  const id = normalizeSymbolId(name);
  return id === name && !id.startsWith('csv:');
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
  /** Records the server lost, and only another device can send again. */
  lost: number;
  /** Markets with drawings on this device that cannot be synced. */
  odd: string[];
  /** This device has no room for more of these. */
  many: ItemKind[];
  /** Something waits until the user stops typing. */
  later: boolean;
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
  scripts: number;
  projects: number;
}
export const LOSSES: readonly (keyof Losses)[] = ['drawings', 'layouts', 'scripts', 'projects'];
const LOSS: Record<string, keyof Losses> = {
  drawings: 'drawings',
  layout: 'layouts',
  script: 'scripts',
  installed: 'scripts',
  project: 'projects',
};
/** What the user decided about `losses`: delete them here too, or keep them (and bring them back everywhere). */
export interface Decision {
  losses: Losses;
  keep: boolean;
}
/** More than 20 at once, or more than half of what is here. */
const isMuch = (l: Losses, here: Losses): boolean =>
  LOSSES.reduce((n, k) => n + l[k], 0) > 20 ||
  LOSSES.some((k) => here[k] >= 5 && l[k] > here[k] / 2);

const nothing = (): Outcome => ({
  tooBig: [],
  full: false,
  held: 0,
  lost: 0,
  odd: [],
  many: [],
  later: false,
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
  /** Kinds that could not be applied in this run: they wait, the others go on. */
  private readonly stuck = new Map<ItemKind, 'full' | 'busy'>();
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
    this.stuck.clear();
    if (!this.main) return this.out;
    if (this.myNotes().mark < this.main.mark) {
      // The system stopped the app before the last changes were on disk, or the data was cleared.
      for (const kind of ['drawings', 'watchlist', 'theme', 'paper', ...ITEM_KINDS])
        for (const name of this.names(kind))
          this.put(entryKey(kind, name), { ...this.entry(kind, name), unsure: true });
      await this.commit();
      this.saveNotes({ ...this.myNotes(), mark: this.main.mark });
    }
    if (this.main.handled !== HANDLED) this.setMain({ since: 0, handled: HANDLED });
    this.ownWatchlist();
    await this.recheck();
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
      if (!h || h.lost) continue;
      if (h.raw !== null && !readDrawings(h.raw)) this.out.held++;
      else if (!this.out.odd.includes(m)) this.out.odd.push(m);
    }
    for (const kind of ITEM_KINDS) {
      for (const id of this.names(kind)) {
        if (this.waiting.has(entryKey(kind, id))) continue;
        const h = this.entry(kind, id)?.held;
        if (!h || h.doubt || h.lost || this.stuck.get(kind) === 'busy') continue;
        if (h.raw !== null && !readItem(kind, h.raw, id)) this.out.held++;
        else if (!this.out.many.includes(kind)) this.out.many.push(kind);
      }
      if (this.stuck.get(kind) === 'full' && !this.out.many.includes(kind))
        this.out.many.push(kind);
    }
    this.out.later = [...this.stuck.values()].includes('busy');
    for (const [k, v] of this.data)
      if (/^r\/(?!setup)/.test(k) && (v as Entry).held?.lost) this.out.lost++;
    for (const [kind, name] of [
      ['watchlist', 'main'],
      ['watchlist', 'folders'],
      ['theme', 'main'],
    ] as const) {
      const w = this.entry(kind, name)?.held;
      if (w && !w.lost) this.out.held++;
    }
    const p = this.entry('paper', 'main')?.held;
    if (p && !p.lost && this.paperOdd) {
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
    let restarts = 0;
    for (let n = 0; ; n++) {
      const page = await this.server.pull(this.main.generation, this.main.since);
      const last = page.items.at(-1);
      if (n > MAX_PAGES || restarts > 3 || (page.more && !(last && last.seq > this.main.since)))
        throw new Error('The answer of the server is not in order.');
      if (page.seq < this.main.since) {
        restarts++;
        // The server went back to an older state: compare everything again. Deletions are in the notes.
        this.forgetServer();
        await this.commit();
        continue;
      }
      const items = new Map<ItemKind, News>();
      for (const i of page.items) {
        const known = this.entry(i.kind, i.name);
        if (i.damaged && !i.deleted) {
          this.damaged(i, known);
          continue;
        }
        if ((known?.rev ?? 0) >= i.rev) continue; // sent by this device
        const raw = i.deleted ? null : await decompress(i.data).catch(() => undefined);
        if (i.kind === 'drawings' && newMarketName(i.name)) {
          // From an app before 0.9. After everything else (mergeAll), so that newer changes count more.
          const held = { raw, rev: i.rev, at: i.at };
          this.put(entryKey('drawings', i.name), { rev: 0, doc: null, ...known, held });
        } else if (i.kind === 'drawings')
          await this.mergeDrawings(i.name, { raw, rev: i.rev, at: i.at });
        else if (isItem(i.kind)) {
          const news: Held = { raw, rev: i.rev, at: i.at };
          if (raw && !(await this.genuine(i.kind, raw, i.name)))
            news.doubt = { since: this.now(), last: this.now() };
          items.set(i.kind, (items.get(i.kind) ?? new Map()).set(i.name, news));
        } else if (i.kind === 'watchlist' && i.name === 'main')
          this.mergeWatchlist({ raw, rev: i.rev, at: i.at });
        else if (i.kind === 'watchlist' && i.name === 'folders')
          this.mergeFolders({ raw, rev: i.rev, at: i.at });
        else if (i.kind === 'theme' && i.name === 'main')
          this.mergeTheme({ raw, rev: i.rev, at: i.at });
        else if (i.kind === 'paper' && i.name === 'main')
          await this.mergePaper({ raw, rev: i.rev, at: i.at });
        else if (i.kind === 'setup') {
          this.put(entryKey('setup', i.name), { rev: i.rev, doc: null });
          this.put(
            `s/${i.name}`,
            i.deleted
              ? undefined
              : { device: i.name, raw: attempt(() => readSetup(raw)) ? raw : null, at: i.at },
          );
        } else if (i.kind === 'kept') {
          const kept = attempt(() => readKept(raw));
          if (kept) this.put(`k/${i.name}`, { kept, at: i.at, rev: i.rev } satisfies KeptEntry);
        }
      }
      for (const [kind, news] of items) await this.mergeItems(kind, news);
      this.setMain({ since: page.more && last ? last.seq : page.seq });
      await this.commit();
      if (!page.more) return;
    }
  }

  /** False: it says it is from the library, and is not. */
  private async genuine(kind: ItemKind, raw: unknown, name: string): Promise<boolean> {
    if (kind !== 'installed' || !this.host.checkInstalled) return true;
    const doc = attempt(() => readItem('installed', raw, name));
    return !doc || !('item' in doc) || this.host.checkInstalled(doc.item);
  }
  /** The server lost the content. Only a device that has exactly this version sends it again; an older one would undo changes. */
  private damaged(i: Item, e: Entry | undefined): void {
    if (i.kind === 'kept' || (e && e.rev > i.rev)) return;
    if (i.kind === 'drawings' && newMarketName(i.name)) return; // nobody saves it again
    if (e && e.rev === i.rev && !e.held) return this.repair(i.kind, i.name, i.rev);
    const lost = e?.held?.lost ?? this.now();
    const held = { rev: i.rev, raw: undefined, at: i.at, lost };
    this.put(entryKey(i.kind, i.name), { rev: 0, doc: null, ...e, held } satisfies Entry);
  }
  /** What is here counts as not sent yet, on top of the revision the server has. */
  private repair(kind: string, name: string, rev: number): void {
    const e = { rev, doc: null, ...this.entry(kind, name), held: undefined };
    // Only the device that runs the paper account sends it again.
    const other = kind === 'paper' && this.myNotes().paper.away !== null;
    this.put(entryKey(kind, name), { ...e, rev, doc: other ? e.doc : null } satisfies Entry);
  }
  /** Records that had to wait: is it settled by now? */
  private async recheck(): Promise<void> {
    const now = this.now();
    for (const k of [...this.data.keys()]) {
      if (!k.startsWith('r/')) continue;
      const e = this.data.get(k) as Entry;
      if (!e.held) continue;
      const { lost, doubt, raw, rev } = e.held;
      const [, kind, ...rest] = k.split('/') as [string, string, ...string[]];
      const name = rest.join('/');
      if (lost !== undefined && now - lost > WAIT_FOR_LOST) this.repair(kind, name, rev);
      if (!doubt || (now - doubt.last < HOUR && now >= doubt.last)) continue;
      if (await this.genuine('installed', raw, name)) {
        this.put(k, { ...e, held: { ...e.held, doubt: undefined } } satisfies Entry);
      } else if (now - doubt.since > DOUBT_FOR) this.repair(kind, name, rev);
      else this.put(k, { ...e, held: { ...e.held, doubt: { ...doubt, last: now } } });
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
      for (const old of this.names('drawings')) {
        const m = newMarketName(old);
        if (m && this.entry('drawings', old)?.held) await this.mergeDrawings(m, null, old);
      }
      for (const kind of ITEM_KINDS) await this.mergeItems(kind, new Map());
    };
    this.mergeWatchlist(null);
    this.mergeFolders(null);
    this.mergeTheme(null);
    await this.mergePaper(null);
    this.deletions = 'collect';
    await merge();
    this.out.ask = null;
    if (this.waiting.size) {
      const losses = this.losses();
      const known = decision && LOSSES.every((k) => losses[k] <= decision.losses[k]);
      if (known || !isMuch(losses, this.here())) {
        this.deletions = known && decision.keep ? 'keep' : 'apply';
        await merge();
      } else this.out.ask = losses;
    }
    await this.commit();
  }
  private losses(): Losses {
    const l = { drawings: 0, layouts: 0, scripts: 0, projects: 0 };
    for (const [k, n] of this.waiting) l[LOSS[k.split('/')[1]!]!] += n;
    return l;
  }
  private here(): Losses {
    const markets = this.host.markets().filter(isSyncedMarket);
    return {
      drawings: markets.reduce((n, m) => n + this.host.readDrawings(m).length, 0),
      layouts: this.host.readItems('layout').length,
      scripts: this.host.readItems('script').length + this.host.readItems('installed').length,
      projects: this.host.readItems('project').length,
    };
  }

  /** Versions that would be lost and are not stored yet. */
  private unkept(list: Kept[]): [string, Kept][] {
    return list
      .map((kept): [string, Kept] => [`k/${nameFrom(kept)}`, kept])
      .filter(([k]) => !this.data.has(k));
  }
  private async keep(list: [string, Kept][], older: [string, Kept][] = []): Promise<void> {
    for (const [k, kept] of list) this.put(k, { kept, at: this.now(), rev: 0 } satisfies KeptEntry);
    for (const [k, kept] of older)
      this.put(k, {
        kept,
        at: this.now(),
        size: JSON.stringify(kept).length,
      } satisfies OlderEntry);
    if (older.length) this.tidyOlder();
    await this.commit();
  }
  /** Versions of this device that another one replaces: the first and the last of each day. They never leave this device. */
  private older(list: { id: string; kept: Kept }[]): [string, Kept][] {
    const day = Math.floor(this.now() / DAY);
    return list
      .map(({ id, kept }): [string, Kept] | null => {
        const k = `o/${kept.kind}/${id}/${day}`;
        const has = (key: string) =>
          same((this.data.get(key) as OlderEntry | undefined)?.kept, kept);
        if (has(k) || has(`${k}/last`)) return null;
        return [this.data.has(k) || this.tooOld.has(k) ? `${k}/last` : k, kept];
      })
      .filter((x): x is [string, Kept] => !!x && !this.tooOld.has(x[0]));
  }
  /** Did not fit any more in this run: not tried again. */
  private readonly tooOld = new Set<string>();
  private tidyOlder(): void {
    const all = [...this.data]
      .filter(([k]) => k.startsWith('o/'))
      .map(([k, v]) => ({ k, ...(v as OlderEntry) }))
      .sort((a, b) => b.at - a.at);
    let size = 0;
    all.forEach((x, i) => {
      size += x.size;
      if (i < MAX_OLDER && size <= MAX_OLDER_SIZE && x.at > this.now() - KEPT_FOR) return;
      this.put(x.k, undefined);
      this.tooOld.add(x.k);
    });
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

  /** `record`: its name in the account, if that is an older one. Such a record is only read. */
  private async mergeDrawings(
    market: string,
    news: { raw: unknown; rev: number; at: number } | null,
    record = market,
  ): Promise<void> {
    const key = entryKey('drawings', record);
    for (;;) {
      const e = this.entry('drawings', record);
      const from = news ?? e?.held;
      let theirs = (e?.doc ?? null) as DrawingsDoc | null;
      let rev = e?.rev ?? 0;
      if (from && from.raw !== null) {
        const doc = isSyncedMarket(market) ? attempt(() => readDrawings(from.raw)) : null;
        if (!doc) {
          this.put(key, { rev, doc: null, ...e, held: { ...from, raw: undefined } });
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
        doc.t[d.id] = after(this.now(), doc.removed[d.id] ?? 0);
        delete doc.removed[d.id];
      }
      // An old record that is read for the first time: what is here came after it, so nothing was replaced.
      const replaced = record === market || base ? lost : [];
      const fresh = this.unkept(replaced.map((drawing) => ({ kind: 'drawing', market, drawing })));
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
    // Moved, or deleted and added again: the alert must not take over a price the user has not seen.
    const now = new Map(doc.items.map((d) => [d.id, d]));
    const far = this.host
      .watched(market)
      .filter((a) => {
        const [was, is] = [old.get(a.id), now.get(a.id)];
        if (!is || (was && same(placeOf(was), placeOf(is)))) return false;
        return !same(placeOf(a), placeOf(is));
      })
      .map((a) => a.id);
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
    const theirs = from ? attempt(() => readWatch(from.raw)) : known;
    if (from && !theirs)
      return this.put(key, { rev: 0, doc: null, ...e, held: { ...from, raw: undefined } });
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
   * Before the first sync: who sorted the markets of the default list into folders made it their own, so it must not give way.
   * Later the notes say so. Folders that came from another device say nothing about the list here.
   */
  private ownWatchlist(): void {
    if (this.entry('watchlist', 'main') || this.entry('watchlist', 'folders')) return;
    const n = this.myNotes();
    const list = new Set(this.host.readWatchlist());
    const mine = this.host
      .readFolders()
      .filter((e) => canSyncEntry(e) && list.has(e.id) && n.t.watchlist?.[e.id] === undefined);
    if (!mine.length) return;
    const t = { ...Object.fromEntries(mine.map((e) => [e.id, 1])), ...n.t.watchlist };
    this.saveNotes({ ...n, t: { ...n.t, watchlist: t } });
  }

  private localFolders(): FoldersDoc {
    const n = this.myNotes();
    const items = ordered(this.host.readFolders().filter(canSyncEntry));
    const here = new Set(items.map((e) => e.id));
    const only = (o: Record<string, number> | undefined, present: boolean) =>
      Object.fromEntries(
        Object.entries(o ?? {}).filter(
          ([id]) => !id.startsWith('csv:') && here.has(id) === present,
        ),
      );
    return { items, t: only(n.t.folders, true), removed: only(n.gone.folders, false) };
  }

  private mergeFolders(news: { raw: unknown; rev: number; at: number } | null): void {
    const key = entryKey('watchlist', 'folders');
    const e = this.entry('watchlist', 'folders');
    const from = news ?? e?.held;
    const known = (e?.doc ?? null) as FoldersDoc | null;
    const theirs = from ? attempt(() => readFolders(from.raw)) : known;
    if (from && !theirs)
      return this.put(key, { rev: 0, doc: null, ...e, held: { ...from, raw: undefined } });
    const mine = this.localFolders();
    const { doc } = mergeList(e?.unsure ? null : known, mine, theirs);
    doc.items = ordered(doc.items);
    for (const { id } of doc.items.splice(MAX_ENTRIES)) {
      delete doc.t[id];
      doc.removed[id] = this.now();
    }
    if (!sameList(mine, doc)) {
      const n = this.myNotes();
      this.saveNotes({
        ...n,
        mark: this.nextMark(),
        t: { ...n.t, folders: doc.t },
        gone: { ...n.gone, folders: doc.removed },
      });
      const files = this.host.readFolders().filter((x) => !canSyncEntry(x));
      if (!this.host.writeFolders(ordered([...doc.items, ...files]))) {
        this.notes.set(n);
        throw new StorageFull();
      }
    }
    if (from || e?.unsure) this.put(key, { rev: from?.rev ?? e!.rev, doc: theirs } satisfies Entry);
  }

  private localTheme(): ThemeDoc | null {
    const theme = this.host.readTheme();
    return theme && { theme, t: this.myNotes().t.theme?.main ?? 0 };
  }

  /** There is one theme: the one that was chosen last. A device that joins takes over that of the account. */
  private mergeTheme(news: { raw: unknown; rev: number; at: number } | null): void {
    const key = entryKey('theme', 'main');
    const e = this.entry('theme', 'main');
    const from = news ?? e?.held;
    const known = (e?.doc ?? null) as ThemeDoc | null;
    const theirs = from ? attempt(() => readThemeDoc(from.raw)) : known;
    if (from && !theirs)
      return this.put(key, { rev: 0, doc: null, ...e, held: { ...from, raw: undefined } });
    const mine = this.localTheme();
    const base = e?.unsure ? null : known;
    const changed = mine && (base ? !same(mine.theme, base.theme) : mine.t > 0);
    const wins = !changed || (from && !same(theirs, base) && theirs!.t >= mine.t);
    if (theirs && wins && !same(mine, theirs)) {
      const n = this.myNotes();
      this.saveNotes({ ...n, mark: this.nextMark(), t: { ...n.t, theme: { main: theirs.t } } });
      if (!same(mine?.theme, theirs.theme) && !this.host.writeTheme(theirs.theme)) {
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
      theirs = from.raw === null ? null : attempt(() => readPaper(from.raw));
      this.paperOdd = false;
      const good = theirs && (await this.host.checkPaper(theirs.account).catch(() => null));
      if (from.raw !== null && !good) {
        this.paperOdd = good !== null || !theirs;
        // It goes on with a newer app. Filling orders here as well would only make a second account.
        const n = this.myNotes();
        if (this.sends && this.paperOdd && !n.paper.away)
          this.saveNotes({ ...n, paper: { ...n.paper, away: theirs?.device ?? 'newer' } });
        const held = theirs ? from : { ...from, raw: undefined };
        return this.put(key, { rev: 0, doc: null, ...e, held });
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
        const older =
          equal || lost || !mine || isUnusedPaper(mine)
            ? []
            : this.older([{ id: 'main', kept: { kind: 'paper', account: mine } }]);
        if (fresh.length || older.length) {
          await this.keep(fresh, older);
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

  /** Without Cloud Pro there is nothing to do for scripts and projects, unless some were synced before. */
  private uses(kind: ItemKind): boolean {
    return kind === 'layout' || this.main.kinds.includes(kind) || this.names(kind).length > 0;
  }

  private async mergeItems<K extends ItemKind>(kind: K, news: News): Promise<void> {
    type T = Items[K];
    const { clean, max, ...rules } = ITEMS[kind];
    if (!news.size && (this.stuck.has(kind) || !this.uses(kind))) return;
    for (;;) {
      const n = this.myNotes();
      const before = this.host.readItems(kind);
      let list: T[] = [...before];
      const t = { ...n.t[kind] };
      const gone = { ...n.gone[kind] };
      const lost: T[] = [];
      const replaced: { id: string; kept: Kept }[] = [];
      const copies = new Map<string, string>();
      const entries: [string, Entry][] = [];
      const hold = (id: string, held: Entry['held']) =>
        entries.push([id, { rev: 0, doc: null, ...this.entry(kind, id), held }]);
      const names = new Set([
        ...news.keys(),
        ...this.names(kind),
        ...before.map((p) => p.id),
        ...Object.keys(gone),
      ]);
      for (const id of names) {
        const e = this.entry(kind, id);
        const from = news.get(id) ?? e?.held;
        const at = list.findIndex((p) => p.id === id);
        const item = at < 0 ? null : clean(list[at]);
        if (at >= 0 && !item) {
          // Something here that a record cannot hold, for example a file that is too large: nothing of it is touched.
          if (from) hold(id, from);
          continue;
        }
        let theirs = (e?.doc ?? null) as Doc<T> | null;
        if (from) {
          const doc =
            from.raw === null ? { gone: from.at } : attempt(() => readItem(kind, from.raw, id));
          if (!doc || from.doubt || ('item' in doc && at < 0 && list.length >= max)) {
            hold(id, doc ? from : { ...from, raw: undefined });
            continue;
          }
          theirs = doc;
        }
        const mine: Doc<T> | null = item
          ? { item, t: t[id] ?? 0 }
          : gone[id] !== undefined
            ? { gone: gone[id] }
            : null;
        const base = e?.unsure ? null : ((e?.doc ?? null) as Doc<T> | null);
        const m = mergeDoc<T>(rules, base, mine, theirs);
        // Installed scripts come from the library: they can be installed again.
        if (m.lost && kind !== 'installed') lost.push(m.lost);
        if (m.doc && !sameDoc<T>(m.doc, mine, rules.equal)) {
          if ('gone' in m.doc && at >= 0 && this.deletions === 'collect') {
            this.waiting.set(entryKey(kind, id), 1);
            if (from) hold(id, from);
            continue;
          }
          if ('gone' in m.doc && at >= 0 && this.deletions === 'keep') {
            t[id] = after(this.now(), m.doc.gone);
            delete gone[id];
          } else if ('gone' in m.doc) {
            if (item && m.lost !== item)
              replaced.push({
                id,
                kept: { kind, [kind]: item } as unknown as Kept,
              });
            list = list.filter((p) => p.id !== id);
            gone[id] = m.doc.gone;
            delete t[id];
          } else {
            const next = m.doc.item;
            if (item && m.lost !== item && m.both !== item)
              replaced.push({
                id,
                kept: { kind, [kind]: item } as unknown as Kept,
              });
            list = at < 0 ? [...list, next] : list.map((p, i) => (i === at ? next : p));
            t[id] = m.doc.t;
            delete gone[id];
          }
        }
        if (m.both) {
          const copy = `${kind === 'layout' ? 'lp' : 'c'}-${nameFrom(id, m.both)}`;
          if (!list.some((p) => p.id === copy) && gone[copy] === undefined) {
            const name = `${m.both.name.slice(0, 30)} (${this.main.deviceName})`.slice(0, 60);
            if (list.length < max) {
              list = [...list, { ...m.both, id: copy, name }];
              t[copy] = this.now();
              copies.set(id, copy);
            } else lost.push(m.both);
          }
        }
        if (from || e?.unsure) entries.push([id, { rev: from?.rev ?? e!.rev, doc: theirs }]);
      }
      // Saving a layout writes over the one with the same name, so names must differ. The same choice on every device.
      const byName = new Set<string>();
      for (const p of kind === 'layout' ? [...list].sort((a, b) => (a.id < b.id ? -1 : 1)) : []) {
        let name = p.name;
        for (let i = 2; byName.has(name.toLowerCase()); i++) name = `${p.name.slice(0, 55)} ${i}`;
        byName.add(name.toLowerCase());
        if (name !== p.name) {
          list = list.map((x) => (x.id === p.id ? { ...x, name } : x));
          t[p.id] = after(this.now(), t[p.id] ?? 0);
        }
      }
      const fresh = this.unkept(lost.map((x) => ({ kind, [kind]: x }) as unknown as Kept));
      const older = kind === 'installed' ? [] : this.older(replaced);
      if (fresh.length || older.length) {
        await this.keep(fresh, older);
        continue;
      }
      const changed = !same(before, list);
      if (changed && kind === 'layout' && this.host.busy()) throw new Busy();
      if (changed || !same(n.gone[kind] ?? {}, gone) || !same(n.t[kind] ?? {}, t))
        this.saveNotes({
          ...n,
          mark: this.nextMark(),
          t: { ...n.t, [kind]: t },
          gone: { ...n.gone, [kind]: gone },
        });
      const done = changed ? this.host.writeItems(kind, list, copies) : 'done';
      if (done !== 'done') {
        this.notes.set({ ...n, mark: this.myNotes().mark });
        if (kind === 'layout') throw new StorageFull();
        // No room, or the user is typing: this kind waits, everything else goes on.
        this.stuck.set(kind, done);
        for (const [id, x] of news)
          this.put(entryKey(kind, id), { rev: 0, doc: null, ...this.entry(kind, id), held: x });
        return;
      }
      for (const [id, e] of entries) this.put(entryKey(kind, id), e);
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
        if (!old && isItem(e.kept.kind) && !this.main.kinds.includes(e.kept.kind)) continue;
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
    for (const kind of ITEM_KINDS) {
      if (!this.main.kinds.includes(kind) || this.stuck.has(kind)) continue;
      const { clean, equal } = ITEMS[kind] as (typeof ITEMS)['layout'];
      const here = new Map(this.host.readItems(kind).map((p) => [p.id, p as Items['layout']]));
      for (const id of new Set([...here.keys(), ...this.names(kind)])) {
        const e = this.entry(kind, id);
        const item = here.has(id) ? clean(here.get(id)) : null;
        if (here.has(id) && !item) {
          const { name } = here.get(id)!;
          if (!this.out.tooBig.includes(name)) this.out.tooBig.push(name);
          continue;
        }
        if (e?.held || this.waiting.has(entryKey(kind, id))) continue;
        const base = (e?.doc ?? null) as Doc<Items['layout']> | null;
        const gone = n.gone[kind]?.[id];
        const doc: typeof base = item
          ? { item, t: n.t[kind]?.[id] ?? 0 }
          : gone !== undefined
            ? { gone }
            : null;
        if (!doc || sameDoc(doc, base, equal) || (!base && 'gone' in doc)) continue;
        const body = 'gone' in doc ? null : packItem(kind, doc as never);
        list.push({ kind, name: id, rev: e?.rev ?? 0, doc, body });
      }
    }
    const w = this.entry('watchlist', 'main');
    if (!w?.held) {
      const base = (w?.doc ?? null) as WatchDoc | null;
      const doc = this.localWatchlist(!base);
      if (!sameList(doc, base) && (base || doc.items.length || Object.keys(doc.removed).length))
        list.push({ kind: 'watchlist', name: 'main', rev: w?.rev ?? 0, doc, body: packWatch(doc) });
    }
    const f = this.entry('watchlist', 'folders');
    if (!f?.held) {
      const base = (f?.doc ?? null) as FoldersDoc | null;
      const doc = this.localFolders();
      if (!sameList(doc, base) && (base || doc.items.length || Object.keys(doc.removed).length)) {
        const body = packFolders(doc);
        list.push({ kind: 'watchlist', name: 'folders', rev: f?.rev ?? 0, doc, body });
      }
    }
    const th = this.entry('theme', 'main');
    const theme = th?.held ? null : this.localTheme();
    // Nobody chose one yet: nothing to send.
    if (theme && (th?.doc || theme.t || theme.theme.id !== DEFAULT_THEME_ID)) {
      if (!same(theme, th?.doc)) {
        const body = packThemeDoc(theme);
        list.push({ kind: 'theme', name: 'main', rev: th?.rev ?? 0, doc: theme, body });
      }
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
    /** Too much use: the server does nothing for this account before (ms). */
    readonly until = 0,
  ) {
    super(message);
  }
}
const isRefusal = (e: unknown) =>
  e instanceof Refused && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 401;
