import type { Drawing } from '@openwick/chart';
import type { WatchEntry } from '../state/watchFolders';
import { canonical, same } from './json';

/**
 * Merging, always from three versions: the last one both sides had (`base`), this device and the server. Rules:
 * - Something that is missing is not deleted. Only an entry in `removed` deletes.
 * - Changed on one side: that side wins. Changed on both: the later edit wins and the other one is returned as `lost`.
 * - Changed here and deleted there: the change wins.
 * `base` is null in a first sync, and when this device cannot be sure what it had.
 */
export interface ListDoc<T extends { id: string }> {
  items: T[];
  /** Time of the last edit, by drawing. */
  t: Record<string, number>;
  /** Deleted drawings and when. Kept for good: a device that was offline for months still has them. */
  removed: Record<string, number>;
}
export type DrawingsDoc = ListDoc<Drawing>;
/** The markets of the watchlist, in order. */
export type WatchDoc = ListDoc<{ id: string }>;
/** Its folders, and which market is in which. */
export type FoldersDoc = ListDoc<WatchEntry>;
/** Enough for years, and small enough for one record. */
export const MAX_REMOVED = 5000;

type Side<T> = { d: T; t: number } | { gone: number } | null;

function sides<T extends { id: string }>(doc: ListDoc<T> | null): (id: string) => Side<T> {
  const byId = new Map(doc?.items.map((d) => [d.id, d]));
  return (id) => {
    const d = byId.get(id);
    if (d) return { d, t: doc?.t[id] ?? 0 };
    const gone = doc?.removed[id];
    return gone === undefined ? null : { gone };
  };
}
const equal = <T>(a: Side<T>, b: Side<T>) =>
  a === null || b === null
    ? a === b
    : 'gone' in a || 'gone' in b
      ? 'gone' in a && 'gone' in b
      : same(a.d, b.d);
const timeOf = <T>(s: NonNullable<Side<T>>) => ('gone' in s ? s.gone : s.t);
/** The later one; for equal times every device has to choose the same. */
function later<T>(l: NonNullable<Side<T>>, r: NonNullable<Side<T>>): NonNullable<Side<T>> {
  if (timeOf(l) !== timeOf(r)) return timeOf(l) > timeOf(r) ? l : r;
  if ('gone' in l || 'gone' in r) return 'gone' in l ? l : r;
  return canonical(l.d) > canonical(r.d) ? l : r;
}

export function mergeList<T extends { id: string }>(
  base: ListDoc<T> | null,
  local: ListDoc<T>,
  remote: ListDoc<T> | null,
): { doc: ListDoc<T>; lost: T[] } {
  const [ofBase, ofLocal, ofRemote] = [sides(base), sides(local), sides(remote)];
  const lost: T[] = [];
  const pick = (id: string): Side<T> => {
    const b = ofBase(id);
    const l = ofLocal(id) ?? b; // missing without a deletion: as it was
    const r = ofRemote(id) ?? b;
    if (!l || !r) return l ?? r;
    if (equal(l, r)) return timeOf(l) >= timeOf(r) ? l : r;
    if (b && equal(l, b)) return r;
    if (b && equal(r, b)) return l;
    if (b && ('gone' in l || 'gone' in r)) return 'gone' in l ? r : l;
    const win = later(l, r);
    const other = win === l ? r : l;
    if (!('gone' in win) && !('gone' in other)) lost.push(other.d);
    return win;
  };
  // The order is what lies on top. It follows the server, unless only this device changed it.
  const ids = (d: ListDoc<T> | null) => d?.items.map((x) => x.id) ?? [];
  const first = remote && !(base && same(ids(remote), ids(base))) ? remote : local;
  const order = new Set([
    ...ids(first),
    ...ids(local),
    ...ids(remote),
    ...ids(base),
    ...[base, local, remote].flatMap((d) => Object.keys(d?.removed ?? {})),
  ]);
  const doc: ListDoc<T> = { items: [], t: {}, removed: {} };
  const gone: [string, number][] = [];
  for (const id of order) {
    const s = pick(id);
    if (!s) continue;
    if ('gone' in s) gone.push([id, s.gone]);
    else {
      doc.items.push(s.d);
      if (s.t) doc.t[id] = s.t;
    }
  }
  gone.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  doc.removed = Object.fromEntries(gone.slice(0, MAX_REMOVED));
  return { doc, lost };
}
/** An edit made on the basis of `shown`, applied to what is stored by now. Returns `edited` itself if nothing else changed. */
export function withOthers<T extends { id: string }>(
  shown: readonly T[],
  edited: T[],
  stored: readonly T[],
): T[] {
  if (same(shown, stored)) return edited;
  const before = new Map(shown.map((d) => [d.id, d]));
  const now = new Map(stored.map((d) => [d.id, d]));
  const here = new Set(edited.map((d) => d.id));
  return [
    ...edited.flatMap((d) => {
      if (!same(before.get(d.id), d)) return [d]; // edited here
      const other = now.get(d.id);
      return other ? [other] : [];
    }),
    ...stored.filter((d) => !here.has(d.id) && !before.has(d.id)),
  ];
}
/** Whether two versions mean the same (edit times alone do not count). */
export const sameList = <T extends { id: string }>(
  a: ListDoc<T> | null,
  b: ListDoc<T> | null,
): boolean =>
  same(a?.items ?? [], b?.items ?? []) &&
  same(Object.keys(a?.removed ?? {}).sort(), Object.keys(b?.removed ?? {}).sort());

/** A whole thing with a name (layout, script, project), or that it was deleted. */
export type Doc<T> = { item: T; t: number } | { gone: number };
/** What differs between the kinds. */
export interface Rules<T> {
  equal(a: T, b: T): boolean;
  /** Changed on both sides: one version with both changes, or null when that is not possible. `base` is null in a first sync. */
  join(base: T | null, mine: T, theirs: T): T | null;
}
export const sameDoc = <T>(
  a: Doc<T> | null,
  b: Doc<T> | null,
  equal: (a: T, b: T) => boolean,
): boolean =>
  a === null || b === null
    ? a === b
    : 'gone' in a || 'gone' in b
      ? 'gone' in a && 'gone' in b
      : equal(a.item, b.item);

export function mergeDoc<T>(
  rules: Rules<T>,
  base: Doc<T> | null,
  local: Doc<T> | null,
  remote: Doc<T> | null,
): { doc: Doc<T> | null; lost: T | null; both: T | null } {
  const eq = (a: Doc<T> | null, b: Doc<T> | null) => sameDoc(a, b, rules.equal);
  const l = local ?? base;
  const r = remote ?? base;
  const done = (doc: Doc<T> | null) => ({ doc, lost: null, both: null });
  if (!l || !r || eq(l, r)) return done(l ?? r);
  if (base && eq(l, base)) return done(r);
  if (base && eq(r, base)) return done(l);
  if ('gone' in l || 'gone' in r) {
    if (base) return done('gone' in l ? r : l);
    const at = (x: Doc<T>) => ('gone' in x ? x.gone : x.t);
    const win = at(l) === at(r) ? ('gone' in l ? l : r) : at(l) > at(r) ? l : r;
    // This device does not know if the deletion was about this version, so it can be brought back.
    const other = win === l ? r : l;
    return { doc: win, lost: 'gone' in win && 'item' in other ? other.item : null, both: null };
  }
  const item = rules.join(base && 'item' in base ? base.item : null, l.item, r.item);
  if (item) return done({ item, t: Math.max(l.t, r.t) });
  // Changed on both devices: the server's stays and this one becomes a second one.
  if (base) return { doc: r, lost: null, both: l.item };
  const mine = l.t !== r.t ? l.t > r.t : canonical(l.item) > canonical(r.item);
  return { doc: mine ? l : r, lost: (mine ? r : l).item, both: null };
}
