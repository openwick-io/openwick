import type { MarketplaceClient } from './client';
import { HttpMarketplaceClient } from './http';
import { MockMarketplace, type MockMarketplaceOptions } from './mock';
import type { AuthSession } from './auth';

export * from './types';
export * from './client';
export * from './errors';
export * from './sse';
export * from './storage';
export { HttpMarketplaceClient, normalizeSiteUrl } from './http';
export { MockMarketplace } from './mock';
export type { MockMarketplaceOptions } from './mock';

/**
 * True when the app is served by the website (at `/app/`, same origin as the API) rather than
 * standalone or inside Tauri. `?embed=1` forces it for testing.
 */
export function isEmbedded(): boolean {
  if (typeof window === 'undefined') return false;
  if ('__TAURI_INTERNALS__' in window) return false;
  if (new URLSearchParams(window.location.search).get('embed') === '1') return true;
  return import.meta.env.BASE_URL !== '/';
}

/**
 * Pick the marketplace client for this runtime: mock (`?mockmarket=1`), same-origin cookie
 * session (embedded web), the signed-in `AuthSession` (desktop/standalone; token read through a
 * getter, one refresh+retry on 401), or none.
 */
export function createMarketplaceClient(opts: {
  mock: boolean;
  embedded: boolean;
  session: AuthSession | null;
  /** True while the session holds credentials (signed-in or refreshing). */
  signedIn: boolean;
  platformUrl: string;
  getCandles: MockMarketplaceOptions['getCandles'];
}): MarketplaceClient | null {
  if (opts.mock) return new MockMarketplace({ getCandles: opts.getCandles });
  if (opts.embedded) return new HttpMarketplaceClient({ siteUrl: '' });
  const { session } = opts;
  if (session && opts.signedIn) {
    try {
      return new HttpMarketplaceClient({
        siteUrl: opts.platformUrl,
        token: () => session.currentToken(),
        onUnauthorized: () => session.refresh(),
      });
    } catch {
      return null; // invalid platform URL: behave as not connected
    }
  }
  return null;
}

export * from './auth';
export { loadPlatformUrl, savePlatformUrl, normalizePlatformUrl } from './platform';
