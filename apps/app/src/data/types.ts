import type { Candle } from '@openwick/chart';

/** Every kline interval Binance offers (`1s` only exists on spot). */
export const TIMEFRAMES = [
  '1s',
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1M',
] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const isTimeframe = (v: unknown): v is Timeframe =>
  typeof v === 'string' && (TIMEFRAMES as readonly string[]).includes(v);

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Bar length in ms. `1M` is calendar based; 30 days is an approximation (candle width only). */
export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1s': 1_000,
  '1m': MIN,
  '3m': 3 * MIN,
  '5m': 5 * MIN,
  '15m': 15 * MIN,
  '30m': 30 * MIN,
  '1h': HOUR,
  '2h': 2 * HOUR,
  '4h': 4 * HOUR,
  '6h': 6 * HOUR,
  '8h': 8 * HOUR,
  '12h': 12 * HOUR,
  '1d': DAY,
  '3d': 3 * DAY,
  '1w': 7 * DAY,
  '1M': 30 * DAY,
};

/** Timeframes pinned in the toolbar by default. */
export const DEFAULT_FAVOURITE_TIMEFRAMES: readonly Timeframe[] = [
  '1m',
  '5m',
  '15m',
  '1h',
  '4h',
  '1d',
];

export type TimeframeGroup = 'Seconds' | 'Minutes' | 'Hours' | 'Days';

export const TIMEFRAME_GROUPS: readonly { title: TimeframeGroup; items: readonly Timeframe[] }[] = [
  { title: 'Seconds', items: ['1s'] },
  { title: 'Minutes', items: ['1m', '3m', '5m', '15m', '30m'] },
  { title: 'Hours', items: ['1h', '2h', '4h', '6h', '8h', '12h'] },
  { title: 'Days', items: ['1d', '3d', '1w', '1M'] },
];

/** Short toolbar label (`1D`, `1W`, `1M` follow TradingView; `1m` minutes vs `1M` month stay distinct). */
export const TF_LABEL: Record<Timeframe, string> = {
  '1s': '1s',
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '2h': '2h',
  '4h': '4h',
  '6h': '6h',
  '8h': '8h',
  '12h': '12h',
  '1d': '1D',
  '3d': '3D',
  '1w': '1W',
  '1M': '1M',
};

export const TF_LONG: Record<Timeframe, string> = {
  '1s': '1 second',
  '1m': '1 minute',
  '3m': '3 minutes',
  '5m': '5 minutes',
  '15m': '15 minutes',
  '30m': '30 minutes',
  '1h': '1 hour',
  '2h': '2 hours',
  '4h': '4 hours',
  '6h': '6 hours',
  '8h': '8 hours',
  '12h': '12 hours',
  '1d': '1 day',
  '3d': '3 days',
  '1w': '1 week',
  '1M': '1 month',
};

/** Validate persisted favourites: known values only, deduped, in canonical order. */
export function sanitizeFavourites(raw: unknown): Timeframe[] {
  if (!Array.isArray(raw)) return [...DEFAULT_FAVOURITE_TIMEFRAMES];
  const set = new Set(raw.filter(isTimeframe));
  return TIMEFRAMES.filter((t) => set.has(t));
}

export interface KlinesRequest {
  symbol: string;
  timeframe: Timeframe;
  /** Number of most recent bars wanted. Providers paginate when one request cannot deliver them. */
  limit?: number;
  /** Only bars that open strictly before this time (ms): loads older history. */
  before?: number;
  signal?: AbortSignal;
}

export interface KlinesResult {
  candles: Candle[];
  /** Human readable origin, shown in the UI so users always know what they are looking at. */
  source: string;
  /** True when the data is synthetic and not real market data. */
  synthetic: boolean;
}

/**
 * A source of candles. Implementations: Binance REST (web), Tauri/Rust (desktop), deterministic
 * demo generator (offline fallback). Users can add their own (custom endpoints, API keys, ...).
 */
export interface DataProvider {
  readonly id: string;
  readonly label: string;
  getKlines(req: KlinesRequest): Promise<KlinesResult>;
}

export class DataError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'DataError';
  }
}
