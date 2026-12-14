/** Turns a parsed theme file into what the app consumes: CSS custom properties and a chart palette. */
import { darkTheme, type Theme as ChartTheme } from '@openwick/chart';
import { contrast, fade, formatColor, mix, over, parseColor, type Rgba } from './color';
import {
  CHART_KEYS,
  SYNTAX_KEYS,
  UI_KEYS,
  type ChartKey,
  type SyntaxKey,
  type ThemeBase,
  type ThemeFile,
  type ThemeMeta,
  type UiKey,
} from './format';

export interface ResolvedTheme {
  meta: ThemeMeta;
  /** Every themable CSS custom property, e.g. `--bg`, `--accent-soft`, `--syn-keyword`. */
  css: Record<string, string>;
  chart: ChartTheme;
}

const hex = (s: string) => parseColor(s) as Rgba;
const INK = hex('#0b0c0e');
const WHITE = hex('#ffffff');
const BLACK = hex('#000000');

/** Per-base constants for the derived values: tint strengths and the hues a theme may leave out. */
const BASE: Record<
  ThemeBase,
  {
    raise: [number, number];
    line: [number, number, number];
    soft: number;
    accentSoft: number;
    accentLine: number;
    infoSoft: number;
    neutralSoft: number;
    overlay: number;
    header: number;
    grid: number;
    volume: number;
    area: number;
    info: Rgba;
    neutral: Rgba;
    builtin: Rgba;
  }
> = {
  dark: {
    raise: [0.04, 0.08],
    line: [0.075, 0.13, 0.22],
    soft: 0.12,
    accentSoft: 0.12,
    accentLine: 0.38,
    infoSoft: 0.13,
    neutralSoft: 0.14,
    overlay: 0.72,
    header: 0.78,
    grid: 0.035,
    volume: 0.28,
    area: 0.3,
    info: hex('#7aa2ff'),
    neutral: hex('#b894ff'),
    builtin: hex('#5fd7d7'),
  },
  light: {
    raise: [0.05, 0.1],
    line: [0.09, 0.15, 0.26],
    soft: 0.1,
    accentSoft: 0.11,
    accentLine: 0.45,
    infoSoft: 0.1,
    neutralSoft: 0.1,
    overlay: 0.4,
    header: 0.82,
    grid: 0.04,
    volume: 0.25,
    area: 0.24,
    info: hex('#2f5fd0'),
    neutral: hex('#6b3fd0'),
    builtin: hex('#08797a'),
  },
};

/** Whichever of ink and white reads better on `bg`. */
function onColor(bg: Rgba, under: Rgba): Rgba {
  const solid = over(bg, under);
  return contrast(INK, solid) >= contrast(WHITE, solid) ? INK : WHITE;
}

const camel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

export function resolveTheme(file: ThemeFile): ResolvedTheme {
  const k = BASE[file.meta.base];
  const { bg, surface, text, accent, up, down } = file.ui;

  // Each value is the theme's own, or else derived from the required colours.
  const ui = {} as Record<UiKey, Rgba>;
  const u = (key: UiKey, fallback: () => Rgba) => (ui[key] = file.ui[key] ?? fallback());
  u('bg', () => bg);
  u('surface', () => surface);
  u('text', () => text);
  u('accent', () => accent);
  u('up', () => up);
  u('down', () => down);
  u('bg-2', () => mix(bg, surface, 0.5));
  u('surface-2', () => mix(surface, text, k.raise[0]));
  u('surface-3', () => mix(surface, text, k.raise[1]));
  u('line', () => fade(text, k.line[0]));
  u('line-2', () => fade(text, k.line[1]));
  u('line-3', () => fade(text, k.line[2]));
  u('text-2', () => mix(text, bg, 0.25));
  u('muted', () => mix(text, bg, 0.45));
  u('faint', () => mix(text, bg, 0.65));
  u('accent-ink', () => onColor(accent, bg));
  u('accent-text', () => accent);
  u('accent-soft', () => fade(accent, k.accentSoft));
  u('accent-line', () => fade(accent, k.accentLine));
  u('up-soft', () => fade(up, k.soft));
  u('down-soft', () => fade(down, k.soft));
  u('info', () => k.info);
  u('info-soft', () => fade(ui.info, k.infoSoft));
  u('neutral', () => k.neutral);
  u('neutral-soft', () => fade(ui.neutral, k.neutralSoft));
  u('warn', () => ui['accent-text']);
  u('overlay', () => fade(mix(bg, BLACK, 0.5), k.overlay));
  u('header-bg', () => fade(bg, k.header));
  u('grid-line', () => fade(text, k.grid));
  u('tip-bg', () => text);
  u('tip-fg', () => bg);
  u('on-danger', () => WHITE);
  u('logo-flame', () => accent);

  const ch = {} as Record<ChartKey, Rgba>;
  const c = (key: ChartKey, fallback: () => Rgba) => (ch[key] = file.chart[key] ?? fallback());
  c('background', () => surface);
  c('text', () => ui['text-2']);
  c('text-muted', () => ui.muted);
  c('grid', () => ui['grid-line']);
  c('axis-border', () => ui.line);
  c('pane-separator', () => ui['line-2']);
  c('up', () => up);
  c('down', () => down);
  c('volume-up', () => fade(ch.up, k.volume));
  c('volume-down', () => fade(ch.down, k.volume));
  c('line', () => ui.info);
  c('area-top', () => fade(ch.line, k.area));
  c('area-bottom', () => fade(ch.line, 0.02));
  c('accent', () => accent);
  c('on-accent', () => ui['accent-ink']);
  c('crosshair', () => fade(text, 0.4));
  c('crosshair-label', () => mix(ui['surface-3'], text, 0.06));
  c('on-crosshair-label', () => onColor(ch['crosshair-label'], ch.background));
  c('selection', () => ch.accent);
  c('buy', () => ch.up);
  c('sell', () => ch.down);
  c('close', () => ui.neutral);
  c('tooltip-bg', () => fade(ui['surface-2'], 0.96));
  c('tooltip-text', () => text);

  const syn = {} as Record<SyntaxKey, Rgba>;
  const s = (key: SyntaxKey, fallback: () => Rgba) => (syn[key] = file.syntax[key] ?? fallback());
  s('keyword', () => ui.neutral);
  s('function', () => ui.info);
  s('string', () => up);
  s('number', () => ui['accent-text']);
  s('builtin', () => k.builtin);

  const css: Record<string, string> = {};
  for (const key of UI_KEYS) css[`--${key}`] = formatColor(ui[key]);
  for (const key of SYNTAX_KEYS) css[`--syn-${key}`] = formatColor(syn[key]);

  const chart = { ...darkTheme } as ChartTheme;
  const colours = chart as unknown as Record<string, string>;
  for (const key of CHART_KEYS) colours[camel(key)] = formatColor(ch[key]);

  return { meta: file.meta, css, chart };
}
