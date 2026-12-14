/**
 * The theme file format: one TOML file per theme (see docs/THEMES.md).
 *
 * A theme is data only. Every value is a colour in a fixed set of syntaxes, so a theme file
 * cannot carry CSS, URLs or code.
 */
import { parse as parseToml } from 'smol-toml';
import { contrast, over, parseColor, type Rgba } from './color';

export const THEME_FORMAT = 1;
/** Theme files are small; anything bigger is not a theme. */
export const MAX_THEME_BYTES = 32 * 1024;
export const THEME_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** `[ui]` keys. Each one is the CSS custom property of the same name (`bg-2` is `--bg-2`). */
export const UI_KEYS = [
  'bg',
  'bg-2',
  'surface',
  'surface-2',
  'surface-3',
  'line',
  'line-2',
  'line-3',
  'text',
  'text-2',
  'muted',
  'faint',
  'accent',
  'accent-ink',
  'accent-text',
  'accent-soft',
  'accent-line',
  'up',
  'up-soft',
  'down',
  'down-soft',
  'info',
  'info-soft',
  'neutral',
  'neutral-soft',
  'warn',
  'overlay',
  'header-bg',
  'grid-line',
  'tip-bg',
  'tip-fg',
  'on-danger',
  'logo-flame',
] as const;
export type UiKey = (typeof UI_KEYS)[number];

/** The `[ui]` keys every theme must set; the rest are derived from them when missing. */
export const REQUIRED_UI_KEYS = ['bg', 'surface', 'text', 'accent', 'up', 'down'] as const;

/** `[chart]` keys: the canvas chart's palette (kebab-case of the chart package's `Theme`). */
export const CHART_KEYS = [
  'background',
  'text',
  'text-muted',
  'grid',
  'axis-border',
  'pane-separator',
  'up',
  'down',
  'volume-up',
  'volume-down',
  'line',
  'area-top',
  'area-bottom',
  'accent',
  'on-accent',
  'crosshair',
  'crosshair-label',
  'on-crosshair-label',
  'selection',
  'buy',
  'sell',
  'close',
  'tooltip-bg',
  'tooltip-text',
] as const;
export type ChartKey = (typeof CHART_KEYS)[number];

/** `[syntax]` keys: script editor highlighting (`keyword` is `--syn-keyword`). */
export const SYNTAX_KEYS = ['keyword', 'function', 'string', 'number', 'builtin'] as const;
export type SyntaxKey = (typeof SYNTAX_KEYS)[number];

export type ThemeBase = 'dark' | 'light';

export interface ThemeMeta {
  id: string;
  name: string;
  /** The built-in look this theme starts from: shadows, `color-scheme` and derived defaults. */
  base: ThemeBase;
  version?: string;
  author?: string;
  license?: string;
  description?: string;
}

export type Palette<K extends string> = Partial<Record<K, Rgba>>;

export interface ThemeFile {
  meta: ThemeMeta;
  ui: Palette<UiKey> & Record<(typeof REQUIRED_UI_KEYS)[number], Rgba>;
  chart: Palette<ChartKey>;
  syntax: Palette<SyntaxKey>;
}

/** A theme file that cannot be used. `problems` lists everything wrong with it. */
export class ThemeError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('\n'));
    this.name = 'ThemeError';
  }
}

type Table = Record<string, unknown>;
const isTable = (v: unknown): v is Table =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/i;

/**
 * Parses and validates a theme file. Throws {@link ThemeError} when it is unusable; unknown keys
 * and low contrast are returned as warnings, so a file written for a newer app still loads.
 */
export function parseTheme(text: string): { theme: ThemeFile; warnings: string[] } {
  if (new TextEncoder().encode(text).length > MAX_THEME_BYTES)
    throw new ThemeError([`the file is larger than ${MAX_THEME_BYTES / 1024} KiB`]);
  let doc: Table;
  try {
    doc = parseToml(text) as Table;
  } catch (e) {
    throw new ThemeError([`not valid TOML: ${e instanceof Error ? e.message : String(e)}`]);
  }

  const problems: string[] = [];
  const warnings: string[] = [];

  if (doc.format !== undefined && doc.format !== THEME_FORMAT)
    problems.push(
      `format ${JSON.stringify(doc.format)} is not supported (expected ${THEME_FORMAT})`,
    );
  for (const k of Object.keys(doc))
    if (!['format', 'meta', 'ui', 'chart', 'syntax'].includes(k))
      warnings.push(`unknown key "${k}"`);

  const section = (name: string, required: boolean): Table => {
    const v = doc[name];
    if (v === undefined) {
      if (required) problems.push(`missing [${name}] section`);
      return {};
    }
    if (!isTable(v)) {
      problems.push(`[${name}] must be a table`);
      return {};
    }
    return v;
  };

  // ---- [meta]
  const rawMeta = section('meta', true);
  const text_ = (key: string, required: boolean, max: number, pattern?: RegExp) => {
    const v = rawMeta[key];
    if (v === undefined) {
      if (required) problems.push(`meta.${key} is required`);
      return undefined;
    }
    if (typeof v !== 'string' || !v.trim() || v.length > max || (pattern && !pattern.test(v))) {
      problems.push(`meta.${key} is not valid`);
      return undefined;
    }
    return v.trim();
  };
  const id = text_('id', true, 48, THEME_ID);
  const name = text_('name', true, 48);
  const base = rawMeta.base;
  if (base !== 'dark' && base !== 'light') problems.push('meta.base must be "dark" or "light"');
  const meta = {
    id,
    name,
    base,
    version: text_('version', false, 32, SEMVER),
    author: text_('author', false, 64),
    license: text_('license', false, 64),
    description: text_('description', false, 200),
  };
  for (const k of Object.keys(rawMeta)) if (!(k in meta)) warnings.push(`unknown key "meta.${k}"`);

  // ---- colour sections
  const palette = <K extends string>(sec: string, keys: readonly K[], required: boolean) => {
    const raw = section(sec, required);
    const out: Palette<K> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!(keys as readonly string[]).includes(k)) {
        warnings.push(`unknown key "${sec}.${k}"`);
        continue;
      }
      const c = typeof v === 'string' ? parseColor(v) : null;
      if (c) out[k as K] = c;
      else
        problems.push(`${sec}.${k} is not a colour (use #rrggbb, #rrggbbaa or rgba(r, g, b, a))`);
    }
    return out;
  };
  const ui = palette('ui', UI_KEYS, true);
  const chart = palette('chart', CHART_KEYS, false);
  const syntax = palette('syntax', SYNTAX_KEYS, false);

  for (const k of REQUIRED_UI_KEYS) {
    if (!ui[k]) {
      // a present-but-invalid value has already been reported
      if (!isTable(doc.ui) || doc.ui[k] === undefined) problems.push(`ui.${k} is required`);
    } else if (ui[k][3] < 1 && k !== 'accent') problems.push(`ui.${k} must be opaque`);
  }

  if (problems.length) throw new ThemeError(problems);

  const theme = { meta, ui, chart, syntax } as ThemeFile;
  const ratio = contrast(over(theme.ui.text, theme.ui.bg), theme.ui.bg);
  if (ratio < 4.5)
    warnings.push(`text on bg has a contrast of ${ratio.toFixed(1)}:1 (4.5:1 or more reads well)`);
  return { theme, warnings };
}
