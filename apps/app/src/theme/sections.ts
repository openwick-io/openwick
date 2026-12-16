/**
 * How the theme picker lists themes: one fixed order for installed and not yet downloaded themes
 * alike, so choosing a theme never moves its card.
 */
import type { ThemeBase } from './format';
import type { Swatch, ThemeEntry } from './catalogue';
import type { ResolvedTheme } from './resolve';
import type { ThemeSource } from './index';

export interface ThemeItem {
  id: string;
  name: string;
  base: ThemeBase;
  description: string;
  swatch: Swatch;
  /** False for a catalogue theme that is downloaded when it is first chosen. */
  installed: boolean;
  /** The catalogue has another version than the installed one. */
  update: boolean;
}

/** One card: a theme, or several variants of one theme ("Catppuccin Frappé", "… Mocha"). */
export interface ThemeGroup {
  name: string;
  items: { item: ThemeItem; label: string }[];
}

export interface ThemeSections {
  dark: ThemeGroup[];
  light: ThemeGroup[];
  /** Imported from a file. */
  own: ThemeGroup[];
}

export interface InstalledTheme {
  theme: ResolvedTheme;
  source: ThemeSource | 'builtin';
}

const swatchOf = (css: ResolvedTheme['css']): Swatch => {
  const v = (name: string) => String(css[`--${name}` as keyof typeof css]);
  return {
    bg: v('bg'),
    surface: v('surface'),
    text: v('text'),
    accent: v('accent'),
    up: v('up'),
    down: v('down'),
  };
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
const single = (item: ThemeItem): ThemeGroup => ({
  name: item.name,
  items: [{ item, label: item.name }],
});

/** Themes that share their first word become one card; every other theme is a card of its own. */
function grouped(items: ThemeItem[]): ThemeGroup[] {
  const families = new Map<string, ThemeItem[]>();
  for (const item of items) {
    const [first = ''] = item.name.split(' ');
    families.set(first, [...(families.get(first) ?? []), item]);
  }
  return [...families].flatMap(([first, members]) =>
    members.length > 1 && members.every((m) => m.name.length > first.length + 1)
      ? [
          {
            name: first,
            items: members
              .sort(byName)
              .map((item) => ({ item, label: item.name.slice(first.length + 1) })),
          },
        ]
      : members.map(single),
  );
}

export function themeSections(
  installed: readonly InstalledTheme[],
  entries: readonly ThemeEntry[],
): ThemeSections {
  const listed = new Map(entries.map((e) => [e.id, e]));
  const items = installed.map(({ theme: { meta, css }, source }) => ({
    source,
    item: {
      id: meta.id,
      name: meta.name,
      base: meta.base,
      description: meta.description ?? '',
      swatch: swatchOf(css),
      installed: true,
      update:
        source === 'catalogue' &&
        listed.has(meta.id) &&
        listed.get(meta.id)?.version !== meta.version,
    } satisfies ThemeItem,
  }));
  const have = new Set(items.map(({ item }) => item.id));
  const shared: ThemeItem[] = [
    ...items.filter((i) => i.source === 'catalogue').map((i) => i.item),
    ...entries
      .filter((e) => !have.has(e.id))
      .map((e) => ({
        id: e.id,
        name: e.name,
        base: e.base,
        description: e.description,
        swatch: e.swatch,
        installed: false,
        update: false,
      })),
  ];
  const section = (base: ThemeBase) => [
    ...items
      .filter((i) => i.source === 'builtin' && i.item.base === base)
      .map((i) => single(i.item)),
    ...grouped(shared.filter((t) => t.base === base)).sort(byName),
  ];
  return {
    dark: section('dark'),
    light: section('light'),
    own: items
      .filter((i) => i.source === 'file')
      .map((i) => single(i.item))
      .sort(byName),
  };
}

/** Keeps the cards with a theme whose name contains `query`; a base hides the other one. */
export function filterGroups(groups: ThemeGroup[], query: string, base?: ThemeBase): ThemeGroup[] {
  const q = query.trim().toLowerCase();
  return groups.filter(({ items }) =>
    items.some(({ item }) => (!base || item.base === base) && item.name.toLowerCase().includes(q)),
  );
}
