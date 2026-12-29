import { isTauri } from './tauri';
import { DataError } from './types';

/**
 * `fetch` for exchanges that do not let web pages read their public data. The installed app asks through Rust, which
 * only allows the market data addresses of these exchanges (`crates/core/src/public.rs`).
 */
export const nativeFetch: typeof fetch = async (input) => {
  if (!isTauri()) throw new DataError('This market is only available in the desktop app.');
  const { invoke } = await import('@tauri-apps/api/core');
  const [status, body] = await invoke<[number, string]>('public_get', { url: String(input) });
  return new Response(body, { status });
};
