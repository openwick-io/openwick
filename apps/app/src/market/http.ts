import { nextBackoff } from '../data/stream';
import type {
  MarketMode,
  MarketplaceClient,
  PublishInput,
  SignalQuery,
  SignalStreamStatus,
} from './client';
import { MarketError } from './errors';
import { readSse } from './sse';
import type { FeedItem, RunResult, SignalEvent, User } from './types';

export interface HttpMarketplaceOptions {
  /** Website origin, e.g. `https://openwick.io`; '' = same origin (embedded web app). */
  siteUrl: string;
  /**
   * `owk_…` access token (desktop/standalone). Pass a getter so refreshed tokens are picked up on
   * every request. Without it the session cookie is used.
   */
  token?: string | (() => string | null | undefined);
  /**
   * Called once after a 401 in token mode. Return true when the token was refreshed: the request
   * is then retried exactly once. Never loops.
   */
  onUnauthorized?: () => Promise<boolean>;
  fetchImpl?: typeof fetch;
}

/** Normalise a site URL: '' stays '', otherwise must be http(s); trailing slashes removed. */
export function normalizeSiteUrl(url: string): string {
  const u = url.trim();
  if (u === '') return '';
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    throw new MarketError('Invalid marketplace URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new MarketError('Marketplace URL must start with http:// or https://');
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

function qs(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
}

/**
 * Marketplace over HTTP. Cookie mode (`web`) for the app embedded on the website origin; bearer
 * token mode (`token`) for desktop/standalone. The token is only ever sent in the Authorization
 * header: never in URLs, error messages or logs.
 */
export class HttpMarketplaceClient implements MarketplaceClient {
  readonly mode: MarketMode;
  readonly siteUrl: string;
  readonly #token: () => string | undefined;
  readonly #tokenMode: boolean;
  readonly #onUnauthorized: (() => Promise<boolean>) | undefined;
  readonly #fetch: typeof fetch;

  constructor(opts: HttpMarketplaceOptions) {
    this.siteUrl = normalizeSiteUrl(opts.siteUrl);
    const t = opts.token;
    this.#token = typeof t === 'function' ? () => t() || undefined : () => t || undefined;
    this.#tokenMode = typeof t === 'function' || !!t;
    this.#onUnauthorized = opts.onUnauthorized;
    this.mode = this.#tokenMode ? 'token' : 'web';
    this.#fetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  }

  private init(
    accept: string,
    signal?: AbortSignal,
    write?: { method: string; body?: unknown },
  ): RequestInit {
    const headers: Record<string, string> = { Accept: accept };
    const token = this.#token();
    if (token) headers.Authorization = `Bearer ${token}`;
    const init: RequestInit = {
      headers,
      credentials: this.#tokenMode ? 'omit' : 'include',
      signal,
    };
    if (write) {
      init.method = write.method;
      if (write.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(write.body);
      }
    }
    return init;
  }

  /** fetch with one refresh+retry on 401 (token mode only). */
  private async fetchAuthed(
    path: string,
    accept: string,
    signal?: AbortSignal,
    write?: { method: string; body?: unknown },
  ): Promise<Response> {
    const go = () => this.#fetch(`${this.siteUrl}/api/v1${path}`, this.init(accept, signal, write));
    let res = await go();
    if (res.status === 401 && this.#tokenMode && this.#onUnauthorized) {
      let refreshed = false;
      try {
        refreshed = await this.#onUnauthorized();
      } catch {
        refreshed = false;
      }
      if (refreshed) res = await go();
    }
    return res;
  }

  private async request<T>(path: string, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchAuthed(path, 'application/json', signal);
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new MarketError('Could not reach the Openwick marketplace', { cause: e });
    }
    if (!res.ok) throw await errorFrom(res);
    try {
      return (await res.json()) as T;
    } catch (e) {
      throw new MarketError('Unexpected response from the marketplace', {
        status: res.status,
        cause: e,
      });
    }
  }

  private async write<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchAuthed(path, 'application/json', undefined, { method, body });
    } catch (e) {
      throw new MarketError('Could not reach the Openwick marketplace', { cause: e });
    }
    if (!res.ok) throw await errorFrom(res);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  async publishScript(input: PublishInput): Promise<{ id: string; slug: string }> {
    const fields = {
      title: input.title,
      ...(input.files ? { files: input.files } : { source: input.source }),
      ...(input.summary ? { summary: input.summary } : {}),
    };
    const saved = input.remoteId
      ? await this.write<{ id: string; slug: string }>(
          'PATCH',
          `/scripts/${encodeURIComponent(input.remoteId)}`,
          fields,
        )
      : await this.write<{ id: string; slug: string }>('POST', '/scripts', {
          ...fields,
          kind: input.kind,
        });
    await this.write('POST', `/scripts/${encodeURIComponent(saved.id)}/publish`);
    return { id: saved.id, slug: saved.slug };
  }

  async unpublishScript(remoteId: string): Promise<void> {
    await this.write('POST', `/scripts/${encodeURIComponent(remoteId)}/unpublish`);
  }

  async me(signal?: AbortSignal): Promise<User | null> {
    try {
      return await this.request<User>('/auth/me', signal);
    } catch (e) {
      if (e instanceof MarketError && e.status === 401) return null;
      throw e;
    }
  }

  async feed(signal?: AbortSignal): Promise<FeedItem[]> {
    const r = await this.request<{ items?: FeedItem[] }>('/subscriptions/feed', signal);
    return Array.isArray(r.items) ? r.items : [];
  }

  async signals(q: SignalQuery, signal?: AbortSignal): Promise<SignalEvent[]> {
    const r = await this.request<{ items?: SignalEvent[] }>(
      `/signals${qs({ listing_id: q.listingId, symbol: q.symbol, since_id: q.sinceId, limit: q.limit })}`,
      signal,
    );
    return Array.isArray(r.items) ? r.items : [];
  }

  async listingSignals(
    listingId: string,
    q: { symbol?: string; limit?: number },
    signal?: AbortSignal,
  ): Promise<SignalEvent[]> {
    const r = await this.request<{ items?: SignalEvent[] }>(
      `/listings/${encodeURIComponent(listingId)}/signals${qs({ symbol: q.symbol, limit: q.limit })}`,
      signal,
    );
    return Array.isArray(r.items) ? r.items : [];
  }

  series(
    listingId: string,
    q: { symbol: string; interval: string; limit?: number },
    signal?: AbortSignal,
  ): Promise<RunResult> {
    return this.request<RunResult>(
      `/listings/${encodeURIComponent(listingId)}/series${qs({ symbol: q.symbol, interval: q.interval, limit: q.limit })}`,
      signal,
    );
  }

  streamSignals(
    onEvent: (e: SignalEvent) => void,
    onStatus?: (s: SignalStreamStatus) => void,
  ): () => void {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let stopped = false;

    const run = async (): Promise<void> => {
      if (stopped) return;
      onStatus?.(attempt === 0 ? 'connecting' : 'reconnecting');
      try {
        const res = await this.fetchAuthed('/signals/stream', 'text/event-stream', ctrl.signal);
        if (!res.ok) throw await errorFrom(res);
        if (!res.body) throw new MarketError('Signal stream has no body');
        onStatus?.('open');
        await readSse(
          res.body,
          (m) => {
            attempt = 0;
            if (m.event !== 'signal') return;
            try {
              onEvent(JSON.parse(m.data) as SignalEvent);
            } catch {
              /* malformed event: skip */
            }
          },
          ctrl.signal,
        );
      } catch (e) {
        // Signed out / no access: retrying will not help; report closed.
        if (e instanceof MarketError && (e.status === 401 || e.status === 403)) {
          stopped = true;
          onStatus?.('closed');
          return;
        }
      }
      if (stopped || ctrl.signal.aborted) return;
      onStatus?.('reconnecting');
      timer = setTimeout(
        () => {
          timer = null;
          void run();
        },
        nextBackoff(attempt++, { base: 1000 }),
      );
    };
    void run();

    return () => {
      if (stopped && ctrl.signal.aborted) return;
      stopped = true;
      ctrl.abort();
      if (timer) clearTimeout(timer);
      onStatus?.('closed');
    };
  }

  loginUrl(redirect: string): string {
    return `${this.siteUrl}/login?redirect=${encodeURIComponent(redirect)}`;
  }
  browseUrl(): string {
    return `${this.siteUrl}/strategies`;
  }
  tokensUrl(): string {
    return `${this.siteUrl}/dashboard/tokens`;
  }
}

async function errorFrom(res: Response): Promise<MarketError> {
  let code: string | undefined;
  let message: string | undefined;
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown };
    if (typeof body.error === 'string') code = body.error;
    if (typeof body.message === 'string') message = body.message;
  } catch {
    /* not JSON */
  }
  const fallback =
    res.status === 401
      ? 'Not signed in or token invalid'
      : res.status === 403
        ? 'No access'
        : `Marketplace returned HTTP ${res.status}`;
  return new MarketError(message ?? (code ? `${fallback} (${code})` : fallback), {
    status: res.status,
    code,
  });
}
