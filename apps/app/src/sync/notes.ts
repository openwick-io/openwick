import type { Drawing } from '@openwick/chart';
import { readJson, writeJson } from '../lib/storage';
import type { WatchEntry } from '../state/watchFolders';
import type { LayoutPreset } from '../state/workspace';
import type { ThemePack } from '../theme';
import { MAX_TIME, same, sameItem } from './json';

/**
 * What this device remembers about its own edits: when something was changed and what was deleted. Without it a missing drawing
 * could be a deletion or an accident. Lives next to the drawings (localStorage) and exists only once sync was turned on.
 */
export interface Notes {
  /** Goes up with everything that is sent. If it is behind the sync state, the latest local changes were never saved to disk. */
  mark: number;
  /** `drawings/<market>`, `watchlist`, `folders` (of the watchlist), `theme` (only `main`), or a kind of `Items` (layouts, scripts, projects) → id → time of the last edit. */
  t: Record<string, Record<string, number>>;
  /** The same for deletions. Contains those of the other devices as well. */
  gone: Record<string, Record<string, number>>;
  /** Drawings with an alert that another device moved last: `<market>/<id>`. The alert keeps its price. */
  far: string[];
  /** The paper account. `away`: the device that runs it, if it is another one. `acts`: counts what the user did with it here. */
  paper: { away: string | null; acts: number };
}
export const NO_NOTES: Notes = {
  mark: 0,
  t: {},
  gone: {},
  far: [],
  paper: { away: null, acts: 0 },
};
/** What an alert on a drawing follows. */
export const placeOf = (d: Pick<Drawing, 'points' | 'extendLeft' | 'extendRight'>) => ({
  points: d.points,
  extendLeft: d.extendLeft === true,
  extendRight: d.extendRight === true,
});
export const drawingsRec = (name: string) => `drawings/${name}`;

/** `setup`: the open charts. `workspace`: scripts and Studio projects, only synced with Cloud Pro. */
export type Changed = 'content' | 'setup' | 'workspace';

export class LocalNotes {
  private layouts: readonly LayoutPreset[] | null = null;
  private watched: readonly string[] | null = null;
  private folded: readonly WatchEntry[] | null = null;
  private themed: ThemePack | null = null;
  private readonly listeners = new Set<(what: Changed) => void>();

  constructor(
    private readonly load: () => Notes | null,
    private readonly store: (n: Notes) => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  get(): Notes | null {
    const n = this.load();
    return n && { ...NO_NOTES, ...n };
  }
  set(n: Notes): boolean {
    return this.store(n);
  }
  onChange(cb: (what: Changed) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  changed(what: Changed): void {
    for (const l of this.listeners) l(what);
  }

  /** The paper account was changed here: by the user, or because an order was filled. */
  paper(byUser: boolean): void {
    const n = this.get();
    if (!n) return;
    if (byUser) this.set({ ...n, paper: { ...n.paper, acts: n.paper.acts + 1 } });
    this.changed('content');
  }

  /** `moved`: drawings the user moved here, so their alerts follow them again. */
  private edit(
    rec: string,
    edited: string[],
    deleted: string[],
    what: Changed = 'content',
    moved: string[] = [],
  ): void {
    const n = this.get();
    if (!n || (!edited.length && !deleted.length)) return;
    const t = { ...n.t[rec] };
    const gone = { ...n.gone[rec] };
    // Always later than everything seen so far, also if this clock is behind.
    let seen = 0;
    for (const x of [...Object.values(t), ...Object.values(gone)]) if (x > seen) seen = x;
    const at = Math.min(Math.max(this.now(), seen + 1), MAX_TIME);
    for (const id of edited) {
      t[id] = at;
      delete gone[id];
    }
    for (const id of deleted) {
      gone[id] = at;
      delete t[id];
    }
    const market = rec.replace(/^drawings\//, '');
    const mine = new Set(moved.map((id) => `${market}/${id}`));
    this.set({
      ...n,
      t: { ...n.t, [rec]: t },
      gone: { ...n.gone, [rec]: gone },
      far: n.far.filter((x) => !mine.has(x)),
    });
    this.changed(what);
  }

  /** The user (or undo, or an AI agent) changed the drawings of a market. Call before they are saved. */
  drawings(name: string, before: readonly Drawing[], after: readonly Drawing[]): void {
    const old = new Map(before.map((d) => [d.id, d]));
    const now = new Set(after.map((d) => d.id));
    this.edit(
      drawingsRec(name),
      after.filter((d) => !same(old.get(d.id), d)).map((d) => d.id),
      before.filter((d) => !now.has(d.id)).map((d) => d.id),
      'content',
      after
        .filter((d) => {
          const o = old.get(d.id);
          return o && !same(placeOf(o), placeOf(d));
        })
        .map((d) => d.id),
    );
  }

  /** The saved layouts as they are now. Compares with the last call. */
  presets(list: readonly LayoutPreset[]): void {
    const before = this.layouts;
    this.layouts = list;
    if (!before || before === list) return;
    const old = new Map(before.map((p) => [p.id, p]));
    const now = new Set(list.map((p) => p.id));
    this.edit(
      'layout',
      list.filter((p) => old.get(p.id) !== p && !same(old.get(p.id), p)).map((p) => p.id),
      before.filter((p) => !now.has(p.id)).map((p) => p.id),
    );
  }
  /** The user (or an AI agent) changed scripts or projects. */
  workspace<T extends { id: string }>(
    kind: 'script' | 'installed' | 'project',
    before: readonly T[],
    after: readonly T[],
  ): void {
    if (!this.get()) return;
    const old = new Map(before.map((x) => [x.id, x]));
    const now = new Set(after.map((x) => x.id));
    this.edit(
      kind,
      after.filter((x) => !sameItem(old.get(x.id), x)).map((x) => x.id),
      before.filter((x) => !now.has(x.id)).map((x) => x.id),
      'workspace',
    );
  }
  /** The watchlist as it is now. Compares with the last call. */
  watchlist(list: readonly string[]): void {
    const before = this.watched;
    this.watched = list;
    if (!before || before === list || same(before, list)) return;
    const added = list.filter((x) => !before.includes(x));
    const gone = before.filter((x) => !list.includes(x));
    this.edit('watchlist', added, gone);
    if (!added.length && !gone.length) this.changed('content'); // only the order
  }
  watchlistApplied(list: readonly string[]): void {
    this.watched = list;
  }
  /** The folders of the watchlist as they are now. Compares with the last call. */
  folders(list: readonly WatchEntry[]): void {
    const before = this.folded;
    this.folded = list;
    if (!before || before === list || same(before, list)) return;
    const old = new Map(before.map((e) => [e.id, e]));
    const now = new Set(list.map((e) => e.id));
    const edited = list.filter((e) => !same(old.get(e.id), e)).map((e) => e.id);
    const gone = before.filter((e) => !now.has(e.id)).map((e) => e.id);
    this.edit('folders', edited, gone);
    if (!edited.length && !gone.length) this.changed('content'); // only the order
  }
  foldersApplied(list: readonly WatchEntry[]): void {
    this.folded = list;
  }
  /** The theme of the app as it is now. Compares with the last call. */
  theme(now: ThemePack | null): void {
    const before = this.themed;
    if (!now) return;
    this.themed = now;
    if (before && !same(before, now)) this.edit('theme', ['main'], []);
  }
  themeApplied(now: ThemePack): void {
    this.themed = now;
  }
  /** Sync itself changed the layouts: not an edit of this device. */
  presetsApplied(list: readonly LayoutPreset[]): void {
    this.layouts = list;
  }
}

export const FLAG_KEY = 'openwick.sync.v1';
/** Sync is turned on here, so what is on this device may come from another one. */
export const syncIsOn = (): boolean => !!readJson<{ on?: boolean }>(FLAG_KEY)?.on;

export const NOTES_KEY = 'openwick.sync.notes.v1';
export const notes = new LocalNotes(
  () => readJson<Notes>(NOTES_KEY),
  (n) => writeJson(NOTES_KEY, n),
);
