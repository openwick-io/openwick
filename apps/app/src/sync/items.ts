import { ENTRY, validatePath, validateSizes } from '@openwick/studio';
import { sanitizeState } from '../scripts/store';
import type { InstalledScript, MyScript } from '../scripts/types';
import { normalizeSymbolId } from '../data';
import { sanitizePresets, type LayoutPreset } from '../state/workspace';
import { MAX_PROJECTS, sanitizeProject, type StudioProject } from '../studio/store';
import { packCharts, unpackCharts } from './codec';
import { isTime, same, sameItem } from './json';
import type { Doc, Rules } from './merge';

/** Things with a name that are saved one by one. All go through the same merge (Engine.mergeItems). */
export interface Items {
  layout: LayoutPreset;
  script: MyScript;
  installed: InstalledScript;
  project: StudioProject;
}
export type ItemKind = keyof Items;
export const ITEM_KINDS: readonly ItemKind[] = ['layout', 'script', 'installed', 'project'];

interface ItemRules<T> extends Rules<T> {
  /** As many as the app keeps. */
  max: number;
  /** What the app itself makes of it. `null`: made by a newer app, or not in order. It is then left alone. */
  clean(raw: unknown): T | null;
}
const VERSION = 1;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
/** Ids are used as keys of objects. */
const okId = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][\w:./@-]{0,99}$/.test(v) && !(v in {});
/** Only if nothing would get lost. */
const whole = <T extends object>(raw: unknown, clean: T | null | undefined): T | null =>
  clean && same(clean, raw) ? clean : null;

/** What the app itself would make of it after a restart, so that both sides compare the same thing. */
export const cleanPreset = (p: unknown): LayoutPreset | null =>
  sanitizePresets([JSON.parse(JSON.stringify(p))])[0] ?? null;

/** More indicators and scripts than this on one chart would only make the app slow. */
const MAX_ON_CHART = 50;
export const okCharts = (p: Pick<LayoutPreset, 'cells'>): boolean =>
  p.cells.every((c) => c.studies.length <= MAX_ON_CHART && c.scripts.length <= MAX_ON_CHART);
/** A newer app may know more exchanges. The app would show another market instead, and that must not get into the account. */
export const knownMarkets = (raw: unknown): boolean =>
  !isObj(raw) ||
  !Array.isArray(raw.cells) ||
  raw.cells.every(
    (c) => !isObj(c) || typeof c.symbol !== 'string' || normalizeSymbolId(c.symbol) !== null,
  );
const cleanLayout = (raw: unknown): LayoutPreset | null => {
  const p = knownMarkets(raw) ? cleanPreset(raw) : null;
  return p && okCharts(p) ? p : null;
};

const okParams = (v: unknown): boolean =>
  Array.isArray(v) &&
  v.length <= 500 &&
  v.every(
    (p) =>
      isObj(p) &&
      typeof p.name === 'string' &&
      ['int', 'float', 'bool', 'string'].includes(p.type as string) &&
      ['number', 'boolean', 'string'].includes(typeof p.default),
  );

/** "1.10.0" is newer than "1.9.0". */
function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(/[.+-]/).map((n) => parseInt(n, 10) || 0)) as [
    number[],
    number[],
  ];
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** Projects are merged file by file. Null: both sides changed the same file. */
function joinProjects(
  base: StudioProject | null,
  mine: StudioProject,
  theirs: StudioProject,
): StudioProject | null {
  if (!base) return null;
  const files: StudioProject['files'] = {};
  const paths = [...Object.keys(theirs.files), ...Object.keys(mine.files)];
  for (const path of new Set([...paths, ...Object.keys(base.files)])) {
    const [b, l, r] = [base.files[path], mine.files[path], theirs.files[path]];
    // Changed on one side and deleted on the other: the change stays.
    const f =
      l === r || r === b ? l : l === b ? r : l === undefined ? r : r === undefined ? l : null;
    if (f === null) return null;
    if (f !== undefined) files[path] = f;
  }
  return ITEMS.project.clean({
    ...theirs,
    name: theirs.name === base.name ? mine.name : theirs.name,
    files,
    updatedAt: Math.max(mine.updatedAt, theirs.updatedAt),
  });
}

export const ITEMS: { [K in ItemKind]: ItemRules<Items[K]> } = {
  layout: { max: 50, clean: cleanLayout, equal: same, join: () => null },
  script: {
    max: Infinity,
    clean: (raw) =>
      isObj(raw) && okId(raw.id) ? whole(raw, sanitizeState({ mine: [raw] }).mine[0]) : null,
    equal: sameItem,
    join: () => null,
  },
  installed: {
    max: Infinity,
    clean: (raw) =>
      isObj(raw) && okId(raw.id) && okParams(raw.params)
        ? whole(raw, sanitizeState({ installed: { [raw.id]: raw } }).installed[raw.id])
        : null,
    equal: sameItem,
    // They come from the library, so the newer version it is.
    join: (_, mine, theirs) => (newer(mine.version, theirs.version) ? mine : theirs),
  },
  project: {
    max: MAX_PROJECTS,
    clean: (raw) => {
      if (!isObj(raw) || !okId(raw.id) || !isObj(raw.files) || !(ENTRY in raw.files)) return null;
      const files = Object.entries(raw.files);
      const others = (path: string) => files.map(([p]) => p).filter((p) => p !== path);
      const ok =
        files.every(([p, body]) => typeof body === 'string' && !validatePath(p, others(p))) &&
        !validateSizes(files.map(([path, body]) => ({ path, body: body as string })));
      return ok ? whole(raw, sanitizeProject(raw)) : null;
    },
    equal: sameItem,
    join: joinProjects,
  },
};

export const packItem = <K extends ItemKind>(
  kind: K,
  d: { item: Items[K]; t: number },
): object => ({
  v: VERSION,
  t: d.t,
  [kind]: kind === 'layout' ? packCharts(d.item as LayoutPreset) : d.item,
});
export function readItem<K extends ItemKind>(
  kind: K,
  raw: unknown,
  name: string,
): Extract<Doc<Items[K]>, { item: unknown }> | null {
  if (!isObj(raw) || raw.v !== VERSION || !isTime(raw.t)) return null;
  const plain = kind === 'layout' ? unpackCharts(raw.layout) : raw[kind];
  const item = isObj(plain) ? ITEMS[kind].clean(plain) : null;
  return item && item.id === name && same(item, plain) ? { item, t: raw.t } : null;
}
