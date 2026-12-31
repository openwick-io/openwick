/** Wire types of the Openwick Platform API v1 (see the website repo's docs/API.md). */

export interface User {
  id: string;
  email: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  role: 'user' | 'admin';
  is_creator: boolean;
  email_verified: boolean;
  created_at: string;
}

export interface ListingCard {
  id: string;
  slug: string;
  kind: 'strategy' | 'indicator';
  title: string;
  summary: string;
  category: string;
  tags: string[];
  markets: string[];
  symbols: string[];
  timeframe: string;
  rating_avg: number;
  rating_count: number;
  sales_count: number;
  from_price_cents: number;
  currency: string;
  billing_from: 'one_time' | 'monthly' | 'yearly';
  creator: { username: string; display_name: string; avatar_url: string | null; level: string };
  /** 0..1 normalised sparkline, ≤ 60 points. May be []. */
  preview: number[];
}

export interface Tier {
  id: string;
  tier: 'basic' | 'standard' | 'pro';
  title: string;
  description: string;
  features: string[];
  billing: 'one_time' | 'monthly' | 'yearly';
  price_cents: number;
  currency: string;
  max_symbols: number;
}

export type SignalSide = 'buy' | 'sell' | 'close';

export interface SignalEvent {
  id: number;
  listing_id: string;
  listing_slug: string;
  listing_title: string;
  symbol: string;
  interval: string;
  bar_time: number;
  side: SignalSide;
  price: number;
  stop_loss: number | null;
  take_profit: number | null;
  note: string;
  created_at: number;
}

export interface RunPlot {
  name: string;
  pane: 'price' | 'new';
  color: string;
  points: [number, number | null][];
}

export interface RunHline {
  name: string;
  value: number;
  pane: 'price' | 'new';
  color: string;
}

export interface RunResult {
  bars: number;
  duration_ms: number;
  logs: string[];
  signals: {
    bar_time: number;
    side: SignalSide;
    price: number;
    stop_loss: number | null;
    take_profit: number | null;
    note: string;
  }[];
  plots: RunPlot[];
  hlines: RunHline[];
  stats?: {
    trades: number;
    win_rate: number | null;
    net_return_pct: number;
    max_drawdown_pct: number;
  };
  error?: { message: string; line: number | null };
}

/** One row of `GET /subscriptions/feed`. API.md leaves `tier`'s shape open: object or name. */
export interface FeedItem {
  listing: ListingCard;
  kind: 'strategy' | 'indicator';
  tier: Tier | string | null;
  status: string;
  symbols: string[];
  timeframe: string;
}

/** A script on its way to the Marketplace. */
export interface DraftInput {
  kind: 'indicator' | 'strategy';
  title: string;
  files: Record<string, string>;
  params: { name: string; type: string; def: number | boolean | string }[];
}
