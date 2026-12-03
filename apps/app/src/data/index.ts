import { BinanceRestProvider } from './binance';
import { DemoProvider } from './demo';
import { TauriProvider, isTauri } from './tauri';
import type { DataProvider } from './types';

export * from './types';
export { BinanceRestProvider, DemoProvider, TauriProvider };

/** Primary provider for the current runtime. */
export function createPrimaryProvider(): DataProvider {
  return isTauri() ? new TauriProvider() : new BinanceRestProvider();
}

export function createFallbackProvider(): DataProvider {
  return new DemoProvider();
}
