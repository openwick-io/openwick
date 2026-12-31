import type { PlanInfo } from '../cloud/plan';
import type { AuthSession } from '../market/auth';
import { pack, unpack } from './codec';
import { Refused, type Answer, type Item, type Sending, type Server } from './engine';

export interface SyncDevice {
  id: string;
  name: string;
  last_seen: number;
  current: boolean;
}
/** Answer of `GET /api/v1/sync`. */
export interface SyncInfo extends PlanInfo {
  /** There is a cloud copy. */
  on: boolean;
  /** This device takes part. */
  joined?: boolean;
  generation?: string;
  level: 'none' | 'chart' | 'workspace';
  kinds: string[];
  max_bytes: number;
  bytes?: number;
  devices?: SyncDevice[];
  /** The plan ended: the cloud copy is deleted then. */
  delete_at?: number;
}

/** What a token says about itself. Only to notice a change, so an unreadable one is fine. */
export function claim(token: string | null, name: 'sub' | 'sid'): string {
  try {
    const part = (token ?? '').split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    return String((JSON.parse(atob(part)) as Record<string, unknown>)[name] ?? '');
  } catch {
    return '';
  }
}
/** Never longer than a day, also if a clock is wrong. */
const until = (at: unknown): number =>
  typeof at === 'number' && at > Date.now() ? Math.min(at, Date.now() + 25 * 3_600_000) : 0;
/** Somebody else signed in meanwhile, or sync was turned off. */
export class Switched extends Error {}

export class SyncApi implements Server {
  constructor(
    readonly base: string,
    private readonly session: AuthSession,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
    private readonly user: string | null = null,
  ) {}
  /** Only for this account: never sends anything with the token of another one, whoever is signed in by then. */
  as = (user: string): SyncApi => new SyncApi(this.base, this.session, this.fetchImpl, user);

  private async token(): Promise<string> {
    // The token and the user's data only go through an encrypted connection (or to a server on this computer).
    if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(this.base))
      throw new Refused(400, 'insecure', 'Sync needs an https address.');
    const token = await this.session.accessToken();
    if (!token) throw new Refused(401, 'unauthorized', 'Not signed in.');
    if (this.user !== null && claim(token, 'sub') !== this.user) throw new Switched();
    return token;
  }

  private async call(method: string, path: string, body?: BodyInit): Promise<Response> {
    const send = async () => {
      const token = await this.token();
      return this.fetchImpl(`${this.base}/api/v1/sync${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined
            ? {}
            : {
                'Content-Type':
                  typeof body === 'string' ? 'application/json' : 'application/octet-stream',
              }),
        },
        body,
        credentials: 'omit',
        signal: AbortSignal.timeout(60_000),
      });
    };
    let res = await send();
    if (res.status === 401 && (await this.session.refresh())) res = await send();
    if (res.ok) return res;
    const e = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
      retry_at?: unknown;
    };
    throw new Refused(res.status, e.error ?? `http_${res.status}`, e.message, until(e.retry_at));
  }
  private async json<T>(method: string, path: string, body?: object): Promise<T> {
    return (await this.call(method, path, body && JSON.stringify(body))).json() as Promise<T>;
  }

  info = () => this.json<SyncInfo>('GET', '');
  join = (device: string, name: string, create: boolean) =>
    this.json<{ generation: string; device: string }>('POST', '/join', { device, name, create });
  /** The plan, also without the permission to sync. */
  plan = async () => (await this.me('GET', 'plan')).json() as Promise<PlanInfo>;
  trial = async () => void (await this.me('POST', 'billing/trial'));
  private async me(method: 'GET' | 'POST', path: string): Promise<Response> {
    const token = await this.token();
    const res = await this.fetchImpl(`${this.base}/api/v1/me/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: '{}' } : {}),
      credentials: 'omit',
    });
    if (res.ok) return res;
    const e = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
      retry_at?: unknown;
    };
    throw new Refused(res.status, e.error ?? '', e.message ?? 'That did not work.');
  }
  rename = (device: string, name: string) => this.json('POST', '/device', { device, name });
  deleteCode = () => this.json<{ dev_code?: string }>('POST', '/delete/code', {});
  deleteCopy = (code: string) => this.json('DELETE', '', { code });

  versions = (generation: string, name: string) =>
    this.json<{ items: { rev: number; device: string; at: number }[] }>(
      'GET',
      `/history?${new URLSearchParams({ generation, kind: 'drawings', name })}`,
    );
  async version(generation: string, name: string, rev: number): Promise<Uint8Array> {
    const q = new URLSearchParams({ generation, kind: 'drawings', name, rev: String(rev) });
    const res = await this.call('GET', `/history?${q}`);
    return unpack(new Uint8Array(await res.arrayBuffer())).rest.slice();
  }

  async pull(generation: string, since: number) {
    const res = await this.call(
      'GET',
      `/pull?${new URLSearchParams({ generation, since: String(since) })}`,
    );
    const { header, rest } = unpack<{
      seq: number;
      more: boolean;
      items: (Omit<Item, 'data'> & { size: number })[];
    }>(new Uint8Array(await res.arrayBuffer()));
    let at = 0;
    const items = header.items.map(({ size, ...i }) => ({
      ...i,
      data: rest.slice(at, (at += size)),
    }));
    return { seq: header.seq, more: header.more, items };
  }
  async push(generation: string, items: Sending[]): Promise<Answer[]> {
    const header = {
      generation,
      items: items.map(({ kind, name, base_rev, write_id, data }) => ({
        kind,
        name,
        base_rev,
        write_id,
        ...(data ? { size: data.length } : { deleted: true }),
      })),
    };
    const body = pack(
      header,
      items.flatMap((i) => (i.data ? [i.data] : [])),
    );
    const res = await this.call('POST', '/push', body as BodyInit);
    return ((await res.json()) as { results: Answer[] }).results;
  }
}
