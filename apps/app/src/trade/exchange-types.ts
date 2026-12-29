import type { Kind, Side, Size, Tif } from './types';

/** The shapes of `crates/exchange` as JSON. Every amount is a decimal string. */
export interface ExchangeInfo {
  id: string;
  name: string;
  passphrase: boolean;
  demo: boolean;
  spot: boolean;
  futures: boolean;
  /** Take profit and stop loss can go with an order. */
  protect: boolean;
  guard: 'none' | 'set' | 'swap' | 'replace';
  replace: boolean;
  leverage: boolean;
  margin_mode: boolean;
}
export interface Account {
  id: string;
  exchange: string;
  name: string;
  env: 'demo' | 'live';
  trading: boolean;
  max_value: string | null;
  ask: 'all' | 'orders' | 'never';
}
/** Null: the exchange does not say. */
export interface Rights {
  trade: boolean | null;
  withdraw: boolean | null;
}
/** Goes to Rust once and is never given back. */
export interface Entered {
  exchange: string;
  env: Account['env'];
  name: string;
  key: string;
  secret: string;
  passphrase: string;
  /** The account whose key is replaced. */
  account: string | null;
}
export interface Overview {
  exchanges: ExchangeInfo[];
  accounts: Account[];
  /** Exchanges where orders with real money are possible. */
  live_orders: string[];
}
export interface MarketKey {
  symbol: string;
  product: 'spot' | 'linear';
}
export interface ExchangeMarket extends MarketKey {
  base: string;
  quote: string;
  tick: string;
  /** Base currency in one unit of the exchange's size. */
  contract: string;
  step: string;
  min_qty: string;
  min_value: string;
  max_leverage: string | null;
  open: boolean;
}
export type Dir = 'long' | 'short';
type MarginMode = 'cross' | 'isolated';
export interface ExchangePosition {
  venue_id: string | null;
  symbol: string;
  dir: Dir;
  qty: string;
  entry: string;
  mark: string | null;
  pnl: string | null;
  leverage: string | null;
  margin: MarginMode | null;
  liquidation: string | null;
  take_profit: string | null;
  stop_loss: string | null;
}
export interface ExchangeOrder {
  venue_id: string;
  client_id: string | null;
  market: MarketKey;
  side: Side;
  qty: string;
  filled: string;
  price: string | null;
  take_profit: string | null;
  stop_loss: string | null;
  reduce: boolean;
  trigger: boolean;
  plain: boolean;
  post: boolean;
  whole: boolean;
  grid: string | null;
}
export interface Snapshot {
  balances: { asset: string; total: string; free: string }[];
  positions: ExchangePosition[];
  orders: ExchangeOrder[];
  hedge: boolean;
  settings: { symbol: string; leverage: string | null; margin: MarginMode | null }[];
  partial: boolean;
}
export interface Entry {
  id: string;
  at: number;
  market: MarketKey;
  what: string;
  grid?: string;
  state: 'sending' | 'accepted' | 'rejected' | 'unknown' | 'dismissed';
  reason?: string;
  note?: string;
}
export interface Show {
  title: string;
  lines: [string, string][];
  warnings: string[];
}
export type Done =
  | { result: 'accepted'; note: string | null }
  | { result: 'rejected'; reason: string }
  | { result: 'unknown'; note: string };

export type Command =
  | {
      do: 'place';
      ask: {
        market: MarketKey;
        dir: Dir;
        action: 'open' | 'reduce';
        size: Size;
        kind: Kind;
        tif: Tif;
        take_profit: string | null;
        stop_loss: string | null;
      };
    }
  | {
      do: 'grid';
      grid: {
        market: MarketKey;
        dir: Dir;
        action: 'open' | 'reduce';
        from: string;
        to: string;
        count: number;
        total: { unit: 'base' | 'quote' | 'margin'; value: string };
        skew: string;
        tif: Tif;
        take_profit: string | null;
        stop_loss: string | null;
      };
    }
  | { do: 'amend'; id: string; price: string | null; qty: string | null }
  | {
      do: 'protect';
      symbol: string;
      dir: Dir;
      take_profit: string | null;
      stop_loss: string | null;
    }
  | { do: 'leverage'; symbol: string; leverage: string; margin: MarginMode }
  | { do: 'reverse'; symbol: string; dir: Dir }
  | { do: 'cancel'; id: string }
  | { do: 'cancel_grid'; grid: string }
  | { do: 'cancel_all' };
