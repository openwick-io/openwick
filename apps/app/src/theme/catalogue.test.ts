import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import snapshotJson from '../generated/themes-snapshot.json';
import {
  loadThemeCatalogue,
  parseIndex,
  sha256Hex,
  type ThemeEntry,
  type ThemesSnapshot,
} from './catalogue';
import {
  ThemeError,
  getTheme,
  installTheme,
  listThemes,
  loadTheme,
  reloadInstalledThemes,
  removeTheme,
  themeSource,
  THEMES_KEY,
} from './index';

const snapshot = snapshotJson as unknown as ThemesSnapshot;
const loadSnapshot = async () => snapshot;
const BASE = 'https://cdn.example/themes';

/** A fetch that serves `files` (path → body) under BASE and 404s everything else. */
const serve = (files: Record<string, string>) =>
  vi.fn(async (url: RequestInfo | URL) => {
    const body = files[String(url).slice(BASE.length + 1)];
    return body === undefined ? new Response('', { status: 404 }) : new Response(body);
  }) as unknown as typeof fetch;

const NORD = snapshot.sources['nord'] as string;
const entryFor = async (id: string, toml: string, version = '1.0.0') => ({
  id,
  name: id,
  base: 'dark',
  version,
  path: `themes/${id}.toml`,
  sha256: await sha256Hex(toml),
  swatch: {
    bg: '#000000',
    surface: '#111111',
    text: '#ffffff',
    accent: '#ff0000',
    up: '#00ff00',
    down: '#ff0000',
  },
});

describe('the bundled themes', () => {
  it('all load with the app parser, without warnings', () => {
    const entries = parseIndex(snapshot.index);
    expect(entries.length).toBeGreaterThanOrEqual(14);
    for (const e of entries) {
      const { theme, warnings } = loadTheme(snapshot.sources[e.id] as string);
      expect([e.id, warnings]).toEqual([e.id, []]);
      expect(theme.meta).toMatchObject({
        id: e.id,
        name: e.name,
        base: e.base,
        version: e.version,
      });
    }
  });

  it('match the checksums in their index', async () => {
    for (const e of parseIndex(snapshot.index))
      expect(await sha256Hex(snapshot.sources[e.id] as string)).toBe(e.sha256);
  });
});

describe('parseIndex', () => {
  it('drops malformed entries', async () => {
    const good = await entryFor('nord', NORD);
    const entries = parseIndex({
      format: 1,
      themes: [
        good,
        { ...good, id: 'Bad Id' },
        { ...good, id: 'a', path: '../../etc/passwd' },
        { ...good, id: 'b', path: 'https://evil.example/x.toml' },
        { ...good, id: 'c', sha256: 'nope' },
        { ...good, id: 'd', swatch: { ...good.swatch, bg: 'url(x)' } },
        { ...good, id: 'e', base: 'dim' },
        null,
      ],
    });
    expect(entries.map((e) => e.id)).toEqual(['nord']);
    expect(() => parseIndex({ format: 2, themes: [] })).toThrow();
    expect(() => parseIndex('<html>')).toThrow();
  });
});

describe('loadThemeCatalogue', () => {
  it('falls back to the bundled copy when the CDN is unreachable', async () => {
    const fetcher = vi.fn(async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    const cat = await loadThemeCatalogue({ baseUrl: BASE, loadSnapshot, fetcher });
    expect(cat.live).toBe(false);
    const nord = cat.entries.find((e) => e.id === 'nord') as ThemeEntry;
    expect(await cat.download(nord)).toBe(NORD);
  });

  it('downloads a theme the bundled copy does not have, and verifies it', async () => {
    const toml = NORD.replace('id = "nord"', 'id = "nord-2"');
    const index = JSON.stringify({ format: 1, themes: [await entryFor('nord-2', toml)] });
    const fetcher = serve({ 'index.json': index, 'themes/nord-2.toml': toml });
    const cat = await loadThemeCatalogue({ baseUrl: BASE + '/', loadSnapshot, fetcher });
    expect(cat.live).toBe(true);
    expect(await cat.download(cat.entries[0] as ThemeEntry)).toBe(toml);
  });

  it('rejects a download that does not match the index', async () => {
    const toml = NORD.replace('id = "nord"', 'id = "nord-2"');
    const index = JSON.stringify({ format: 1, themes: [await entryFor('nord-2', toml)] });
    const fetcher = serve({ 'index.json': index, 'themes/nord-2.toml': toml + '# tampered\n' });
    const cat = await loadThemeCatalogue({ baseUrl: BASE, loadSnapshot, fetcher });
    await expect(cat.download(cat.entries[0] as ThemeEntry)).rejects.toThrow(/does not match/);
  });

  it('uses the bundled copy when the index and the files of the CDN do not fit', async () => {
    // An index from before an update, and the file from after it.
    const old = NORD.replace('version = "1.0.0"', 'version = "0.9.0"');
    const index = JSON.stringify({ format: 1, themes: [await entryFor('nord', old, '0.9.0')] });
    const fetcher = serve({ 'index.json': index, 'themes/nord.toml': NORD + '# newer\n' });
    const cat = await loadThemeCatalogue({ baseUrl: BASE, loadSnapshot, fetcher });
    expect(await cat.download(cat.entries[0] as ThemeEntry)).toBe(NORD);
    // And neither comes from the browser's own cache without asking.
    for (const [, init] of vi.mocked(fetcher).mock.calls) expect(init?.cache).toBe('no-cache');
  });

  it('does not use a bundled file that differs from the live index', async () => {
    const newer = NORD.replace('version = "1.0.0"', 'version = "1.1.0"');
    const index = JSON.stringify({ format: 1, themes: [await entryFor('nord', newer, '1.1.0')] });
    const fetcher = serve({ 'index.json': index, 'themes/nord.toml': newer });
    const cat = await loadThemeCatalogue({ baseUrl: BASE, loadSnapshot, fetcher });
    expect(await cat.download(cat.entries[0] as ThemeEntry)).toBe(newer);
  });
});

describe('installed themes', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    reloadInstalledThemes();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('installs, lists, survives a reload and removes', () => {
    expect(getTheme('nord').meta.id).toBe('dark');
    installTheme(NORD, 'catalogue');
    expect(getTheme('nord').css['--bg']).toBe('#2e3440');
    expect(listThemes().map((t) => t.meta.id)).toEqual(['dark', 'light', 'nord']);
    expect(themeSource('nord')).toBe('catalogue');

    reloadInstalledThemes(); // what a restart does
    expect(getTheme('nord').meta.name).toBe('Nord');

    removeTheme('nord');
    expect(getTheme('nord').meta.id).toBe('dark');
    expect(window.localStorage.getItem(THEMES_KEY)).toBe('{}');
  });

  it('refuses a broken file and a built-in id, and installs nothing', () => {
    expect(() => installTheme('nope', 'file')).toThrow(ThemeError);
    expect(() => installTheme(NORD.replace('id = "nord"', 'id = "dark"'), 'file')).toThrow(
      /built-in/,
    );
    expect(listThemes()).toHaveLength(2);
    expect(window.localStorage.getItem(THEMES_KEY)).toBeNull();
  });

  it('skips stored themes that no longer parse', () => {
    window.localStorage.setItem(
      THEMES_KEY,
      JSON.stringify({
        nord: { toml: NORD, source: 'file' },
        bad: { toml: 'x' },
        dark: { toml: NORD },
      }),
    );
    reloadInstalledThemes();
    expect(listThemes().map((t) => t.meta.id)).toEqual(['dark', 'light', 'nord']);
    expect(getTheme('dark').css['--bg']).toBe('#0b0c0e');
  });
});
