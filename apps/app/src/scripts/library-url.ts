/** Public CDN copy of the library. No Openwick server is involved. */
export const DEFAULT_LIBRARY_URL = 'https://cdn.jsdelivr.net/gh/openwick-io/openwick-library@main';
export const LIBRARY_URL_KEY = 'openwick.libraryUrl';
export const LIBRARY_README_URL = 'https://github.com/openwick-io/openwick-library#readme';

/** `?library=` (development) wins over the Settings value, which wins over the default. */
export function resolveLibraryUrl(search: string, stored: string | null | undefined): string {
  const q = new URLSearchParams(search).get('library');
  return normalizeBase(q || stored || DEFAULT_LIBRARY_URL);
}

/** Accepts the base URL or the full `.../index.json` URL. */
export function normalizeBase(url: string): string {
  return url
    .trim()
    .replace(/\/index\.json$/i, '')
    .replace(/\/+$/, '');
}
