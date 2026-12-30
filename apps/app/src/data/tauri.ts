import type { Candle } from '@openwick/chart';
import { PAGE } from './binance';
import { backfill } from './exchange-common';
import {
  DataError,
  TIMEFRAME_MS,
  type DataProvider,
  type KlinesRequest,
  type KlinesResult,
} from './types';

/** True when running inside a Tauri webview (desktop/mobile shell). */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Mirrors `openwick_core::Candle` (serde, camelCase not applied: fields are single words). */
type RustCandle = Candle;

/** Desktop/mobile provider: calls the Rust `fetch_klines` command (crates/core under the hood). */
export class TauriProvider implements DataProvider {
  readonly id = 'tauri-binance';
  readonly label = 'Binance via Rust core';

  async getKlines({
    symbol,
    timeframe,
    limit = 500,
    before,
  }: KlinesRequest): Promise<KlinesResult> {
    // Imported lazily so the plain web bundle never needs the Tauri runtime.
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      const candles = await backfill(
        { limit, before, page: PAGE, step: TIMEFRAME_MS[timeframe], parallel: 6 },
        (n, end) =>
          invoke<RustCandle[]>('fetch_klines', {
            symbol,
            interval: timeframe,
            limit: n,
            before: end,
          }),
      );
      return { candles, source: this.label, synthetic: false };
    } catch (e) {
      throw new DataError(typeof e === 'string' ? e : 'Rust klines command failed', e);
    }
  }
}
