import { DataError } from './types';

const lastCall = new Map<string, number>();
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });

/** A request can hang forever on a connection that died while the device slept. */
const TIMEOUT_MS = 20_000;

/** Fails when `run` takes too long, and stops the request. */
async function withTimeout<T>(
  ms: number,
  outer: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort(outer?.reason);
  if (outer?.aborted) stop();
  outer?.addEventListener('abort', stop);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(ctrl.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Timeout'));
          ctrl.abort();
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', stop);
  }
}

export interface FetchJsonOptions {
  signal?: AbortSignal;
  /** Name shown in error messages, e.g. `Bybit`. */
  label: string;
  /** Minimum gap between two requests to the same host (ms). Default 120. */
  minGapMs?: number;
  /** Retries on HTTP 429 / 5xx / network errors. Default 3. */
  retries?: number;
  fetchImpl?: typeof fetch;
  /** Sent as JSON with a POST: some exchanges take their questions that way. */
  body?: unknown;
  /** For one try, answer included. Default 20 s. */
  timeoutMs?: number;
  /** Test hook: replaces real sleeping. */
  sleepImpl?: (ms: number) => Promise<void>;
}

/**
 * JSON (GET, or POST with `body`) with per-host spacing (rate-limit friendliness) and exponential retry on 429/5xx,
 * honouring `Retry-After`. Throws `DataError` with a message that says which exchange failed.
 */
export async function fetchJson(url: string, o: FetchJsonOptions): Promise<unknown> {
  const doFetch = o.fetchImpl ?? fetch;
  const wait = o.sleepImpl ?? ((ms: number) => sleep(ms, o.signal));
  const retries = o.retries ?? 3;
  const gap = o.minGapMs ?? 120;
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* keep raw */
  }
  for (let attempt = 0; ; attempt++) {
    const now = Date.now();
    const next = Math.max(now, (lastCall.get(host) ?? 0) + gap);
    lastCall.set(host, next);
    if (next > now) await wait(next - now);
    let res: Response;
    let body: { json: unknown } | { bad: unknown } | null = null;
    try {
      res = await withTimeout(o.timeoutMs ?? TIMEOUT_MS, o.signal, async (signal) => {
        const r = await doFetch(
          url,
          o.body === undefined
            ? { signal }
            : {
                signal,
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(o.body),
              },
        );
        if (r.ok)
          body = await r.json().then(
            (json: unknown) => ({ json }),
            (bad: unknown) => ({ bad }),
          );
        return r;
      });
    } catch (e) {
      if (o.signal?.aborted || e instanceof DataError) throw e;
      if (attempt < retries) {
        await wait(400 * 2 ** attempt);
        continue;
      }
      // fetch() rejects on network failure and on CORS blocks alike, without telling which.
      throw new DataError(`Could not reach ${o.label} (network error or blocked by CORS)`, e);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const ra = Number(res.headers.get('retry-after'));
      await wait(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 500 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new DataError(`${o.label} returned HTTP ${res.status}`);
    const b = body as { json: unknown } | { bad: unknown } | null;
    if (b && 'json' in b) return b.json;
    if (o.signal?.aborted) throw o.signal.reason;
    throw new DataError(`${o.label} sent a response that is not JSON`, b?.bad);
  }
}

/** Sort ascending by time and drop duplicate open times (last one wins). */
export function sortDedupe<T extends { time: number }>(rows: T[]): T[] {
  const m = new Map<number, T>();
  for (const r of rows) m.set(r.time, r);
  return [...m.values()].sort((a, b) => a.time - b.time);
}
