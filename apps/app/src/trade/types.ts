/** The shapes of `crates/trade` as JSON. Every amount is a decimal string: money is never calculated in floats. */
export type Side = 'buy' | 'sell';

export interface Instrument {
  id: string;
  base: string;
  quote: string;
  tick: string;
  step: string;
  min_notional: string;
  /** A perpetual future: long and short with leverage. */
  perp?: boolean;
}
export type Size = { unit: 'base' | 'quote' | 'margin' | 'percent'; value: string };
export type Kind =
  | { type: 'market' }
  | { type: 'limit'; price: string }
  | { type: 'stop'; trigger: string }
  | { type: 'stop_limit'; trigger: string; price: string }
  | { type: 'trail'; by: string; trigger?: string };
/** Until cancelled, at once or not at all (2x), or only if it waits. */
export type Tif = 'gtc' | 'ioc' | 'fok' | 'post';

export interface Intent {
  instrument: Instrument;
  side: Side;
  size: Size;
  kind: Kind;
  take_profit?: string | null;
  stop_loss?: string | null;
  close?: boolean;
  reduce_only?: boolean;
  tif?: Tif;
}

/** One amount as many limit orders in a price range. */
export interface Grid {
  instrument: Instrument;
  side: Side;
  from: string;
  to: string;
  count: number;
  total: { unit: 'base' | 'quote' | 'margin'; value: string };
  /** The order at the highest price is this many times larger than the one at the lowest. */
  skew: string;
  reduce_only?: boolean;
  tif?: Tif;
  take_profit?: string | null;
  stop_loss?: string | null;
}
export interface GridQuote {
  rungs: { price: string; qty: string }[];
  qty: string;
  value: string;
  average: string;
  fee: string;
  margin: string | null;
  liquidation: string | null;
  at_once: number;
}
/** Null: the exchange does not say. Never filled with a guess, because it is sent back when one of the two changes. */
export interface Margin {
  leverage: string | null;
  cross: boolean | null;
}
export interface Position {
  instrument: Instrument;
  side: Side;
  qty: string;
  /** Size times entry price. */
  cost: string;
  margin: string;
  fees: string;
}

export interface Order {
  /** A number in the paper account, text at an exchange. */
  id: number | string;
  instrument: Instrument;
  side: Side;
  kind: Kind;
  qty: string;
  role: 'entry' | 'takeprofit' | 'stoploss' | 'liquidation';
  state: 'open' | 'filled' | 'cancelled' | 'rejected';
  /** Fill price and fee, when filled. */
  price?: string;
  fee?: string;
  reason?: string;
  created_ms: number;
  updated_ms: number;
  pnl: string | null;
  reduce_only?: boolean;
  tif?: Tif;
  grid?: number | string | null;
  /** At an exchange: how much of it is filled, and whether it can only be cancelled. */
  filled?: string;
  fixed?: boolean;
  /** For a futures entry: placed when it fills. */
  take_profit?: string | null;
  stop_loss?: string | null;
}
export interface Holding {
  instrument: Instrument;
  qty: string;
  cost: string;
}
export interface Account {
  cash: Record<string, string>;
  holdings: Record<string, Holding>;
  open: Order[];
  history: Order[];
  positions: Record<string, Position>;
  margins: Record<string, Margin>;
}
export interface Quote {
  qty: string;
  price: string;
  value: string;
  fee: string;
  free: string;
  margin: string | null;
  liquidation: string | null;
  at_once: boolean;
}
export interface Outcome {
  account: Account;
  quote?: Quote;
  changed: Order[];
  reserved: Record<string, string>;
  grid?: GridQuote;
  free: Record<string, string>;
  liquidation: Record<string, string>;
  quiet: Record<string, [string | null, string | null]>;
}
export type Command =
  | { do: 'open'; quote: string }
  | { do: 'preview'; intent: Intent; price: string }
  | { do: 'place'; intent: Intent; price: string; now: number }
  | { do: 'price'; market: string; price: string; now: number }
  | { do: 'amend'; id: number; price: string; market_price: string; qty?: string; now: number }
  | { do: 'preview_grid'; grid: Grid; price: string }
  | { do: 'place_grid'; grid: Grid; price: string; now: number }
  | { do: 'cancel_grid'; grid: number; now: number }
  | { do: 'set_margin'; market: string; margin: Margin }
  | {
      do: 'protect';
      market: string;
      take_profit: string | null;
      stop_loss: string | null;
      price: string;
      now: number;
    }
  | { do: 'cancel'; id: number; now: number }
  | { do: 'cancel_all'; now: number }
  | { do: 'reset' };

export const orderPrice = (k: Kind): string | null =>
  k.type === 'market' ? null : k.type === 'limit' ? k.price : (k.trigger ?? null);
