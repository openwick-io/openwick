import type { MarketplaceClient } from './client';
import { HttpMarketplaceClient } from './http';
import { MockMarketplace, type MockMarketplaceOptions } from './mock';
import type { MarketConnection } from './storage';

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
 * session (embedded web), API token (desktop/standalone, if the user connected), or none.
 */
export function createMarketplaceClient(opts: {
  mock: boolean;
  embedded: boolean;
  connection: MarketConnection | null;
  getCandles: MockMarketplaceOptions['getCandles'];
}): MarketplaceClient | null {
  if (opts.mock) return new MockMarketplace({ getCandles: opts.getCandles });
  if (opts.embedded) return new HttpMarketplaceClient({ siteUrl: '' });
  if (opts.connection) {
    try {
      return new HttpMarketplaceClient({
        siteUrl: opts.connection.siteUrl,
        token: opts.connection.token,
      });
    } catch {
      return null; // invalid stored URL: behave as not connected
    }
  }
  return null;
}
