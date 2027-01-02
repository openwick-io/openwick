import type { Drawing } from '@openwick/chart';
import { DEFAULT_WATCHLIST, migrateSymbolList } from '../data';
import { marketName } from '../state/oldNames';
import { sanitizeEntries, type WatchEntry } from '../state/watchFolders';
import { DEFAULT_THEME_ID, type ThemePack } from '../theme';
import { canSync, isUnusedPaper, parsePaper, type Kept, type PaperAccount } from './records';
import { compress, decompress } from './codec';
import {
  Busy,
  isDefaultWatchlist,
  isSyncedMarket,
  MAX_WATCHED,
  StorageFull,
  type Host,
  type KeptEntry,
  type Store,
} from './engine';
import { ITEM_KINDS, ITEMS, type ItemKind, type Items } from './items';
import { nameFrom, same } from './json';
import { NO_NOTES, type LocalNotes } from './notes';

/** Everything sync could change on this device, saved on the device before it does. The last three are kept. */
export interface Backup {
  id: string;
  at: number;
  /** Before sync was turned on, before switching to another account, or before another backup was restored. */
  why: 'sync' | 'account' | 'restore';
  /** The account these were synced with; empty: none yet. */
  owner: string;
  drawings: number;
  layouts: number;
  scripts: number;
  projects: number;
  /** Markets in the watchlist, if the user has one of their own. */
  markets: number;
  /** With a paper trading account that was used. */
  paper?: boolean;
}
interface Content {
  drawings: Record<string, Drawing[]>;
  items: { [K in ItemKind]: Items[K][] };
  watchlist: string[];
  /** Folders of the watchlist. Not in backups of older versions. */
  folders?: WatchEntry[];
  paper?: PaperAccount | null;
  /** Only before another account takes over this device. */
  theme?: ThemePack | null;
}
type Saved = Omit<Backup, 'id'> & { data: Uint8Array };

const KEEP = 3;
/** Never sent anywhere, and as large as what this device can hold. */
const MAX_SIZE = 256 * 1024 * 1024;

export async function backups(store: Store): Promise<(Backup & { data: Uint8Array })[]> {
  return [...(await store.load())]
    .filter(([k]) => k.startsWith('b/'))
    .map(([id, v]) => ({ id, ...(v as Saved) }))
    .sort((a, b) => b.at - a.at);
}

export async function backUp(
  store: Store,
  host: Host,
  why: Backup['why'],
  owner = '',
  now = Date.now(),
): Promise<void> {
  const drawings = Object.fromEntries(
    host
      .markets()
      .map((m): [string, Drawing[]] => [m, host.readDrawings(m)])
      .filter(([, items]) => items.length),
  );
  const items: Content['items'] = {
    layout: [...host.readItems('layout')],
    script: host.readItems('script'),
    installed: host.readItems('installed'),
    project: host.readItems('project'),
  };
  if (why === 'account') {
    // The charts that are open are replaced as well: they come back as a layout.
    const open = host.setup();
    items.layout.push({ ...open, id: `lp-${nameFrom(open)}`, name: 'Open charts' });
  }
  const all = host.readWatchlist();
  const folders = host.readFolders();
  // The default list, sorted into folders, is one of their own.
  const watchlist = isDefaultWatchlist(all) && !folders.length ? [] : all;
  const used = parsePaper(host.readPaper());
  const paper = used && !isUnusedPaper(used) ? used : null;
  const content: Content = { drawings, items, watchlist, folders, paper };
  if (why === 'account') content.theme = host.readTheme();
  const count = Object.values(drawings).reduce((n, l) => n + l.length, 0);
  if (
    !count &&
    !ITEM_KINDS.some((k) => items[k].length) &&
    !watchlist.length &&
    !folders.length &&
    !paper
  )
    return;
  const data = await compress(content);
  const old = await backups(store);
  if (old[0] && same([...old[0].data], [...data])) return; // nothing changed since
  const at = Math.max(now, (old[0]?.at ?? 0) + 1);
  const saved: Saved = {
    at,
    why,
    owner,
    drawings: count,
    layouts: items.layout.length,
    scripts: items.script.length + items.installed.length,
    projects: items.project.length,
    markets: watchlist.length,
    paper: !!paper,
    data,
  };
  await store.save(
    new Map<string, unknown>([
      [`b/${at}`, saved],
      ...old.slice(KEEP - 1).map((b): [string, unknown] => [b.id, undefined]),
    ]),
  );
}

/** Brings back everything in the backup. What was added since then stays. These are edits like any other, so they sync. */
export async function restoreBackup(
  store: Store,
  host: Host,
  notes: LocalNotes,
  id: string,
  owner = '',
): Promise<void> {
  const saved = (await backups(store)).find((b) => b.id === id);
  if (!saved) throw new Error('This backup is not there any more.');
  const content = (await decompress(saved.data, MAX_SIZE)) as Content;
  const { drawings, items, watchlist, folders = [], paper, theme } = content;
  await backUp(store, host, 'restore', owner);
  const add = <T extends { id: string }>(now: T[], old: T[]): T[] => {
    const back = new Map(old.map((x) => [x.id, x]));
    const here = new Set(now.map((x) => x.id));
    return [...now.map((x) => back.get(x.id) ?? x), ...old.filter((x) => !here.has(x.id))];
  };
  for (const [name, old] of Object.entries(drawings)) {
    const market = marketName(name);
    const now = host.readDrawings(market);
    const next = add(now, old);
    if (same(now, next)) continue;
    if (!host.writeDrawings(market, next)) throw new StorageFull();
    notes.drawings(market, now, next);
  }
  if (paper) await restorePaper(store, host, notes, paper);
  const all = host.readWatchlist();
  const sorted = host.readFolders();
  const watched = isDefaultWatchlist(all) && !sorted.length ? all.filter((x) => !canSync(x)) : all;
  const more = [...new Set([...watched, ...watchlist])].slice(0, MAX_WATCHED);
  if (more.length > watched.length) {
    notes.watchlistApplied(watched); // only the additions are an edit
    notes.watchlist(more);
    if (!host.writeWatchlist(more)) throw new StorageFull();
  }
  const nextFolders = sanitizeEntries(add(sorted, folders));
  if (!same(sorted, nextFolders)) {
    notes.foldersApplied(sorted);
    notes.folders(nextFolders);
    if (!host.writeFolders(nextFolders)) throw new StorageFull();
  }
  const themed = host.readTheme();
  if (theme && !same(themed, theme)) {
    if (themed) notes.themeApplied(themed);
    notes.theme(theme);
    if (!host.writeTheme(theme)) throw new StorageFull();
  }
  const bring = <K extends ItemKind>(kind: K) => {
    const now = host.readItems(kind);
    const next = add<Items[K]>(now, items[kind]).slice(0, Math.max(ITEMS[kind].max, now.length));
    if (same(now, next)) return;
    if (kind === 'layout') notes.presets(next as Items['layout'][]);
    else notes.workspace(kind, now, next);
    write(host, kind, next);
  };
  ITEM_KINDS.forEach(bring);
}

function write<K extends ItemKind>(host: Host, kind: K, list: Items[K][]): void {
  const done = host.writeItems(kind, list, new Map());
  if (done === 'busy') throw new Busy();
  if (done === 'full') throw new StorageFull();
}

/** Two accounts cannot be added up: if one is in use here, the old one goes to the older versions, where it can be chosen. */
async function restorePaper(
  store: Store,
  host: Host,
  notes: LocalNotes,
  paper: PaperAccount,
): Promise<void> {
  const raw = host.readPaper();
  const now = parsePaper(raw);
  if (same(now, paper)) return;
  if (!now || isUnusedPaper(now)) {
    const done = await host.swapPaper(raw, JSON.stringify(paper));
    if (done === 'full') throw new StorageFull();
    if (done === 'done') return notes.paper(true);
  }
  await keepPaper(store, paper);
}
export async function keepPaper(store: Store, account: PaperAccount): Promise<void> {
  const kept: Kept = { kind: 'paper', account };
  const entry: KeptEntry = { kept, at: Date.now(), rev: 0 };
  await store.save(new Map([[`k/${nameFrom(kept)}`, entry]]));
}

/** Makes room for the data of another account. Nothing of this counts as deleted by the user. `workspace`: scripts and projects too. */
export async function clearDevice(
  host: Host,
  notes: LocalNotes,
  workspace: boolean,
): Promise<void> {
  const { mark = 0, far = [] } = notes.get() ?? {};
  if (!notes.set({ ...NO_NOTES, mark, far })) throw new StorageFull();
  for (const m of host.markets())
    if (isSyncedMarket(m) && host.readDrawings(m).length && !host.writeDrawings(m, []))
      throw new StorageFull();
  for (const kind of ITEM_KINDS)
    if ((workspace || kind === 'layout') && host.readItems(kind).length) write(host, kind, []);
  for (let raw = host.readPaper(); raw !== null; raw = host.readPaper())
    if ((await host.swapPaper(raw, null)) === 'full') throw new StorageFull();
  const files = host.readWatchlist().filter((x) => !canSync(x));
  if (!host.writeWatchlist([...migrateSymbolList(DEFAULT_WATCHLIST), ...files]))
    throw new StorageFull();
  if (!host.writeFolders([])) throw new StorageFull();
  if (!host.writeTheme({ id: DEFAULT_THEME_ID })) throw new StorageFull();
  if (!host.resetSetup()) throw new StorageFull();
}
