import { BinanceRestProvider } from './binance';
import { BinanceStream } from './binance-ws';
import { DemoProvider } from './demo';
import { DemoStream } from './demo-stream';
import { TauriProvider, isTauri } from './tauri';
import type { DataProvider } from './types';
import type { StreamingProvider } from './stream';

export * from './types';
export * from './stream';
export * from './symbols';
export { BinanceRestProvider, DemoProvider, TauriProvider, BinanceStream, DemoStream, isTauri };

/** Primary provider for the current runtime. */
export function createPrimaryProvider(): DataProvider {
  return isTauri() ? new TauriProvider() : new BinanceRestProvider();
}

export function createFallbackProvider(): DataProvider {
  return new DemoProvider();
}

/**
 * Live data source. Inside Tauri the webview connects to Binance directly as well (the CSP
 * allows the stream host), so the same provider is used everywhere.
 */
export function createStreamingProvider(demo: boolean): StreamingProvider {
  return demo ? new DemoStream() : new BinanceStream();
}
