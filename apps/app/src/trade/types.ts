/** The shapes of `crates/trade` as JSON. Every amount is a decimal string: money is never calculated in floats. */
export type Side = 'buy' | 'sell';

export interface Instrument {
  id: string;
  base: string;
  quote: string;
  tick: string;
  step: string;
  min_notional: string;
}
export type Size = { unit: 'base' | 'quote' | 'percent'; value: string };
export type Kind =
  { type: 'market' } | { type: 'limit'; price: string } | { type: 'stop'; trigger: string };

export interface Intent {
  instrument: Instrument;
  side: Side;
  size: Size;
  kind: Kind;
  take_profit?: string | null;
  stop_loss?: string | null;
  close?: boolean;
}

export interface Order {
  id: number;
  instrument: Instrument;
  side: Side;
  kind: Kind;
  qty: string;
  role: 'entry' | 'takeprofit' | 'stoploss';
  state: 'open' | 'filled' | 'cancelled' | 'rejected';
  /** Fill price and fee, when filled. */
  price?: string;
  fee?: string;
  reason?: string;
  created_ms: number;
  updated_ms: number;
  pnl: string | null;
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
}
export interface Quote {
  qty: string;
  price: string;
  value: string;
  fee: string;
  free: string;
}
export interface Outcome {
  account: Account;
  quote?: Quote;
  changed: Order[];
  reserved: Record<string, string>;
}
export type Command =
  | { do: 'open'; quote: string }
  | { do: 'preview'; intent: Intent; price: string }
  | { do: 'place'; intent: Intent; price: string; now: number }
  | { do: 'price'; market: string; price: string; now: number }
  | { do: 'amend'; id: number; price: string; market_price: string; now: number }
  | { do: 'cancel'; id: number; now: number }
  | { do: 'cancel_all'; now: number }
  | { do: 'reset' };

export const orderPrice = (k: Kind): string | null =>
  k.type === 'limit' ? k.price : k.type === 'stop' ? k.trigger : null;
