import type { TradeChip, TradeLine } from '@openwick/chart';
import { onTick } from './instrument';
import { orderPrice, type Account, type Instrument, type Order } from './types';

export interface LineColors {
  up: string;
  down: string;
}

/** Shorten for people: `0.0100` to `0.01`, thousands separated. */
export const amount = (v: string | number, digits = 8): string =>
  Number(v).toLocaleString('en-US', { maximumFractionDigits: digits });

/** A price with as many digits as the market has. */
export const priceText = (v: string | number, ins: Instrument): string => {
  const digits = (ins.tick.split('.')[1] ?? '').length;
  return Number(v).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
};
export const signed = (v: number, digits = 2): string => {
  const t = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${t}`;
};

const KIND = {
  market: 'Market',
  limit: 'Limit',
  stop: 'Stop',
  stop_limit: 'Stop limit',
  trail: 'Trailing stop',
} as const;
export const orderName = (o: Order): string =>
  o.take_profit && o.stop_loss && o.role === 'stoploss'
    ? 'TP / SL'
    : o.role === 'takeprofit'
      ? 'TP'
      : o.role === 'stoploss'
        ? 'SL'
        : o.role === 'liquidation'
          ? 'Liquidation'
          : o.kind.type === 'trail'
            ? `Trailing ${amount(o.kind.by)}%`
            : KIND[o.kind.type];

/** Spot holdings and futures positions, seen the same way. */
export interface Held {
  /** The market. */
  id: string;
  /** The position: the market too, except for a second one in the same market. */
  key: string;
  instrument: Instrument;
  side: 'buy' | 'sell';
  qty: number;
  cost: number;
  entry: number;
  /** Null for spot. */
  margin: number | null;
  /** Result at a price, before the fee for closing. */
  profit(price: number): number;
}
export function held(a: Account): Held[] {
  const spot = Object.entries(a.holdings).map(([id, h]) => ({
    id,
    h,
    side: 'buy' as const,
    m: null,
  }));
  const perps = Object.entries(a.positions).map(([id, p]) => ({
    id,
    h: p,
    side: p.side,
    m: Number(p.margin),
  }));
  return [...perps, ...spot].map(({ id, h, side, m }) => {
    const qty = Number(h.qty);
    const cost = Number(h.cost);
    return {
      id: h.instrument.id,
      key: id,
      instrument: h.instrument,
      side,
      qty,
      cost,
      entry: cost / qty,
      margin: m,
      profit: (price) => (side === 'buy' ? price * qty - cost : cost - price * qty),
    };
  });
}

const CROSS: TradeChip = { text: '×' };
const result = (v: number, quote: string, c: LineColors): TradeChip => ({
  text: `${signed(v)} ${quote}`,
  color: v >= 0 ? c.up : c.down,
});

/** The share of a result that belongs to `qty` of a position. */
const share = (h: Held, price: number, qty: number) => (h.profit(price) * qty) / h.qty;

export function orderLine(o: Order, a: Account, c: LineColors, at?: string): TradeLine {
  const price = Number(at ?? orderPrice(o.kind) ?? 0);
  const buy = o.side === 'buy';
  const color = buy ? c.up : c.down;
  const line = { id: `order:${o.id}`, price, draggable: !o.fixed };
  const cancel = { ...CROSS, action: 'cancel' };
  const protects = o.role === 'takeprofit' || o.role === 'stoploss';
  // What closes a position shows what it would bring.
  const h = held(a).find((x) => x.id === o.instrument.id && x.side !== o.side);
  if (h && (protects || o.reduce_only)) {
    const v = share(h, price, Math.min(Number(o.qty), h.qty));
    const tone = o.role === 'takeprofit' ? c.up : o.role === 'stoploss' ? c.down : color;
    return {
      ...line,
      color: tone,
      quiet: o.grid != null,
      chips: [
        { text: `${orderName(o)} ${amount(o.qty)}`, fill: tone },
        result(v, o.instrument.quote, c),
        cancel,
      ],
    };
  }
  return {
    ...line,
    color,
    quiet: o.grid != null,
    chips: [
      { text: `${buy ? 'Buy' : 'Sell'} ${amount(o.qty)}`, fill: color },
      ...(o.grid == null ? [{ text: orderName(o), wide: true }] : []),
      cancel,
    ],
  };
}

/** A take profit or stop loss that is pulled out of a position. */
export function protectLine(
  kind: 'tp' | 'sl',
  key: string,
  price: number,
  a: Account,
  c: LineColors,
): TradeLine | null {
  const h = held(a).find((x) => x.key === key);
  if (!h) return null;
  const at = Number(onTick(price, h.instrument));
  const color = kind === 'tp' ? c.up : c.down;
  return {
    id: `${kind}:${key}`,
    price: at,
    color,
    chips: [
      { text: `${kind.toUpperCase()} ${amount(h.qty)}`, fill: color },
      result(h.profit(at), h.instrument.quote, c),
    ],
  };
}

/** For an account that may only be looked at: nothing to pull or press. */
export const lookOnly = (all: Record<string, TradeLine[]>): Record<string, TradeLine[]> =>
  Object.fromEntries(
    Object.entries(all).map(([id, lines]) => [
      id,
      lines.map((l) => ({
        ...l,
        draggable: false,
        chips: l.chips.filter((x) => !x.action && !x.drag),
      })),
    ]),
  );

/** Everything that is open, by market. */
export function tradeLines(
  a: Account,
  prices: Readonly<Record<string, number>>,
  c: LineColors,
  /** `Paper`, or the name of the exchange account. */
  name = 'Paper',
  /** The exchange lets a position have a take profit and stop loss. */
  canProtect = true,
): Record<string, TradeLine[]> {
  const out = Object.create(null) as Record<string, TradeLine[]>;
  for (const h of held(a)) {
    const color = h.side === 'buy' ? c.up : c.down;
    const price = prices[h.id];
    const has = (role: Order['role']) =>
      !canProtect ||
      a.open.some(
        (o) => o.instrument.id === h.id && o.side !== h.side && o.role === role && !o.fixed,
      );
    const word = h.margin === null ? '' : h.side === 'buy' ? 'Long ' : 'Short ';
    (out[h.id] ??= []).push({
      id: `position:${h.key}`,
      price: h.entry,
      color,
      solid: true,
      chips: [
        { text: `${word}${amount(h.qty)}`, fill: color },
        ...(price === undefined ? [] : [result(h.profit(price), h.instrument.quote, c)]),
        { text: name, wide: true },
        ...(has('takeprofit') ? [] : [{ text: 'TP', color: c.up, drag: `tp:${h.key}` }]),
        ...(has('stoploss') ? [] : [{ text: 'SL', color: c.down, drag: `sl:${h.key}` }]),
        { ...CROSS, action: 'close' },
      ],
    });
  }
  // An order whose price is not known has no place on the chart.
  for (const o of a.open)
    if (Number(orderPrice(o.kind)) > 0) (out[o.instrument.id] ??= []).push(orderLine(o, a, c));
  return out;
}
