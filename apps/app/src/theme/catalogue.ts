/**
 * The theme catalogue: the index of the openwick-themes repository, read from a public CDN, with
 * the copy bundled into the app as the offline fallback. No Openwick server is involved.
 */
import { THEME_ID, type ThemeBase } from './format';

export const DEFAULT_THEMES_URL = 'https://cdn.jsdelivr.net/gh/openwick-io/openwick-themes@main';
export const THEMES_README_URL = 'https://github.com/openwick-io/openwick-themes#readme';

export const SWATCH_KEYS = ['bg', 'surface', 'text', 'accent', 'up', 'down'] as const;
export type Swatch = Record<(typeof SWATCH_KEYS)[number], string>;

export interface ThemeEntry {
  id: string;
  name: string;
  base: ThemeBase;
  version: string;
  author: string;
  description: string;
  path: string;
  sha256: string;
  swatch: Swatch;
}

export interface ThemesSnapshot {
  commit: string | null;
  index: unknown;
  sources: Record<string, string>;
}

export interface ThemeCatalogue {
  entries: ThemeEntry[];
  /** False when the CDN could not be reached and the bundled copy is shown. */
  live: boolean;
  /** The verified theme file of an entry. */
  download(entry: ThemeEntry): Promise<string>;
}

const COLOR = /^#[0-9a-f]{6}$/i;
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** The usable entries of an index; anything malformed is dropped. */
export function parseIndex(raw: unknown): ThemeEntry[] {
  const doc = raw as { format?: unknown; themes?: unknown } | null;
  if (!doc || doc.format !== 1 || !Array.isArray(doc.themes))
    throw new Error('unsupported theme index');
  const out: ThemeEntry[] = [];
  for (const t of doc.themes as Record<string, unknown>[]) {
    if (!t || typeof t !== 'object') continue;
    const sw = t.swatch as Record<string, unknown> | undefined;
    if (
      str(t.id, 48) &&
      THEME_ID.test(t.id) &&
      str(t.name, 48) &&
      (t.base === 'dark' || t.base === 'light') &&
      str(t.version, 32) &&
      str(t.path, 200) &&
      /^themes\/[a-z0-9-]+\.toml$/.test(t.path) &&
      str(t.sha256, 64) &&
      /^[0-9a-f]{64}$/.test(t.sha256) &&
      sw &&
      SWATCH_KEYS.every((k) => typeof sw[k] === 'string' && COLOR.test(sw[k]))
    )
      out.push({
        id: t.id,
        name: t.name,
        base: t.base,
        version: t.version,
        author: str(t.author, 64) ? t.author : '',
        description: str(t.description, 200) ? t.description : '',
        path: t.path,
        sha256: t.sha256,
        swatch: Object.fromEntries(SWATCH_KEYS.map((k) => [k, sw[k]])) as Swatch,
      });
  }
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function get(url: string, fetcher: typeof fetch, as: 'json' | 'text'): Promise<unknown> {
  const res = await fetcher(url, {
    signal: AbortSignal.timeout(8000),
    credentials: 'omit',
    // The CDN lets browsers keep files for a week: an old index does not fit newer files.
    cache: 'no-cache',
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return as === 'json' ? res.json() : res.text();
}

/**
 * Loads the catalogue from `baseUrl`, falling back to the bundled snapshot. A theme file is only
 * returned when it matches the SHA-256 the index lists for it.
 */
export async function loadThemeCatalogue(o: {
  baseUrl?: string;
  loadSnapshot(): Promise<ThemesSnapshot>;
  fetcher?: typeof fetch;
}): Promise<ThemeCatalogue> {
  const base = (o.baseUrl ?? DEFAULT_THEMES_URL).replace(/\/+$/, '');
  const fetcher = o.fetcher ?? fetch;
  let snapshot: Promise<ThemesSnapshot> | null = null;
  const bundled = () => (snapshot ??= o.loadSnapshot());

  let entries: ThemeEntry[];
  let live = true;
  try {
    entries = parseIndex(await get(`${base}/index.json`, fetcher, 'json'));
  } catch {
    live = false;
    entries = parseIndex((await bundled()).index);
  }

  const verified = async (entry: ThemeEntry, text: unknown) =>
    typeof text === 'string' && (await sha256Hex(text)) === entry.sha256 ? text : null;

  return {
    entries,
    live,
    async download(entry) {
      // the bundled copy needs no network when it is the version the index lists
      const own = await bundled().catch(() => null);
      const local = await verified(entry, own?.sources[entry.id]);
      if (local) return local;
      try {
        const remote = await verified(entry, await get(`${base}/${entry.path}`, fetcher, 'text'));
        if (remote) return remote;
        throw new Error(`${entry.name}: the download does not match the index`);
      } catch (e) {
        // For some hours after an update the CDN can serve an index and files that do not fit. The copy that came with
        // the app is a good one, checked against its own index.
        const mine = own && parseIndex(own.index).find((t) => t.id === entry.id);
        const safe = mine && (await verified(mine, own.sources[mine.id]));
        if (safe) return safe;
        throw e;
      }
    },
  };
}

/** The bundled offline copy: a separate chunk, only loaded when the theme list opens. */
export const loadBundledThemes = async (): Promise<ThemesSnapshot> =>
  (await import('../generated/themes-snapshot.json')).default as unknown as ThemesSnapshot;

let cached: Promise<ThemeCatalogue> | null = null;
/** One catalogue load per session; a load that only reached the bundled copy is retried. */
export function getThemeCatalogue(): Promise<ThemeCatalogue> {
  const p = (cached ??= loadThemeCatalogue({ loadSnapshot: loadBundledThemes }));
  void p.then(
    (c) => {
      if (!c.live && cached === p) cached = null;
    },
    () => {
      if (cached === p) cached = null;
    },
  );
  return p;
}
