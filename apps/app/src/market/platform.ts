import { DEFAULT_SITE_URL } from './storage';

/** Platform origin used for sign-in and the marketplace. Settings → Advanced; `?platform=` sets it too, for a server on this computer. */
const KEY = 'openwick.platformUrl';

export function normalizePlatformUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** A link must not be able to send somebody's sign-in to another server. */
const isLocal = (url: string) => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);

export function loadPlatformUrl(search = '', dev: boolean = import.meta.env.DEV): string {
  try {
    const fromQuery = normalizePlatformUrl(new URLSearchParams(search).get('platform') ?? '');
    if (fromQuery && (dev || isLocal(fromQuery))) {
      localStorage.setItem(KEY, fromQuery); // survives the sign-in redirect round trip
      return fromQuery;
    }
    return normalizePlatformUrl(localStorage.getItem(KEY) ?? '') ?? DEFAULT_SITE_URL;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function savePlatformUrl(url: string): string | null {
  const n = url.trim() === '' ? DEFAULT_SITE_URL : normalizePlatformUrl(url);
  if (!n) return null;
  try {
    if (n === DEFAULT_SITE_URL) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, n);
  } catch {
    /* ignore */
  }
  return n;
}
