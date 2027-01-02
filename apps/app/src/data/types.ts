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
export type UsualTimeframe = (typeof TIMEFRAMES)[number];
/** A bar size of the user's own, like `45m`, `10h` or `2d`. Made by `parseTimeframe` only. */
export type CustomTimeframe = string & { readonly custom: true };
export type Timeframe = UsualTimeframe | CustomTimeframe;

export const isUsual = (v: unknown): v is UsualTimeframe =>
  typeof v === 'string' && (TIMEFRAMES as readonly string[]).includes(v);

const UNIT_MIN: Record<string, number> = { m: 1, h: 60, d: 1440 };
const MAX_CUSTOM_MIN = 30 * 1440;
/**
 * What somebody typed, in one way of writing it: `45` and `45m` are 45 minutes, `60m` is `1h`, `24h` is `1d`. Null when it
 * is no bar size, or a longer one than 30 days.
 */
export function parseTimeframe(text: string): Timeframe | null {
  const t = text.trim();
  if (isUsual(t)) return t;
  const m = /^(\d{1,5})\s*([a-z]*)$/i.exec(t);
  const unit =
    m && { '': 'm', min: 'm', m: 'm', h: 'h', d: 'd' }[m[2] === 'M' ? 'x' : m[2]!.toLowerCase()];
  if (!unit) return null;
  const min = Number(m[1]) * UNIT_MIN[unit]!;
  if (min < 1 || min > MAX_CUSTOM_MIN) return null;
  const tf = min % 1440 === 0 ? `${min / 1440}d` : min % 60 === 0 ? `${min / 60}h` : `${min}m`;
  return tf === '7d' ? '1w' : (tf as Timeframe);
}
export const isTimeframe = (v: unknown): v is Timeframe =>
  typeof v === 'string' && v.length < 8 && parseTimeframe(v) === v;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Bar length in ms. `1M` is calendar based; 30 days is an approximation (candle width only). */
const USUAL_MS: Record<UsualTimeframe, number> = {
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

/** Bar length in ms. */
export const tfMs = (t: Timeframe): number =>
  isUsual(t) ? USUAL_MS[t] : parseInt(t, 10) * UNIT_MIN[t.slice(-1)]! * MIN;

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

export const TIMEFRAME_GROUPS: readonly {
  title: TimeframeGroup;
  items: readonly UsualTimeframe[];
}[] = [
  { title: 'Seconds', items: ['1s'] },
  { title: 'Minutes', items: ['1m', '3m', '5m', '15m', '30m'] },
  { title: 'Hours', items: ['1h', '2h', '4h', '6h', '8h', '12h'] },
  { title: 'Days', items: ['1d', '3d', '1w', '1M'] },
];

/** Short toolbar label (`1D`, `1W`, `1M` follow TradingView; `1m` minutes vs `1M` month stay distinct). */
const LABEL: Record<UsualTimeframe, string> = {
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

const LONG: Record<UsualTimeframe, string> = {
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

export const tfLabel = (t: Timeframe): string =>
  isUsual(t) ? LABEL[t] : t.endsWith('d') ? t.toUpperCase() : t;
export const tfLong = (t: Timeframe): string =>
  isUsual(t)
    ? LONG[t]
    : `${parseInt(t, 10)} ${{ m: 'minutes', h: 'hours', d: 'days' }[t.slice(-1)] ?? ''}`;

/** More pinned ones than this do not fit anywhere. */
const MAX_FAVOURITES = 24;
/** Validate persisted favourites: known values only, deduped, shortest first. */
export function sanitizeFavourites(raw: unknown): Timeframe[] {
  if (!Array.isArray(raw)) return [...DEFAULT_FAVOURITE_TIMEFRAMES];
  return [...new Set(raw.filter(isTimeframe))]
    .slice(0, MAX_FAVOURITES)
    .sort((a, b) => tfMs(a) - tfMs(b));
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
