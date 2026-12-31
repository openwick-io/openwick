import { normalizeSymbolId } from '../data';

/**
 * Folders of the watchlist. The watchlist itself stays a plain list of markets in their order; this says which of them are in a
 * folder. It is one list, so that two devices can change different things in it at the same time (sync/merge.ts):
 * the folders in the order they are shown, then the place of every market that is in one, sorted by its id.
 * A place whose folder or market is missing is ignored and not repaired: the rest may still be on its way from another device.
 */
export type WatchFolder = { id: string; name: string };
export type WatchPlace = { id: string; in: string };
export type WatchEntry = WatchFolder | WatchPlace;

export const MAX_FOLDERS = 100;
export const MAX_ENTRIES = 1000;
export const MAX_FOLDER_NAME = 40;

const FOLDER_ID = /^f-[a-z0-9]{8,20}$/;
export const isFolder = (e: WatchEntry): e is WatchFolder => 'name' in e;
const isPlace = (e: WatchEntry): e is WatchPlace => 'in' in e;

/** The entry if it is in order, otherwise null. Without anything it does not know. */
export function cleanEntry(v: unknown): WatchEntry | null {
  if (typeof v !== 'object' || v === null) return null;
  const { id, name, in: folder } = v as Record<string, unknown>;
  if (typeof id !== 'string') return null;
  if (FOLDER_ID.test(id))
    return typeof name === 'string' && name && folderName(name) === name ? { id, name } : null;
  return normalizeSymbolId(id) === id && typeof folder === 'string' && FOLDER_ID.test(folder)
    ? { id, in: folder }
    : null;
}
/** Always the same order for the same content, so that devices do not send it back and forth. */
export const ordered = (list: readonly WatchEntry[]): WatchEntry[] => [
  ...list.filter(isFolder),
  ...list.filter(isPlace).sort((a, b) => (a.id < b.id ? -1 : 1)),
];
export function sanitizeEntries(raw: unknown): WatchEntry[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<string, WatchEntry>();
  for (const v of raw) {
    const e = cleanEntry(v);
    if (e && !out.has(e.id)) out.set(e.id, e);
  }
  return ordered([...out.values()]).slice(0, MAX_ENTRIES);
}
export const folderName = (text: string): string =>
  [...text.replace(/\s+/g, ' ').trim()].slice(0, MAX_FOLDER_NAME).join('').trim();

export interface Grouped {
  folders: (WatchFolder & { symbols: string[] })[];
  /** Markets in no folder. */
  loose: string[];
}
export function group(symbols: readonly string[], entries: readonly WatchEntry[]): Grouped {
  const folders = entries.filter(isFolder).map((f) => ({ ...f, symbols: [] as string[] }));
  const byId = new Map(folders.map((f) => [f.id, f]));
  const place = new Map(entries.filter(isPlace).map((e) => [e.id, e.in]));
  const loose: string[] = [];
  for (const s of symbols) (byId.get(place.get(s) ?? '')?.symbols ?? loose).push(s);
  return { folders, loose };
}

export interface Watch {
  watchlist: string[];
  watchFolders: WatchEntry[];
}
/** Next to which row something is dropped. */
export interface Beside {
  id: string;
  after: boolean;
}
function insert<T>(list: T[], item: T, at: number): T[] {
  return at < 0 ? [...list, item] : [...list.slice(0, at), item, ...list.slice(at)];
}
const indexFor = (ids: string[], to?: Beside) => {
  const i = to ? ids.indexOf(to.id) : -1;
  return i < 0 ? -1 : i + (to!.after ? 1 : 0);
};

/** Puts a market into a folder, or in none (null). Without `to` at its end. Adds it if it is not on the list yet. */
export function placeSymbol(w: Watch, id: string, folder: string | null, to?: Beside): Watch {
  if (to?.id === id) return w;
  const rest = w.watchlist.filter((x) => x !== id);
  const entries = w.watchFolders.filter((e) => e.id !== id);
  return {
    watchlist: insert(rest, id, indexFor(rest, to)),
    watchFolders: folder ? ordered([...entries, { id, in: folder }]) : entries,
  };
}
export const removeSymbol = (w: Watch, id: string): Watch => ({
  watchlist: w.watchlist.filter((x) => x !== id),
  watchFolders: w.watchFolders.filter((e) => e.id !== id),
});
export function addFolder(w: Watch, id: string, name: string): Watch {
  const clean = folderName(name);
  if (!clean || w.watchFolders.filter(isFolder).length >= MAX_FOLDERS) return w;
  return { ...w, watchFolders: ordered([...w.watchFolders, { id, name: clean }]) };
}
export function renameFolder(w: Watch, id: string, name: string): Watch {
  const clean = folderName(name);
  if (!clean) return w;
  return { ...w, watchFolders: w.watchFolders.map((e) => (e.id === id ? { id, name: clean } : e)) };
}
/** Its markets stay on the watchlist. */
export const removeFolder = (w: Watch, id: string): Watch => ({
  ...w,
  watchFolders: w.watchFolders.filter((e) => e.id !== id && !(isPlace(e) && e.in === id)),
});
/** Without `to` it becomes the last one. */
export function moveFolder(w: Watch, id: string, to?: Beside): Watch {
  const f = w.watchFolders.filter(isFolder).find((e) => e.id === id);
  if (!f || to?.id === id) return w;
  const rest = w.watchFolders.filter((e) => e.id !== id);
  const folders = rest.filter(isFolder);
  const at = indexFor(
    folders.map((x) => x.id),
    to,
  );
  return { ...w, watchFolders: [...insert(folders, f, at), ...rest.filter(isPlace)] };
}
export function newFolderId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `f-${[...bytes].map((b) => (b % 36).toString(36)).join('')}`;
}
