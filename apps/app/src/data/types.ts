import type { Candle } from '@openwick/chart';

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
export const TIMEFRAMES: readonly Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 3_600_000,
  '4h': 4 * 3_600_000,
  '1d': 86_400_000,
};

export interface KlinesRequest {
  symbol: string;
  timeframe: Timeframe;
  limit?: number;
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
