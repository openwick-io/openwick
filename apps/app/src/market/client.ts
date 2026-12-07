import type { FeedItem, RunResult, SignalEvent, User } from './types';

export interface PublishInput {
  /** Platform id from an earlier publish: updates that script instead of creating another. */
  remoteId?: string;
  kind: 'indicator' | 'strategy';
  title: string;
  source: string;
  /** Multi-file project (path → source). When set it is sent instead of `source`. */
  files?: Record<string, string>;
  summary?: string;
}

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
  /** Publishes (or updates) a free indicator/strategy under the signed-in account. Returns the platform ids. */
  publishScript(input: PublishInput): Promise<{ id: string; slug: string }>;
  /** Takes a published script private again (the draft and its source stay in the account). */
  unpublishScript(remoteId: string): Promise<void>;
  loginUrl(redirect: string): string;
  browseUrl(): string;
  tokensUrl(): string;
}
