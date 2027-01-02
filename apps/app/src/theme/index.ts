/**
 * Themes. Every theme, the built-in ones included, is a TOML file (docs/THEMES.md) that is parsed,
 * resolved and then applied as CSS custom properties plus a chart palette.
 */
import { useSyncExternalStore } from 'react';
import { readJson, writeJson } from '../lib/storage';
import { ThemeError, parseTheme } from './format';
import { resolveTheme, type ResolvedTheme } from './resolve';
import darkToml from './themes/dark.toml?raw';
import lightToml from './themes/light.toml?raw';

export { parseTheme, ThemeError, THEME_ID } from './format';
export type { ThemeBase, ThemeFile, ThemeMeta } from './format';
export { resolveTheme } from './resolve';
export type { ResolvedTheme } from './resolve';

export const DEFAULT_THEME_ID = 'dark';
/** localStorage: the theme files the user installed, by id. */
export const THEMES_KEY = 'openwick.themes';

/** Where an installed theme came from: the themes repository or a file the user picked. */
export type ThemeSource = 'catalogue' | 'file';
interface StoredTheme {
  toml: string;
  source: ThemeSource;
}

/** Parses and resolves a theme file; throws `ThemeError` when it is not usable. */
export function loadTheme(toml: string): { theme: ResolvedTheme; warnings: string[] } {
  const { theme, warnings } = parseTheme(toml);
  return { theme: resolveTheme(theme), warnings };
}

/** The themes that ship with the app, in menu order. */
export const BUILTIN_THEMES: readonly ResolvedTheme[] = [darkToml, lightToml].map(
  (toml) => loadTheme(toml).theme,
);
const builtin = new Set(BUILTIN_THEMES.map((t) => t.meta.id));
export const isBuiltinTheme = (id: string) => builtin.has(id);

// ---------------------------------------------------------------- installed themes
const installed = new Map<string, { theme: ResolvedTheme; source: ThemeSource }>();
let revision = 0;
const listeners = new Set<() => void>();

function readStored(): Record<string, StoredTheme> {
  const raw = readJson<Record<string, StoredTheme>>(THEMES_KEY);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

/** Loads the installed themes from storage. A stored file that no longer parses is skipped. */
export function reloadInstalledThemes(): void {
  installed.clear();
  for (const [id, entry] of Object.entries(readStored())) {
    if (builtin.has(id) || typeof entry?.toml !== 'string') continue;
    try {
      const { theme } = loadTheme(entry.toml);
      if (theme.meta.id === id)
        installed.set(id, { theme, source: entry.source === 'file' ? 'file' : 'catalogue' });
    } catch {
      /* written by a newer or older app: leave it in storage, do not offer it */
    }
  }
  changed();
}

function changed() {
  revision++;
  for (const l of listeners) l();
}

/**
 * Validates a theme file and installs it, replacing an installed theme with the same id.
 * Throws `ThemeError` when the file is not a usable theme.
 */
export function installTheme(
  toml: string,
  source: ThemeSource,
): { theme: ResolvedTheme; warnings: string[] } {
  const loaded = loadTheme(toml);
  const id = loaded.theme.meta.id;
  if (builtin.has(id))
    throw new ThemeError([`"${id}" is a built-in theme: give the theme another id`]);
  writeJson(THEMES_KEY, { ...readStored(), [id]: { toml, source } satisfies StoredTheme });
  installed.set(id, { theme: loaded.theme, source });
  changed();
  return loaded;
}

/** A theme as it travels to another device: by its id, and with its file unless it is a built-in one. */
export interface ThemePack {
  id: string;
  toml?: string;
  source?: ThemeSource;
}
/** Null: this theme is not on this device (any more). */
export function packTheme(id: string): ThemePack | null {
  if (builtin.has(id)) return { id };
  const own = installed.has(id) ? readStored()[id] : undefined;
  return own ? { id, toml: own.toml, source: own.source === 'file' ? 'file' : 'catalogue' } : null;
}
/** What another device sent. Null: made for a newer app, or not in order. */
export function checkThemePack(raw: unknown): ThemePack | null {
  const { id, toml, source } = (raw ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string') return null;
  if (builtin.has(id)) return { id };
  if (typeof toml !== 'string' || (source !== 'file' && source !== 'catalogue')) return null;
  try {
    return loadTheme(toml).theme.meta.id === id ? { id, toml, source } : null;
  } catch {
    return null;
  }
}
/** False when there is no room for it. */
export function unpackTheme({ id, toml, source }: ThemePack): boolean {
  if (toml === undefined || readStored()[id]?.toml === toml) return true;
  installTheme(toml, source ?? 'catalogue');
  return readStored()[id]?.toml === toml;
}

export function removeTheme(id: string): void {
  if (!installed.delete(id)) return;
  const stored = readStored();
  delete stored[id];
  writeJson(THEMES_KEY, stored);
  changed();
}

/** Every available theme: the built-in ones first, then the installed ones by name. */
export function listThemes(): ResolvedTheme[] {
  const own = [...installed.values()].map((e) => e.theme);
  return [...BUILTIN_THEMES, ...own.sort((a, b) => a.meta.name.localeCompare(b.meta.name))];
}

/** The theme with this id, or the default theme when it is not available (e.g. uninstalled). */
export function getTheme(id: string): ResolvedTheme {
  return (
    BUILTIN_THEMES.find((t) => t.meta.id === id) ??
    installed.get(id)?.theme ??
    (BUILTIN_THEMES[0] as ResolvedTheme)
  );
}

export const themeSource = (id: string): ThemeSource | 'builtin' =>
  builtin.has(id) ? 'builtin' : (installed.get(id)?.source ?? 'builtin');

/** Changes whenever a theme is installed, updated or removed; use it as an effect dependency. */
export function useThemeRevision(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => revision,
  );
}

/**
 * Applies a theme to the document. `data-theme` carries the base (`dark` / `light`), which the
 * stylesheet uses for shadows and `color-scheme`; `data-theme-id` changes on every switch, so
 * canvas code can observe it.
 */
export function applyTheme(theme: ResolvedTheme, root: HTMLElement = document.documentElement) {
  root.dataset.theme = theme.meta.base;
  root.dataset.themeId = theme.meta.id;
  for (const [name, value] of Object.entries(theme.css)) root.style.setProperty(name, value);
}

reloadInstalledThemes();
