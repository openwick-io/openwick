/**
 * Desktop/standalone marketplace connection (site URL + `owk_…` API token).
 *
 * Trade-off: the token is kept in localStorage, not the OS keychain. It is scoped to
 * `signals:read`, revocable on the website and expiring, but any script running in the app's
 * origin could read it. See docs/ARCHITECTURE.md (security notes). Never log the token.
 */
export interface MarketConnection {
  siteUrl: string;
  token: string;
}

export const DEFAULT_SITE_URL = 'https://openwick.io';
const KEY = 'openwick.market.connection';

export function isValidToken(t: string): boolean {
  return /^owk_[A-Za-z0-9_-]{8,}$/.test(t);
}

export function loadConnection(): MarketConnection | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<MarketConnection>;
    if (typeof v.siteUrl !== 'string' || typeof v.token !== 'string' || !isValidToken(v.token)) {
      return null;
    }
    return { siteUrl: v.siteUrl, token: v.token };
  } catch {
    return null;
  }
}

export function saveConnection(c: MarketConnection): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ siteUrl: c.siteUrl, token: c.token }));
  } catch {
    /* storage unavailable (private mode, quota): connection lasts for this session only */
  }
}

export function clearConnection(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
