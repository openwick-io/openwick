import { describe, expect, it } from 'vitest';
import snapshotJson from '../generated/themes-snapshot.json';
import { parseIndex, type ThemesSnapshot } from './catalogue';
import { BUILTIN_THEMES, loadTheme } from './index';
import { filterGroups, themeSections, type InstalledTheme, type ThemeGroup } from './sections';

const snapshot = snapshotJson as unknown as ThemesSnapshot;
const entries = parseIndex(snapshot.index);
const builtin: InstalledTheme[] = BUILTIN_THEMES.map((theme) => ({ theme, source: 'builtin' }));
const bundled = (id: string) => loadTheme(snapshot.sources[id] as string).theme;
const names = (groups: ThemeGroup[]) => groups.map((g) => g.name);

describe('theme sections', () => {
  it('splits by base: the built-in theme first, then by name', () => {
    const s = themeSections(builtin, entries);
    expect(names(s.dark)[0]).toBe('Dark');
    expect(names(s.light)[0]).toBe('Light');
    for (const list of [names(s.dark).slice(1), names(s.light).slice(1)])
      expect(list).toEqual([...list].sort((a, b) => a.localeCompare(b)));
    expect(s.own).toEqual([]);
  });

  it('lists every theme exactly once', () => {
    const s = themeSections([...builtin, { theme: bundled('nord'), source: 'catalogue' }], entries);
    const ids = [...s.dark, ...s.light, ...s.own].flatMap((g) => g.items.map((i) => i.item.id));
    expect(ids.sort()).toEqual(['dark', 'light', ...entries.map((e) => e.id)].sort());
  });

  it('keeps a theme in its place when it is installed', () => {
    const before = themeSections(builtin, entries);
    const after = themeSections(
      [...builtin, { theme: bundled('nord'), source: 'catalogue' }],
      entries,
    );
    expect(names(after.dark)).toEqual(names(before.dark));
  });

  it('shows variants of one theme with the same base as one card', () => {
    const s = themeSections(builtin, entries);
    const family = s.dark.find((g) => g.name === 'Catppuccin');
    expect(family?.items.map((i) => i.label)).toEqual(['Frappé', 'Macchiato', 'Mocha']);
    expect(names(s.light)).toContain('Catppuccin Latte');
  });

  it('puts imported themes into their own section and still lists installed ones offline', () => {
    const s = themeSections(
      [
        ...builtin,
        { theme: bundled('dracula'), source: 'file' },
        { theme: bundled('nord'), source: 'catalogue' },
      ],
      [],
    );
    expect(names(s.own)).toEqual(['Dracula']);
    expect(names(s.dark)).toEqual(['Dark', 'Nord']);
  });

  it('reports an update only for catalogue themes with another version', () => {
    const newer = entries.map((e) => (e.id === 'nord' ? { ...e, version: '9.0.0' } : e));
    const find = (source: 'catalogue' | 'file') => {
      const s = themeSections([...builtin, { theme: bundled('nord'), source }], newer);
      return [...s.dark, ...s.own].flatMap((g) => g.items).find((i) => i.item.id === 'nord')?.item;
    };
    expect(find('catalogue')?.update).toBe(true);
    expect(find('file')?.update).toBe(false);
  });

  it('filters by name and base', () => {
    const { dark, light } = themeSections(builtin, entries);
    expect(names(filterGroups(dark, 'mocha'))).toEqual(['Catppuccin']);
    expect(names(filterGroups(dark, ' NORD '))).toEqual(['Nord']);
    expect(filterGroups(light, '', 'dark')).toEqual([]);
  });
});
