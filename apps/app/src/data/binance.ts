import type { Candle } from '@openwick/chart';
import {
  isObj,
  sourceSymbol,
  stepText,
  type ExchangeOptions,
  type SourceSymbol,
} from './exchange-common';
import { fetchJson } from './http';
import { DataError, type DataProvider, type KlinesRequest, type KlinesResult } from './types';

const BASE = 'https://api.binance.com/api/v3/klines';
const INFO = 'https://api.binance.com/api/v3/exchangeInfo';
const PERP_BASE = 'https://fapi.binance.com/fapi/v1';

/**
 * Parse Binance's kline array-of-arrays:
 * [openTime, open, high, low, close, volume, closeTime, ...] with prices as strings.
 */
export function parseBinanceKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) throw new DataError('Unexpected response from Binance');
  const out: Candle[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6) throw new DataError('Malformed kline row');
    const c: Candle = {
      time: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    };
    if (Object.values(c).some((v) => !Number.isFinite(v))) throw new DataError('Non-numeric kline');
    out.push(c);
  }
  return out;
}

/** `/fapi/v1/exchangeInfo`: the perpetual futures. */
export function parseBinancePerps(raw: unknown): SourceSymbol[] {
  if (!isObj(raw) || !Array.isArray(raw.symbols))
    throw new DataError('Unexpected response from Binance');
  return raw.symbols
    .filter((s) => isObj(s) && s.contractType === 'PERPETUAL' && s.status === 'TRADING')
    .map((s) =>
      sourceSymbol(
        'binance',
        String(s.symbol),
        String(s.baseAsset),
        String(s.quoteAsset),
        true,
        priceFilter(s),
      ),
    );
}

/** `pricePrecision` is something else there: BTCUSDT has 2 and moves in steps of 0.1. */
function priceFilter(symbol: unknown): string | undefined {
  const all: unknown[] = isObj(symbol) && Array.isArray(symbol.filters) ? symbol.filters : [];
  const f = all.filter(isObj).find((x) => x.filterType === 'PRICE_FILTER');
  return stepText(f?.tickSize);
}

/** The price step of one spot market. The app has no full list of them. */
export async function fetchBinanceTick(
  symbol: string,
  o: ExchangeOptions & { signal?: AbortSignal } = {},
): Promise<string | undefined> {
  const url = `${INFO}?symbol=${encodeURIComponent(symbol)}`;
  const raw = await fetchJson(url, { label: 'Binance', retries: 1, ...o });
  return isObj(raw) && Array.isArray(raw.symbols) ? priceFilter(raw.symbols[0]) : undefined;
}

export async function fetchBinancePerps(
  o: ExchangeOptions & { signal?: AbortSignal } = {},
): Promise<SourceSymbol[]> {
  return parseBinancePerps(
    await fetchJson(`${PERP_BASE}/exchangeInfo`, { label: 'Binance', retries: 1, ...o }),
  );
}

/** Public, key-less Binance klines fetched straight from the browser. */
export class BinanceRestProvider implements DataProvider {
  readonly id = 'binance-rest';
  readonly label = 'Binance (public REST)';
  constructor(private readonly perp = false) {}

  async getKlines({
    symbol,
    timeframe,
    limit = 500,
    before,
    signal,
  }: KlinesRequest): Promise<KlinesResult> {
    const url = `${this.perp ? `${PERP_BASE}/klines` : BASE}?symbol=${encodeURIComponent(symbol)}&interval=${timeframe}&limit=${limit}${before === undefined ? '' : `&endTime=${before - 1}`}`;
    let res: Response;
    try {
      res = await fetch(url, { signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      // fetch() rejects on network failure and on CORS blocks alike, without telling which.
      throw new DataError('Could not reach Binance (network error or blocked by CORS)', e);
    }
    if (!res.ok) {
      let detail = '';
      try {
        const body = (await res.json()) as { msg?: string };
        if (body.msg) detail = `: ${body.msg}`;
      } catch {
        /* ignore */
      }
      throw new DataError(`Binance returned HTTP ${res.status}${detail}`);
    }
    return {
      candles: parseBinanceKlines(await res.json()),
      source: this.label,
      synthetic: false,
    };
  }
}
