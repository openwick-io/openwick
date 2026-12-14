import { darkTheme, lightTheme, type Theme as ChartTheme } from '@openwick/chart';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatColor, parseColor } from './color';
import { CHART_KEYS, SYNTAX_KEYS, ThemeError, UI_KEYS, parseTheme } from './format';
import { BUILTIN_THEMES, getTheme, listThemes, loadTheme } from './index';

// Read from disk: vitest does not hand CSS imports to tests as text.
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const appCss = read('../styles.css');
const editorCss = read('../../../../packages/studio/src/editor.css');

/** The custom properties the stylesheets give the root element under `data-theme=<base>`. */
function cssVars(base: 'dark' | 'light'): Record<string, string> {
  const css = (appCss + editorCss).replace(/\/\*[\s\S]*?\*\//g, '');
  const vars: Record<string, string> = {};
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const list = (selectors as string).split(',').map((s) => s.trim());
    if (!list.includes(':root') && !list.includes(`[data-theme='${base}']`)) continue;
    for (const [, name, value] of (body as string).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g))
      vars[name as string] = (value as string).trim();
  }
  const deref = (v: string): string =>
    v.replace(/^var\((--[a-z0-9-]+)\)$/, (_, n: string) => deref(vars[n] as string));
  return Object.fromEntries(Object.entries(vars).map(([n, v]) => [n, deref(v)]));
}

const norm = (c: string) => {
  const rgba = parseColor(c);
  if (!rgba) throw new Error(`not a colour: ${c}`);
  return formatColor(rgba);
};

const MINIMAL = `
[meta]
id = "mini"
name = "Mini"
base = "dark"
[ui]
bg = "#1e1e2e"
surface = "#313244"
text = "#cdd6f4"
accent = "#f9e2af"
up = "#a6e3a1"
down = "#f38ba8"
`;

describe('built-in themes', () => {
  it.each(['dark', 'light'] as const)('%s.toml matches the stylesheet', (id) => {
    const theme = getTheme(id);
    const vars = cssVars(id);
    const names = [...UI_KEYS.map((k) => `--${k}`), ...SYNTAX_KEYS.map((k) => `--syn-${k}`)];
    expect(Object.keys(theme.css).sort()).toEqual([...names].sort());
    for (const name of names)
      expect([name, theme.css[name]]).toEqual([name, norm(vars[name] ?? 'missing')]);
  });

  it.each([
    ['dark', darkTheme],
    ['light', lightTheme],
  ] as const)('%s.toml matches the chart palette', (id, palette) => {
    const expected = Object.fromEntries(
      Object.entries(palette).map(([k, v]) => [
        k,
        typeof v === 'string' && parseColor(v) ? norm(v) : v,
      ]),
    );
    expect(getTheme(id).chart).toEqual(expected as unknown as ChartTheme);
  });

  it('are listed, and an unknown id falls back to dark', () => {
    expect(BUILTIN_THEMES.map((t) => t.meta.id)).toEqual(['dark', 'light']);
    expect(listThemes().map((t) => t.meta.id)).toEqual(['dark', 'light']);
    expect(getTheme('nope').meta.id).toBe('dark');
  });
});

describe('parseTheme', () => {
  it('derives everything from the six required colours', () => {
    const { theme, warnings } = loadTheme(MINIMAL);
    expect(warnings).toEqual([]);
    expect(Object.keys(theme.css)).toHaveLength(UI_KEYS.length + SYNTAX_KEYS.length);
    for (const v of Object.values(theme.css)) expect(parseColor(v)).not.toBeNull();
    expect(theme.css['--accent-soft']).toBe('rgba(249,226,175,0.12)');
    expect(theme.css['--accent-ink']).toBe('#0b0c0e'); // ink reads better on a pale accent
    expect(theme.chart.background).toBe('#313244');
    expect(theme.chart.volumeUp).toBe('rgba(166,227,161,0.28)');
    for (const k of CHART_KEYS) {
      const key = k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof ChartTheme;
      expect(parseColor(theme.chart[key] as string)).not.toBeNull();
    }
    expect(theme.chart.fontFamily).toBe(darkTheme.fontFamily);
  });

  it('lets a theme override a derived value', () => {
    const { theme } = loadTheme(MINIMAL + 'muted = "#a6adc8"\n[chart]\nup = "#00ff00"\n');
    expect(theme.css['--muted']).toBe('#a6adc8');
    expect(theme.chart.up).toBe('#00ff00');
    expect(theme.chart.buy).toBe('#00ff00');
    expect(theme.css['--up']).toBe('#a6e3a1');
  });

  const problems = (toml: string): string[] => {
    try {
      parseTheme(toml);
    } catch (e) {
      if (e instanceof ThemeError) return e.problems;
      throw e;
    }
    return [];
  };

  it('rejects files that are not themes', () => {
    expect(problems('not = [toml')).toHaveLength(1);
    expect(problems('')).toEqual(
      expect.arrayContaining(['missing [meta] section', 'missing [ui] section']),
    );
    expect(problems('format = 2\n' + MINIMAL)[0]).toMatch(/format 2/);
    expect(problems(MINIMAL.replace('"mini"', '"Not An Id"'))).toEqual(['meta.id is not valid']);
    expect(problems(MINIMAL.replace('base = "dark"', 'base = "dim"'))).toHaveLength(1);
    expect(problems(MINIMAL.replace('up = "#a6e3a1"\n', ''))).toEqual(['ui.up is required']);
    expect(problems('x = "' + 'a'.repeat(40_000) + '"')[0]).toMatch(/larger than/);
  });

  it('accepts only plain colours as values', () => {
    for (const bad of [
      'red',
      'var(--bg)',
      'url(https://example.com/x.png)',
      '#12345',
      'rgb(300, 0, 0)',
      'rgba(0, 0, 0, 2)',
      '#fff; background: url(x)',
      'color-mix(in srgb, red, blue)',
    ])
      expect(problems(MINIMAL + `muted = "${bad}"\n`)).toEqual([
        expect.stringMatching(/^ui\.muted/),
      ]);
    expect(problems(MINIMAL + 'muted = 5\n')).toHaveLength(1);
    expect(problems(MINIMAL.replace('"#1e1e2e"', '"rgba(30, 30, 46, 0.5)"'))).toEqual([
      'ui.bg must be opaque',
    ]);
    expect(problems(MINIMAL + 'muted = "#ABCDEF80"\nfaint = "rgb(1, 2, 3)"\n')).toEqual([]);
  });

  it('warns about unknown keys and low contrast without failing', () => {
    const { warnings } = parseTheme(
      MINIMAL.replace('"#cdd6f4"', '"#45475a"') + 'glow = "#fff"\n[future]\nx = 1\n',
    );
    expect(warnings).toEqual([
      'unknown key "future"',
      'unknown key "ui.glow"',
      expect.stringMatching(/contrast/),
    ]);
  });
});
