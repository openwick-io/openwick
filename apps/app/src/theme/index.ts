/**
 * Themes. Every theme, the built-in ones included, is a TOML file (docs/THEMES.md) that is parsed,
 * resolved and then applied as CSS custom properties plus a chart palette.
 */
import { parseTheme } from './format';
import { resolveTheme, type ResolvedTheme } from './resolve';
import darkToml from './themes/dark.toml?raw';
import lightToml from './themes/light.toml?raw';

export { parseTheme, ThemeError, THEME_ID } from './format';
export type { ThemeBase, ThemeFile, ThemeMeta } from './format';
export { resolveTheme } from './resolve';
export type { ResolvedTheme } from './resolve';

export const DEFAULT_THEME_ID = 'dark';

/** Parses and resolves a theme file; throws `ThemeError` when it is not usable. */
export function loadTheme(toml: string): { theme: ResolvedTheme; warnings: string[] } {
  const { theme, warnings } = parseTheme(toml);
  return { theme: resolveTheme(theme), warnings };
}

/** The themes that ship with the app, in menu order. */
export const BUILTIN_THEMES: readonly ResolvedTheme[] = [darkToml, lightToml].map(
  (toml) => loadTheme(toml).theme,
);

const registry = new Map<string, ResolvedTheme>(BUILTIN_THEMES.map((t) => [t.meta.id, t]));

/** Every available theme: the built-in ones first. */
export function listThemes(): ResolvedTheme[] {
  return [...registry.values()];
}

/** The theme with this id, or the default theme when it is not available (e.g. uninstalled). */
export function getTheme(id: string): ResolvedTheme {
  return registry.get(id) ?? (registry.get(DEFAULT_THEME_ID) as ResolvedTheme);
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
