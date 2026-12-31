/**
 * Authentication against the Openwick platform (docs/AUTH.md). Nothing here is a secret: the app is a
 * public client. Every flow ends in the same place: an in-memory `owk_…` access token (plus, where
 * allowed, a rotating `owkr_…` refresh token) that `HttpMarketplaceClient` reads through a getter.
 *
 * Flows (all behind the one `AuthSession` interface):
 * - `LoopbackAuth`    desktop: system browser + 127.0.0.1 loopback + PKCE (Tauri commands).
 *                     Phones (Android, iOS) come back through the `openwick://auth/callback` deep link instead:
 *                     the system may stop the app's loopback server while the browser is in front.
 * - `RedirectAuth`    web: full-page redirect. Embedded on the platform origin it keeps the HttpOnly
 *                     cookie session (`loginUrl`); standalone web uses authorization code + PKCE with a
 *                     redirect back to the app.
 * - `DeviceAuth`      RFC 8628 device code, works anywhere.
 * - `ManualTokenAuth` a pasted `owk_…` API token (no refresh, until revoked).
 * - `MockAuth`        in-memory, for unit tests.
 * - `PlatformAuth`    picks the right one per method for the current runtime; what the app uses.
 *
 * Token storage:
 * - access token: memory only, never persisted.
 * - refresh token, desktop: OS keychain via the Tauri `keychain_*` commands, always.
 * - refresh token, web: NOT persisted unless the user ticks "Keep me signed in on this browser". Any
 *   script in the page origin (XSS, extension) can read localStorage, so the safe default is that a
 *   reload signs you out; the opt-in trades that for convenience. The embedded cookie mode needs none.
 * - manual API token: keychain on desktop, localStorage on web (the dialog warns about it).
 */
import { isTauri } from '../data/tauri';
import { MarketError } from './errors';
import { createPkce, createState, safeEqual } from './pkce';
import { isValidToken } from './storage';
import type { User } from './types';

export const CLIENT_ID = 'openwick-app';
export const DEFAULT_SCOPE = 'read:profile read:library read:feed run:scripts';
const REFRESH_KEY = 'openwick.auth.refresh';
const MANUAL_KEY = 'openwick.market.connection'; // same key/shape as the legacy connection record
const PENDING_KEY = 'openwick.auth.pending';
/** Refresh when fewer than this many ms of lifetime are left. */
const SKEW_MS = 60_000;
/** Without an answer after this time the refresh is tried again later. */
const REFRESH_TIMEOUT_MS = 30_000;
const LOOPBACK_TIMEOUT_SECS = 180;
/** Phones: where the browser hands the code back to the app (registered by the deep-link plugin). */
export const APP_REDIRECT_URI = 'openwick://auth/callback';
const APP_PENDING_KEY = 'openwick.auth.app-pending';
/** A sign-in started on a phone that has not come back within this time is dropped. */
const APP_PENDING_TTL_MS = 15 * 60_000;

// ------------------------------------------------------------------------------------------ types

export type Provider = 'google' | 'github';
export type SignInMethod =
  { kind: 'provider'; provider?: Provider } | { kind: 'device' } | { kind: 'token'; token: string };

export type AuthStatus = 'signed-out' | 'signing-in' | 'signed-in' | 'refreshing' | 'error';
export type AuthVia = 'oauth' | 'device' | 'token' | 'cookie';

export interface DeviceChallenge {
  userCode: string;
  verificationUri: string;
  verificationUriComplete?: string;
  expiresAt: number;
}

export interface AuthState {
  status: AuthStatus;
  user: User | null;
  /** Human-readable, never contains credentials. Set with status `error` or after a forced sign-out. */
  error: string | null;
  via: AuthVia | null;
  /** What `signing-in` is waiting for. */
  waiting: 'browser' | 'device' | null;
  device: DeviceChallenge | null;
  /** Status `error`, but only because Openwick could not be reached at the start: `retry` signs in again without asking. */
  offline: boolean;
}

export interface SignInOptions {
  signal?: AbortSignal;
  /** Web only: persist the refresh token in localStorage (see the file comment). */
  remember?: boolean;
}

export interface AuthSession {
  current(): AuthState;
  onChange(cb: (s: AuthState) => void): () => void;
  /** Resolves when the attempt ends; failures are reported through `current().error`, not thrown. */
  signIn(method: SignInMethod, opts?: SignInOptions): Promise<void>;
  /**
   * Signs in once more to get another permission (account sync). Whoever is signed in stays so if it fails or is cancelled.
   * Throws the reason; false when cancelled or when the page is leaving for the sign-in.
   */
  allow(scope: string): Promise<boolean>;
  signOut(): Promise<void>;
  /** Abort a pending `signIn` (browser wait, device polling). */
  cancel(): void;
  /** Valid access token, refreshing first when under 60 s of lifetime are left. null: signed out / cookie mode. */
  accessToken(): Promise<string | null>;
  /** Synchronous view of the access token for request getters. */
  currentToken(): string | null;
  /** Force a refresh (used after a 401). True when a new token is in place. */
  refresh(): Promise<boolean>;
  /** Pick up an existing session on startup (callback URL, keychain, cookie). */
  restore(): Promise<void>;
  /** After an `offline` start. Changes nothing while Openwick is still out of reach. */
  retry(): Promise<void>;
  dispose(): void;
}

export interface TokenResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  user?: User;
}

export class OAuthError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, description: string | undefined, status: number) {
    super(description || code);
    this.name = 'OAuthError';
    this.code = code;
    this.status = status;
  }
}

// ------------------------------------------------------------------------------------- environment

export type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** Lazy Tauri invoke: the web bundle never needs the runtime. */
export const tauriInvoke: Invoke = async (cmd, args) => {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(cmd, args);
};

/** Deep links opened in the app (Tauri deep-link plugin). */
export interface DeepLinks {
  /** The link that started the app (cold start), if any. */
  current(): Promise<string[]>;
  listen(cb: (urls: string[]) => void): Promise<() => void>;
}

export const tauriDeepLinks: DeepLinks = {
  async current() {
    const { invoke } = await import('@tauri-apps/api/core');
    return (await invoke<string[] | null>('plugin:deep-link|get_current')) ?? [];
  },
  async listen(cb) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<string[]>('deep-link://new-url', (e) => cb(e.payload ?? []));
  },
};

/** The app on a phone or tablet (Tauri mobile). */
export function isMobileShell(): boolean {
  return (
    isTauri() &&
    typeof navigator !== 'undefined' &&
    /android|iphone|ipad|ipod/i.test(navigator.userAgent)
  );
}

export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * The desktop keychain only accepts keys of the form `auth.` + 1-64 of [a-z0-9._-] (crates/core/src/auth.rs).
 * Our storage keys (`openwick.auth.refresh`, `openwick.market.connection`) are mapped into that form.
 */
export function keychainKey(key: string): string {
  const k = key
    .toLowerCase()
    .replace(/^openwick\./, '')
    .replace(/[^a-z0-9._-]/g, '-');
  return `auth.${k.replace(/^auth\./, '')}`.slice(0, 69);
}

export class KeychainStore implements SecretStore {
  constructor(private readonly invoke: Invoke = tauriInvoke) {}
  async get(key: string): Promise<string | null> {
    return (await this.invoke<string | null>('keychain_get', { key: keychainKey(key) })) ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    await this.invoke('keychain_set', { key: keychainKey(key), value });
  }
  async delete(key: string): Promise<void> {
    await this.invoke('keychain_delete', { key: keychainKey(key) });
  }
}

export class WebStore implements SecretStore {
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {}
  async get(key: string): Promise<string | null> {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }
  async set(key: string, value: string): Promise<void> {
    try {
      this.storage.setItem(key, value);
    } catch {
      /* storage unavailable: the session lasts until reload */
    }
  }
  async delete(key: string): Promise<void> {
    try {
      this.storage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

export class MemoryStore implements SecretStore {
  readonly map = new Map<string, string>();
  async get(key: string) {
    return this.map.get(key) ?? null;
  }
  async set(key: string, value: string) {
    this.map.set(key, value);
  }
  async delete(key: string) {
    this.map.delete(key);
  }
}

/** The slice of `window` the redirect flow touches (injectable for tests). */
export interface BrowserEnv {
  location: { origin: string; pathname: string; search: string; assign(url: string): void };
  history: { replaceState(data: unknown, unused: string, url?: string): void };
  session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export function windowEnv(): BrowserEnv {
  return {
    location: window.location,
    history: window.history,
    session: window.sessionStorage,
  };
}

export interface AuthOptions {
  /** Platform origin, e.g. `https://openwick.io`. '' = same origin (embedded). */
  platformUrl: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Cancellable sleep; replaced in tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  invoke?: Invoke;
  /** Where refresh tokens / manual tokens live. Default: keychain in Tauri, localStorage on the web. */
  store?: SecretStore;
  /** Persist the refresh token without asking (desktop keychain). Default: true when `invoke`/Tauri. */
  persistRefresh?: boolean;
  env?: BrowserEnv;
  /** Phones: sign in through the deep link. Default: the Tauri plugin on Android/iOS, none elsewhere. */
  deepLinks?: DeepLinks | null;
  deviceName?: string;
  scope?: string;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
/** Tauri commands reject with a plain string, fetch/our code with an Error: show either one. */
const errMsg = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : typeof e === 'string' && e.trim() ? e : fallback;

// ------------------------------------------------------------------------------------ HTTP helpers

function trimUrl(u: string): string {
  return u.trim().replace(/\/+$/, '');
}

interface Ctx {
  base: string;
  opts: AuthOptions;
  fetch: typeof fetch;
  now: () => number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  invoke: Invoke;
  scope: string;
  /** The account that asks for one more permission: a browser signed in to the same one needs one click only. */
  user?: string;
  deviceName: string;
}

async function postForm(
  ctx: Ctx,
  path: string,
  params: Record<string, string | undefined>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.set(k, v);
  let res: Response;
  try {
    res = await ctx.fetch(`${ctx.base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      credentials: 'omit',
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new MarketError('Could not reach the Openwick platform', { cause: e });
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const code = typeof json.error === 'string' ? json.error : `http_${res.status}`;
    const desc = typeof json.error_description === 'string' ? json.error_description : undefined;
    throw new OAuthError(code, desc, res.status);
  }
  return json;
}

function asTokens(json: Record<string, unknown>): TokenResponse {
  if (typeof json.access_token !== 'string' || !json.access_token)
    throw new MarketError('Unexpected response from the platform (no access token)');
  return json as unknown as TokenResponse;
}

async function fetchMe(ctx: Ctx, token: string, signal?: AbortSignal): Promise<User> {
  let res: Response;
  try {
    res = await ctx.fetch(`${ctx.base}/api/v1/auth/me`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      credentials: 'omit',
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new MarketError('Could not reach the Openwick platform', { cause: e });
  }
  if (res.status === 401)
    throw new MarketError('The platform rejected this token', { status: 401 });
  if (!res.ok)
    throw new MarketError(`Platform returned HTTP ${res.status}`, { status: res.status });
  return (await res.json()) as User;
}

function authorizeUrl(
  ctx: Ctx,
  p: { redirectUri: string; challenge: string; state: string; provider?: Provider },
): string {
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: p.redirectUri,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    state: p.state,
    scope: ctx.scope,
    device_name: ctx.deviceName,
  });
  // Optional hint; the platform may ignore it and show its own provider choice.
  if (p.provider) q.set('provider', p.provider);
  if (ctx.user) q.set('user', ctx.user);
  return `${ctx.base}/oauth/authorize?${q}`;
}

function exchangeCode(ctx: Ctx, code: string, verifier: string, redirectUri: string) {
  return postForm(ctx, '/oauth/token', {
    grant_type: 'authorization_code',
    client_id: CLIENT_ID,
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
  }).then(asTokens);
}

// ------------------------------------------------------------------------------------------ flows

/** What a flow hands back to the session. */
type Grant =
  | { kind: 'oauth'; via: AuthVia; tokens: TokenResponse }
  | { kind: 'api'; token: string; user: User }
  | { kind: 'cookie'; user: User }
  | { kind: 'navigating' };

interface FlowHooks {
  signal: AbortSignal;
  waiting(w: 'browser' | 'device' | null): void;
  device(d: DeviceChallenge | null): void;
  remember: boolean;
}

function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
      once: true,
    });
    p.then(resolve, reject);
  });
}

async function loopbackFlow(
  ctx: Ctx,
  provider: Provider | undefined,
  h: FlowHooks,
): Promise<Grant> {
  const pkce = await createPkce();
  const state = createState();
  const { port } = await ctx.invoke<{ port: number }>('auth_loopback_start', {
    timeoutSecs: LOOPBACK_TIMEOUT_SECS,
  });
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  h.waiting('browser');
  await ctx.invoke('open_external', {
    url: authorizeUrl(ctx, { redirectUri, challenge: pkce.challenge, state, provider }),
  });
  // The Rust side cannot be cancelled; on cancel we just stop listening for its answer.
  const cb = await raceAbort(
    ctx.invoke<{ code: string; state: string }>('auth_loopback_wait', { state }),
    h.signal,
  );
  if (!cb || typeof cb.code !== 'string' || !safeEqual(String(cb.state), state))
    throw new MarketError('Sign-in was rejected: the response did not match this request.');
  return {
    kind: 'oauth',
    via: 'oauth',
    tokens: await exchangeCode(ctx, cb.code, pkce.verifier, redirectUri),
  };
}

interface AppPending {
  state: string;
  verifier: string;
  base: string;
  at: number;
}

const isAppCallback = (u: string) => u.startsWith(APP_REDIRECT_URI);

/**
 * Phones: system browser, then back into the app through `openwick://auth/callback`. The pending request is kept in
 * the app's store, so the sign-in also finishes when the system restarted the app meanwhile (see `restore`).
 */
async function deepLinkFlow(
  ctx: Ctx,
  store: SecretStore,
  links: DeepLinks,
  provider: Provider | undefined,
  h: FlowHooks,
): Promise<Grant> {
  const pkce = await createPkce();
  const state = createState();
  const pending: AppPending = { state, verifier: pkce.verifier, base: ctx.base, at: ctx.now() };
  await store.set(APP_PENDING_KEY, JSON.stringify(pending));
  let arrived: (u: string) => void = () => {};
  const url = new Promise<string>((resolve) => (arrived = resolve));
  const stop = await links.listen((urls) => {
    const u = urls.find(isAppCallback);
    if (u) arrived(u);
  });
  try {
    h.waiting('browser');
    await ctx.invoke('open_external', {
      url: authorizeUrl(ctx, {
        redirectUri: APP_REDIRECT_URI,
        challenge: pkce.challenge,
        state,
        provider,
      }),
    });
    const tokens = await completeAppCallback(ctx, store, await raceAbort(url, h.signal));
    if (!tokens) throw new MarketError('Sign-in was rejected: lost the pending request.');
    return { kind: 'oauth', via: 'oauth', tokens };
  } finally {
    stop();
  }
}

/** Finish a deep-link sign-in. Null when nothing is pending (already finished, or too old). */
async function completeAppCallback(
  ctx: Ctx,
  store: SecretStore,
  url: string,
): Promise<TokenResponse | null> {
  const raw = await store.get(APP_PENDING_KEY);
  if (!raw) return null;
  // single use, whatever happens next
  await store.delete(APP_PENDING_KEY);
  let pending: AppPending;
  try {
    pending = JSON.parse(raw) as AppPending;
  } catch {
    return null;
  }
  if (ctx.now() - pending.at > APP_PENDING_TTL_MS) return null;
  const q = new URL(url).searchParams;
  if (!safeEqual(q.get('state') ?? '', pending.state) || pending.base !== ctx.base)
    throw new MarketError('Sign-in was rejected: the response did not match this request.');
  const code = q.get('code');
  if (!code)
    throw new MarketError(q.get('error_description') || q.get('error') || 'Sign-in was cancelled.');
  return exchangeCode(ctx, code, pending.verifier, APP_REDIRECT_URI);
}

interface Pending {
  state: string;
  verifier: string;
  redirectUri: string;
  remember: boolean;
  base: string;
}

function webRedirectUri(env: BrowserEnv): string {
  return `${env.location.origin}${env.location.pathname}`;
}

async function redirectFlow(
  ctx: Ctx,
  env: BrowserEnv,
  provider: Provider | undefined,
  h: FlowHooks,
): Promise<Grant> {
  const pkce = await createPkce();
  const state = createState();
  const redirectUri = webRedirectUri(env);
  const pending: Pending = {
    state,
    verifier: pkce.verifier,
    redirectUri,
    remember: h.remember,
    base: ctx.base,
  };
  env.session.setItem(PENDING_KEY, JSON.stringify(pending));
  h.waiting('browser');
  env.location.assign(
    authorizeUrl(ctx, { redirectUri, challenge: pkce.challenge, state, provider }),
  );
  return { kind: 'navigating' };
}

/** Finish a redirect flow if the current URL is the callback. Returns null when it is not. */
async function completeRedirect(
  ctx: Ctx,
  env: BrowserEnv,
): Promise<{ tokens: TokenResponse; remember: boolean } | null> {
  const q = new URLSearchParams(env.location.search);
  const raw = env.session.getItem(PENDING_KEY);
  if (!raw || !(q.has('code') || q.has('error')) || !q.has('state')) return null;
  const state = q.get('state') ?? '';
  const code = q.get('code');
  const errorText = q.get('error_description') || q.get('error');
  // Whatever happens next, the pending record and the code in the address bar are single use.
  env.session.removeItem(PENDING_KEY);
  for (const k of ['code', 'state', 'error', 'error_description', 'iss']) q.delete(k);
  const rest = q.toString();
  env.history.replaceState(null, '', `${env.location.pathname}${rest ? `?${rest}` : ''}`);
  let pending: Pending;
  try {
    pending = JSON.parse(raw) as Pending;
  } catch {
    throw new MarketError('Sign-in was rejected: lost the pending request.');
  }
  if (!safeEqual(state, pending.state) || pending.base !== ctx.base)
    throw new MarketError('Sign-in was rejected: the response did not match this request.');
  if (!code) throw new MarketError(errorText || 'Sign-in was cancelled.');
  const tokens = await exchangeCode(ctx, code, pending.verifier, pending.redirectUri);
  return { tokens, remember: pending.remember };
}

async function deviceFlow(ctx: Ctx, h: FlowHooks): Promise<Grant> {
  const start = await postForm(
    ctx,
    '/oauth/device',
    { client_id: CLIENT_ID, scope: ctx.scope, device_name: ctx.deviceName },
    h.signal,
  );
  const deviceCode = String(start.device_code ?? '');
  const userCode = String(start.user_code ?? '');
  const verificationUri = String(start.verification_uri ?? `${ctx.base}/device`);
  if (!deviceCode || !userCode) throw new MarketError('Unexpected response from the platform');
  const expiresAt = ctx.now() + (Number(start.expires_in) || 600) * 1000;
  h.device({
    userCode,
    verificationUri,
    verificationUriComplete:
      typeof start.verification_uri_complete === 'string'
        ? start.verification_uri_complete
        : undefined,
    expiresAt,
  });
  h.waiting('device');
  let interval = Math.max(1, Number(start.interval) || 5) * 1000;
  for (;;) {
    await ctx.sleep(interval, h.signal);
    if (ctx.now() > expiresAt) throw new MarketError('The code expired. Start again.');
    try {
      const json = await postForm(
        ctx,
        '/oauth/token',
        {
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: deviceCode,
          client_id: CLIENT_ID,
        },
        h.signal,
      );
      return { kind: 'oauth', via: 'device', tokens: asTokens(json) };
    } catch (e) {
      if (!(e instanceof OAuthError)) throw e;
      if (e.code === 'authorization_pending') continue;
      if (e.code === 'slow_down') {
        interval += 5000;
        continue;
      }
      if (e.code === 'expired_token') throw new MarketError('The code expired. Start again.');
      if (e.code === 'access_denied') throw new MarketError('Sign-in was denied.');
      throw e;
    }
  }
}

async function manualFlow(ctx: Ctx, token: string, signal: AbortSignal): Promise<Grant> {
  const t = token.trim();
  if (!isValidToken(t)) throw new MarketError('API tokens start with “owk_”.');
  try {
    return { kind: 'api', token: t, user: await fetchMe(ctx, t, signal) };
  } catch (e) {
    if (e instanceof MarketError && e.status === 401)
      throw new MarketError('The platform rejected this token (401). Check that it is valid.');
    throw e;
  }
}

// ----------------------------------------------------------------------------------------- session

const SIGNED_OUT: AuthState = {
  status: 'signed-out',
  user: null,
  error: null,
  via: null,
  waiting: null,
  device: null,
  offline: false,
};

export abstract class BaseAuth implements AuthSession {
  protected readonly ctx: Ctx;
  protected readonly store: SecretStore;
  protected readonly env: BrowserEnv | null;
  protected readonly links: DeepLinks | null;
  readonly #listeners = new Set<(s: AuthState) => void>();
  #state: AuthState = SIGNED_OUT;
  #access: string | null = null;
  #expiresAt = Infinity;
  #refreshToken: string | null = null;
  #persisted = false;
  #cookie = false;
  #inflight: Promise<boolean> | null = null;
  #timer: unknown = null;
  #abort: AbortController | null = null;
  #disposed = false;
  #linkStop: (() => void) | null = null;
  readonly #persistRefresh: boolean;
  readonly #setTimer: (fn: () => void, ms: number) => unknown;
  readonly #clearTimer: (id: unknown) => void;

  constructor(readonly options: AuthOptions) {
    const tauri = options.invoke !== undefined || isTauri();
    const invoke = options.invoke ?? tauriInvoke;
    const f = options.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.ctx = {
      base: trimUrl(options.platformUrl),
      opts: options,
      fetch: f,
      now: options.now ?? Date.now,
      sleep: options.sleep ?? abortableSleep,
      invoke,
      scope: options.scope ?? DEFAULT_SCOPE,
      deviceName: options.deviceName ?? 'Openwick app',
    };
    this.store =
      options.store ??
      (tauri
        ? new KeychainStore(invoke)
        : new WebStore(typeof localStorage === 'undefined' ? memoryStorage() : localStorage));
    this.#persistRefresh = options.persistRefresh ?? tauri;
    this.env = options.env ?? (typeof window === 'undefined' ? null : windowEnv());
    this.links =
      options.deepLinks !== undefined
        ? options.deepLinks
        : options.invoke === undefined && isMobileShell()
          ? tauriDeepLinks
          : null;
    // wrapped: calling a bare `setTimeout` with another `this` throws "Illegal invocation" in browsers
    this.#setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearTimer = options.clearTimer ?? ((id) => clearTimeout(id as number));
  }

  /** Subclasses turn a sign-in method into tokens (or throw). */
  protected abstract acquire(method: SignInMethod, hooks: FlowHooks): Promise<Grant>;

  // -- state
  current(): AuthState {
    return this.#state;
  }
  onChange(cb: (s: AuthState) => void): () => void {
    this.#listeners.add(cb);
    return () => this.#listeners.delete(cb);
  }
  protected set(patch: Partial<AuthState>): void {
    this.#state = { ...this.#state, offline: false, ...patch };
    for (const l of [...this.#listeners]) l(this.#state);
  }
  currentToken(): string | null {
    return this.#access;
  }

  // -- sign in
  async signIn(method: SignInMethod, opts: SignInOptions = {}): Promise<void> {
    this.cancel();
    const ctrl = new AbortController();
    this.#abort = ctrl;
    opts.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
    this.set({ ...SIGNED_OUT, status: 'signing-in' });
    const hooks: FlowHooks = {
      signal: ctrl.signal,
      waiting: (waiting) => this.set({ waiting }),
      device: (device) => this.set({ device }),
      remember: opts.remember === true,
    };
    try {
      const grant = await this.acquire(method, hooks);
      if (ctrl.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (grant.kind === 'navigating') return; // the page is leaving; restore() finishes the job
      await this.adopt(grant, opts.remember === true);
    } catch (e) {
      if (isAbort(e) || ctrl.signal.aborted) this.set({ ...SIGNED_OUT });
      else this.set({ ...SIGNED_OUT, status: 'error', error: errMsg(e, 'Sign-in failed.') });
    } finally {
      if (this.#abort === ctrl) this.#abort = null;
    }
  }

  async allow(scope: string): Promise<boolean> {
    if (this.#state.status !== 'signed-in') throw new MarketError('Sign in first.');
    this.cancel();
    const ctrl = new AbortController();
    this.#abort = ctrl;
    const normal = this.ctx.scope;
    this.ctx.scope = `${normal} ${scope}`;
    this.ctx.user = this.#state.user?.id;
    try {
      const grant = await this.acquire(
        { kind: 'provider' },
        {
          signal: ctrl.signal,
          waiting: (waiting) => this.set({ waiting }),
          device: () => undefined,
          remember: this.#persisted,
        },
      );
      if (ctrl.signal.aborted || grant.kind === 'navigating') return false;
      await this.adopt(grant, this.#persisted);
      return true;
    } catch (e) {
      if (isAbort(e) || ctrl.signal.aborted) return false;
      throw new MarketError(errMsg(e, 'Sign-in failed.'));
    } finally {
      this.ctx.scope = normal;
      this.ctx.user = undefined;
      if (this.#abort === ctrl) this.#abort = null;
      this.set({ waiting: null });
    }
  }

  cancel(): void {
    this.#abort?.abort();
    this.#abort = null;
  }

  protected async adopt(
    grant: Exclude<Grant, { kind: 'navigating' }>,
    remember: boolean,
  ): Promise<void> {
    if (grant.kind === 'cookie') {
      this.#cookie = true;
      this.#access = null;
      this.set({ ...SIGNED_OUT, status: 'signed-in', user: grant.user, via: 'cookie' });
      return;
    }
    if (grant.kind === 'api') {
      this.#access = grant.token;
      this.#expiresAt = Infinity;
      this.#refreshToken = null;
      await this.store.set(
        MANUAL_KEY,
        JSON.stringify({ siteUrl: this.ctx.base, token: grant.token }),
      );
      this.set({ ...SIGNED_OUT, status: 'signed-in', user: grant.user, via: 'token' });
      return;
    }
    const t = grant.tokens;
    let user = t.user ?? null;
    const before = this.#refreshToken ?? (await this.storedRefresh());
    this.applyTokens(t);
    if (!user) user = await fetchMe(this.ctx, t.access_token);
    this.#persisted = this.#persistRefresh || remember;
    // A keychain that cannot be written must not block signing in: the session just won't survive a restart.
    await this.persistRefresh().catch(() => undefined);
    this.set({ ...SIGNED_OUT, status: 'signed-in', user, via: grant.via });
    // The session this one replaces would otherwise stay in the list of devices.
    if (before && before !== this.#refreshToken) void this.revoke(before);
  }

  private async storedRefresh(): Promise<string | null> {
    try {
      const v = JSON.parse((await this.store.get(REFRESH_KEY)) ?? 'null') as {
        siteUrl?: string;
        refresh_token?: string;
      } | null;
      return v?.siteUrl === this.ctx.base && typeof v.refresh_token === 'string'
        ? v.refresh_token
        : null;
    } catch {
      return null;
    }
  }
  private async revoke(token: string): Promise<void> {
    await postForm(this.ctx, '/oauth/revoke', {
      client_id: CLIENT_ID,
      token,
      token_type_hint: 'refresh_token',
    }).catch(() => undefined);
  }

  private async storedRefresh(): Promise<string | null> {
    try {
      const v = JSON.parse((await this.store.get(REFRESH_KEY)) ?? 'null') as {
        siteUrl?: string;
        refresh_token?: string;
      } | null;
      return v?.siteUrl === this.ctx.base && typeof v.refresh_token === 'string'
        ? v.refresh_token
        : null;
    } catch {
      return null;
    }
  }

  private applyTokens(t: TokenResponse): void {
    this.#access = t.access_token;
    this.#expiresAt =
      this.ctx.now() + (typeof t.expires_in === 'number' ? t.expires_in : 3600) * 1000;
    if (t.refresh_token) this.#refreshToken = t.refresh_token;
    this.schedule();
  }

  private async persistRefresh(): Promise<void> {
    if (this.#persisted && this.#refreshToken)
      await this.store.set(
        REFRESH_KEY,
        JSON.stringify({ v: 1, siteUrl: this.ctx.base, refresh_token: this.#refreshToken }),
      );
  }

  /** Proactive refresh shortly before expiry so streams and calls rarely see a 401. */
  private schedule(): void {
    if (this.#timer) this.#clearTimer(this.#timer);
    this.#timer = null;
    if (this.#disposed || !this.#refreshToken || !Number.isFinite(this.#expiresAt)) return;
    const delay = Math.min(2 ** 31 - 1, Math.max(1000, this.#expiresAt - this.ctx.now() - SKEW_MS));
    this.#timer = this.#setTimer(() => {
      this.#timer = null;
      void this.refresh();
    }, delay);
  }

  // -- tokens
  async accessToken(): Promise<string | null> {
    if (this.#cookie || !this.#access) return null;
    if (this.#expiresAt - this.ctx.now() < SKEW_MS && this.#refreshToken) {
      const ok = await this.refresh();
      if (!ok && this.ctx.now() >= this.#expiresAt) return null;
    }
    return this.#access;
  }

  refresh(): Promise<boolean> {
    if (this.#inflight) return this.#inflight;
    this.#inflight = this.doRefresh().finally(() => {
      this.#inflight = null;
    });
    return this.#inflight;
  }

  /**
   * One window at a time: they share the stored token, and each token works only once. A window that was late goes on with the
   * one the other window has stored by now.
   */
  private async doRefresh(): Promise<boolean> {
    const { locks } = (typeof navigator === 'undefined' ? {} : navigator) as {
      locks?: LockManager;
    };
    if (!locks || !this.#persisted) return this.renew();
    return (await locks.request('openwick-auth', async () => {
      const stored = await this.storedRefresh();
      if (stored && this.#refreshToken) this.#refreshToken = stored;
      return this.renew();
    })) as boolean;
  }
  private async renew(): Promise<boolean> {
    const rt = this.#refreshToken;
    if (!rt) {
      // API tokens / cookies cannot be refreshed: a 401 means the credential is gone.
      if (this.#state.status === 'signed-in' && this.#state.via !== 'cookie')
        await this.forceSignedOut('Your sign-in is no longer valid. Please sign in again.');
      return false;
    }
    const prev = this.#state;
    if (!prev.offline) this.set({ status: 'refreshing' });
    try {
      const json = await postForm(
        this.ctx,
        '/oauth/token',
        { grant_type: 'refresh_token', client_id: CLIENT_ID, refresh_token: rt },
        AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      );
      const t = asTokens(json);
      if (!t.refresh_token) throw new MarketError('Unexpected response from the platform');
      this.applyTokens(t);
      await this.persistRefresh();
      this.set({
        status: 'signed-in',
        user: t.user ?? prev.user,
        error: null,
        via: prev.via ?? 'oauth',
      });
      return true;
    } catch (e) {
      if (e instanceof OAuthError && (e.status === 400 || e.status === 401)) {
        // Revoked, expired or reuse detected: the whole token family is dead.
        await this.forceSignedOut('Your session expired. Please sign in again.');
        return false;
      }
      if (prev.offline) return false;
      // Network trouble: keep what we have and try again later.
      this.set({ status: 'signed-in', user: prev.user, via: prev.via });
      if (!this.#disposed && Number.isFinite(this.#expiresAt)) {
        if (this.#timer) this.#clearTimer(this.#timer);
        this.#timer = this.#setTimer(() => {
          this.#timer = null;
          void this.refresh();
        }, 30_000);
      }
      return false;
    }
  }

  private async forceSignedOut(message: string): Promise<void> {
    await this.wipe();
    this.set({ ...SIGNED_OUT, error: message });
  }

  private async wipe(): Promise<void> {
    if (this.#timer) this.#clearTimer(this.#timer);
    this.#timer = null;
    this.#access = null;
    this.#refreshToken = null;
    this.#expiresAt = Infinity;
    this.#persisted = false;
    this.#cookie = false;
    await Promise.allSettled([this.store.delete(REFRESH_KEY), this.store.delete(MANUAL_KEY)]);
  }

  // -- sign out
  async signOut(): Promise<void> {
    this.cancel();
    const rt = this.#refreshToken;
    const access = this.#access;
    const cookie = this.#cookie;
    await this.wipe();
    this.set({ ...SIGNED_OUT });
    // Best effort: the local sign-out already happened.
    try {
      if (cookie) {
        await this.ctx.fetch(`${this.ctx.base}/api/v1/auth/logout`, {
          method: 'POST',
          credentials: 'include',
        });
      } else if (rt || access) {
        await postForm(this.ctx, '/oauth/revoke', {
          client_id: CLIENT_ID,
          token: rt ?? access ?? undefined,
          token_type_hint: rt ? 'refresh_token' : 'access_token',
        });
      }
    } catch {
      /* offline: tokens expire on their own */
    }
  }

  // -- restore
  async restore(): Promise<void> {
    if (this.links) this.watchAppLinks(this.links);
    if (this.#state.status !== 'signed-out') return;
    try {
      if (
        (this.links && (await this.restoreDeepLink(this.links))) ||
        (this.env && (await this.restoreCallback()))
      ) {
        // Cancelled or refused, but somebody was signed in before (it only asked for sync): they stay signed in.
        if (this.current().status !== 'error' || !(await this.storedRefresh())) return;
        this.set({ ...SIGNED_OUT });
      }
      if (await this.restoreRefresh()) return;
      await this.restoreManual();
    } catch (e) {
      this.set({
        ...SIGNED_OUT,
        status: 'error',
        error: errMsg(e, 'Could not restore the session.'),
      });
    }
  }

  /** Phones: the app was started by the sign-in deep link (the system had stopped it while the browser was open). */
  protected async restoreDeepLink(links: DeepLinks): Promise<boolean> {
    const url = (await links.current().catch(() => [] as string[])).find(isAppCallback);
    return url ? this.finishAppLink(url) : false;
  }

  /**
   * Phones: a sign-in link that arrives while no sign-in is running in this app instance (the system restarted the app
   * and handed the link over after start-up). The running flow handles its own link.
   */
  private watchAppLinks(links: DeepLinks): void {
    if (this.#linkStop) return;
    this.#linkStop = () => {};
    void links
      .listen((urls) => {
        const url = urls.find(isAppCallback);
        if (url && !this.#abort && this.#state.status !== 'signed-in') void this.finishAppLink(url);
      })
      .then((stop) => {
        if (this.#disposed) stop();
        else this.#linkStop = stop;
      })
      .catch(() => undefined);
  }

  private async finishAppLink(url: string): Promise<boolean> {
    this.set({ status: 'signing-in', waiting: null });
    try {
      const tokens = await completeAppCallback(this.ctx, this.store, url);
      if (!tokens) {
        this.set({ ...SIGNED_OUT });
        return false;
      }
      await this.adopt({ kind: 'oauth', via: 'oauth', tokens }, true);
      return true;
    } catch (e) {
      this.set({ ...SIGNED_OUT, status: 'error', error: errMsg(e, 'Sign-in failed.') });
      return true;
    }
  }

  protected async restoreCallback(): Promise<boolean> {
    if (!this.env) return false;
    this.set({ status: 'signing-in', waiting: null });
    try {
      const done = await completeRedirect(this.ctx, this.env);
      if (!done) {
        this.set({ ...SIGNED_OUT });
        return false;
      }
      await this.adopt({ kind: 'oauth', via: 'oauth', tokens: done.tokens }, done.remember);
      return true;
    } catch (e) {
      this.set({ ...SIGNED_OUT, status: 'error', error: errMsg(e, 'Sign-in failed.') });
      return true;
    }
  }

  private async restoreRefresh(): Promise<boolean> {
    const raw = await this.store.get(REFRESH_KEY);
    if (!raw) return false;
    try {
      const v = JSON.parse(raw) as { siteUrl?: string; refresh_token?: string };
      if (v.siteUrl !== this.ctx.base || typeof v.refresh_token !== 'string') return false;
      this.#refreshToken = v.refresh_token;
      this.#persisted = true;
    } catch {
      return false;
    }
    this.set({ status: 'refreshing', via: 'oauth' });
    const ok = await this.refreshWithUser();
    if (!ok && this.#state.status !== 'signed-out')
      // Offline: keep the stored refresh token and report; `retry` goes on with it.
      this.set({
        ...SIGNED_OUT,
        status: 'error',
        error: 'Could not reach the Openwick platform.',
        offline: true,
      });
    return true;
  }
  private async refreshWithUser(): Promise<boolean> {
    const ok = await this.refresh();
    if (ok && !this.#state.user) {
      try {
        this.set({ user: await fetchMe(this.ctx, this.#access ?? '') });
      } catch {
        /* user fills in on the next market call */
      }
    }
    return ok;
  }

  async retry(): Promise<void> {
    if (!this.#state.offline) return;
    if (this.#refreshToken) await this.refreshWithUser();
    else await this.restoreManual();
  }

  private async restoreManual(): Promise<void> {
    const raw = await this.store.get(MANUAL_KEY);
    if (!raw) return;
    let token: string | null = null;
    try {
      const v = JSON.parse(raw) as { siteUrl?: string; token?: string };
      if (v.siteUrl && trimUrl(v.siteUrl) === this.ctx.base && v.token && isValidToken(v.token))
        token = v.token;
    } catch {
      /* ignore */
    }
    if (!token) return;
    if (!this.#state.offline) this.set({ status: 'signing-in' });
    try {
      this.#access = token;
      this.set({
        ...SIGNED_OUT,
        status: 'signed-in',
        user: await fetchMe(this.ctx, token),
        via: 'token',
      });
    } catch (e) {
      this.#access = null;
      if (e instanceof MarketError && e.status === 401) {
        await this.store.delete(MANUAL_KEY);
        this.set({ ...SIGNED_OUT, error: 'The saved API token is no longer valid.' });
      } else {
        this.set({
          ...SIGNED_OUT,
          status: 'error',
          error: errMsg(e, 'Could not reach the Openwick platform.'),
          offline: true,
        });
      }
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.#linkStop?.();
    this.#linkStop = null;
    if (this.#timer) this.#clearTimer(this.#timer);
    this.#timer = null;
    this.cancel();
  }
}

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

const unsupported = (what: string) => new MarketError(`${what} is not available here.`);

/** Desktop: system browser + loopback + PKCE. */
export class LoopbackAuth extends BaseAuth {
  protected async acquire(m: SignInMethod, h: FlowHooks): Promise<Grant> {
    if (m.kind !== 'provider') throw unsupported('This sign-in method');
    return loopbackFlow(this.ctx, m.provider, h);
  }
}

/** Web. `cookie: true` keeps the platform's HttpOnly session (app embedded on the platform origin). */
export class RedirectAuth extends BaseAuth {
  constructor(
    options: AuthOptions,
    private readonly cookie = false,
  ) {
    super(options);
  }
  protected async acquire(m: SignInMethod, h: FlowHooks): Promise<Grant> {
    if (m.kind !== 'provider') throw unsupported('This sign-in method');
    const env = this.env;
    if (!env) throw unsupported('Browser sign-in');
    if (this.cookie) {
      const redirect = `${env.location.origin}${env.location.pathname}`;
      h.waiting('browser');
      env.location.assign(
        `${this.ctx.base}/login?redirect=${encodeURIComponent(redirect)}${m.provider ? `&provider=${m.provider}` : ''}`,
      );
      return { kind: 'navigating' };
    }
    return redirectFlow(this.ctx, env, m.provider, h);
  }
  override async restore(): Promise<void> {
    if (!this.cookie) return super.restore();
    try {
      const res = await this.ctx.fetch(`${this.ctx.base}/api/v1/auth/me`, {
        headers: { Accept: 'application/json' },
        credentials: 'include',
      });
      if (res.ok) await this.adopt({ kind: 'cookie', user: (await res.json()) as User }, false);
    } catch {
      /* signed out / offline */
    }
  }
}

/** RFC 8628 device code. */
export class DeviceAuth extends BaseAuth {
  protected async acquire(m: SignInMethod, h: FlowHooks): Promise<Grant> {
    if (m.kind !== 'device') throw unsupported('This sign-in method');
    return deviceFlow(this.ctx, h);
  }
}

/** A pasted `owk_…` API token. */
export class ManualTokenAuth extends BaseAuth {
  protected async acquire(m: SignInMethod, h: FlowHooks): Promise<Grant> {
    if (m.kind !== 'token') throw unsupported('This sign-in method');
    return manualFlow(this.ctx, m.token, h.signal);
  }
}

/** What the app uses: every method, routed by runtime (desktop, embedded web, standalone web). */
export class PlatformAuth extends BaseAuth {
  constructor(
    options: AuthOptions,
    private readonly embedded = false,
  ) {
    super(options);
  }
  protected async acquire(m: SignInMethod, h: FlowHooks): Promise<Grant> {
    switch (m.kind) {
      case 'device':
        return deviceFlow(this.ctx, h);
      case 'token':
        return manualFlow(this.ctx, m.token, h.signal);
      case 'provider': {
        if (this.embedded && this.env) {
          h.waiting('browser');
          this.env.location.assign(
            `${this.ctx.base}/login?redirect=${encodeURIComponent(`${this.env.location.origin}${this.env.location.pathname}`)}${m.provider ? `&provider=${m.provider}` : ''}`,
          );
          return { kind: 'navigating' };
        }
        if (this.links) return deepLinkFlow(this.ctx, this.store, this.links, m.provider, h);
        if (this.options.invoke !== undefined || isTauri())
          return loopbackFlow(this.ctx, m.provider, h);
        if (!this.env) throw unsupported('Browser sign-in');
        return redirectFlow(this.ctx, this.env, m.provider, h);
      }
    }
  }
  override async restore(): Promise<void> {
    if (!this.embedded) return super.restore();
    try {
      const res = await this.ctx.fetch(`${this.ctx.base}/api/v1/auth/me`, {
        headers: { Accept: 'application/json' },
        credentials: 'include',
      });
      if (res.ok) await this.adopt({ kind: 'cookie', user: (await res.json()) as User }, false);
    } catch {
      /* signed out / offline */
    }
  }
}

/** In-memory session for unit tests (and component tests): no network, scriptable. */
export class MockAuth implements AuthSession {
  #state: AuthState = SIGNED_OUT;
  readonly #listeners = new Set<(s: AuthState) => void>();
  #token: string | null = null;
  refreshCount = 0;
  failRefresh = false;
  constructor(
    readonly user: User = {
      id: 'u1',
      email: 'test@example.com',
      username: 'test-user',
      display_name: 'Test User',
      avatar_url: null,
      role: 'user',
      is_creator: false,
      email_verified: true,
      created_at: '2026-01-01T00:00:00Z',
    },
  ) {}
  private set(s: AuthState) {
    this.#state = s;
    for (const l of [...this.#listeners]) l(s);
  }
  current() {
    return this.#state;
  }
  onChange(cb: (s: AuthState) => void) {
    this.#listeners.add(cb);
    return () => this.#listeners.delete(cb);
  }
  async signIn(m: SignInMethod): Promise<void> {
    this.#token = `owk_mock${m.kind}0001`;
    this.set({
      ...SIGNED_OUT,
      status: 'signed-in',
      user: this.user,
      via: m.kind === 'token' ? 'token' : 'oauth',
    });
  }
  async allow(): Promise<boolean> {
    return true;
  }
  async signOut() {
    this.#token = null;
    this.set(SIGNED_OUT);
  }
  cancel() {}
  async accessToken() {
    return this.#token;
  }
  currentToken() {
    return this.#token;
  }
  async refresh() {
    if (this.failRefresh || !this.#token) {
      this.#token = null;
      this.set({ ...SIGNED_OUT, error: 'Your session expired. Please sign in again.' });
      return false;
    }
    this.refreshCount++;
    this.#token = `owk_mockrefreshed${this.refreshCount}`;
    return true;
  }
  async restore() {}
  async retry() {}
  dispose() {}
}

/** Build the right session for this runtime. Returns null for the mock marketplace (it has no accounts). */
export function createAuthSession(o: {
  platformUrl: string;
  embedded: boolean;
  deviceName?: string;
}): AuthSession {
  return new PlatformAuth(
    {
      platformUrl: o.embedded ? '' : o.platformUrl,
      deviceName:
        o.deviceName ??
        (isMobileShell() ? 'Openwick mobile' : isTauri() ? 'Openwick desktop' : 'Openwick web'),
    },
    o.embedded,
  );
}
