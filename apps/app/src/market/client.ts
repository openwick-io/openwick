import type { DraftInput, FeedItem, RunResult, SignalEvent, User } from './types';

export type MarketMode = 'web' | 'token' | 'mock';
export type SignalStreamStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface SignalQuery {
  listingId?: string;
  symbol?: string;
  sinceId?: number;
  limit?: number;
}

/**
 * Optional connection to the Openwick marketplace. Nothing in the core app depends on it: when no
 * client exists (no account, offline) the app is a complete charting tool.
 */
export interface MarketplaceClient {
  readonly mode: MarketMode;
  /** Website origin for links ('' = same origin). */
  readonly siteUrl: string;
  /** Current user, or null when signed out (401). */
  me(signal?: AbortSignal): Promise<User | null>;
  /** The profile picture as a `data:` address, or null without one. */
  picture(signal?: AbortSignal): Promise<string | null>;
  feed(signal?: AbortSignal): Promise<FeedItem[]>;
  signals(q: SignalQuery, signal?: AbortSignal): Promise<SignalEvent[]>;
  listingSignals(
    listingId: string,
    q: { symbol?: string; limit?: number },
    signal?: AbortSignal,
  ): Promise<SignalEvent[]>;
  series(
    listingId: string,
    q: { symbol: string; interval: string; limit?: number },
    signal?: AbortSignal,
  ): Promise<RunResult>;
  /** Live signals; reconnects with backoff. Returns stop(). */
  streamSignals(
    onEvent: (e: SignalEvent) => void,
    onStatus?: (s: SignalStreamStatus) => void,
  ): () => void;
  /** Saves a private draft on openwick.io and returns its page. It is published there, not here. */
  saveDraft(draft: DraftInput): Promise<string>;
  loginUrl(redirect: string): string;
  browseUrl(): string;
  tokensUrl(): string;
}
