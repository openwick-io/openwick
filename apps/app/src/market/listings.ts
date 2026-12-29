/**
 * Public marketplace listings (open-source indicators and strategies on openwick.io). Reading them needs no account:
 * `GET /api/v1/listings` and `GET /api/v1/listings/:slug` are public, so this works signed out and offline-first apps
 * simply show a friendly message when the site cannot be reached.
 */
import { MarketError } from './errors';

export type ListingKind = 'indicator' | 'strategy';
export type ListingSort = 'newest' | 'forks' | 'name';

export interface ListingParam {
  name: string;
  type: 'int' | 'float' | 'bool' | 'str';
  def: number | boolean | string;
}

export interface ListingSummary {
  id: string;
  slug: string;
  kind: ListingKind;
  title: string;
  summary: string;
  tags: string[];
  creator: {
    username: string;
    display_name: string;
    avatar_url: string | null;
    /** 1 to 10 for a founding creator. */
    founder?: number | null;
  };
  timeframe: string;
  /** A few raw values of the author's equity curve (strategies) or price (indicators). */
  preview: number[];
  version: number;
  updated_at: string;
  license: string | null;
  params: ListingParam[];
  forks?: number;
  /** The cheapest price in cents; 0 or missing for free listings. */
  from_price_cents?: number;
  currency?: string;
  source_mode?: 'open' | 'closed';
  /** The author's test result in short (strategies). */
  stats?: ListingSample['stats'];
}

/** The author's test result stored with the listing. */
export interface ListingSample {
  symbol: string;
  interval: string;
  bars: number;
  stats?: {
    trades: number;
    win_rate: number | null;
    net_return_pct: number;
    max_drawdown_pct: number;
  } | null;
  equity?: Array<[number, number]>;
}

export interface ListingDetail extends ListingSummary {
  /** Open-source listings carry their code: every `.star` file by path (`main.star` is the entry). */
  files?: Record<string, string>;
  source?: string;
  sample?: ListingSample | null;
  forked_from?: { slug: string; title: string; username: string } | null;
}

export interface ListingQuery {
  q?: string;
  kind?: ListingKind;
  sort?: ListingSort;
  cursor?: string;
  limit?: number;
}

export interface ListingPage {
  items: ListingSummary[];
  total: number;
  next_cursor: string | null;
}

const UNREACHABLE =
  'Could not reach the Openwick marketplace. Please check your connection and try again.';

async function get<T>(siteUrl: string, path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${siteUrl}/api/v1${path}`, {
      headers: { accept: 'application/json' },
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new MarketError(UNREACHABLE, { cause: e });
  }
  if (!res.ok) {
    if (res.status === 404)
      throw new MarketError('This listing is no longer available.', { status: 404 });
    throw new MarketError(UNREACHABLE, { status: res.status });
  }
  try {
    return (await res.json()) as T;
  } catch (e) {
    throw new MarketError('Unexpected response from the marketplace.', {
      status: res.status,
      cause: e,
    });
  }
}

export function listingQueryString(q: ListingQuery): string {
  const p = new URLSearchParams();
  if (q.q?.trim()) p.set('q', q.q.trim().slice(0, 60));
  if (q.kind) p.set('kind', q.kind);
  if (q.sort && q.sort !== 'newest') p.set('sort', q.sort);
  if (q.cursor) p.set('cursor', q.cursor);
  p.set('limit', String(q.limit ?? 24));
  return `?${p}`;
}

export async function fetchListings(
  siteUrl: string,
  q: ListingQuery,
  signal?: AbortSignal,
): Promise<ListingPage> {
  const r = await get<Partial<ListingPage>>(siteUrl, `/listings${listingQueryString(q)}`, signal);
  return {
    items: Array.isArray(r.items) ? r.items : [],
    total: typeof r.total === 'number' ? r.total : 0,
    next_cursor: typeof r.next_cursor === 'string' ? r.next_cursor : null,
  };
}

export async function fetchListing(
  siteUrl: string,
  slug: string,
  signal?: AbortSignal,
): Promise<ListingDetail> {
  const l = await get<Partial<ListingDetail>>(
    siteUrl,
    `/listings/${encodeURIComponent(slug)}`,
    signal,
  );
  if (!l || typeof l.slug !== 'string' || !l.creator)
    throw new MarketError('Unexpected response from the marketplace.');
  return { tags: [], params: [], preview: [], ...l } as ListingDetail;
}

/** The files of a listing (older responses only carry `source`). */
export const listingFiles = (l: ListingDetail): Record<string, string> | null =>
  l.files && Object.keys(l.files).length
    ? l.files
    : typeof l.source === 'string'
      ? { 'main.star': l.source }
      : null;

/** Raw values scaled to 0..1 for a sparkline. */
export function normalise(values: readonly number[]): number[] {
  if (values.length < 2) return [];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return values.map((v) => (hi === lo ? 0.5 : (v - lo) / (hi - lo)));
}
