import { isPerp, makeSymbolId, parseSymbolId, PERP, withoutPerp, type SourceId } from '../data';
import type {
  Account as ExchangeAccount,
  ExchangeInfo,
  ExchangeMarket,
  ExchangeOrder,
  Command,
  Dir,
  MarketKey,
  Snapshot,
} from './exchange-types';
import { decimal } from './instrument';
import type { Engine, PaperState } from './paper';
import type { Account, Grid, Instrument, Intent, Order, Position } from './types';

/** Exchange (`crates/exchange`) to the exchange that the app shows charts of. */
const SOURCE: Record<string, SourceId> = {
  binance: 'binance',
  'binance-futures': 'binance',
  bitget: 'bitget',
  bitunix: 'bitunix',
  bybit: 'bybit',
  kraken: 'kraken',
  'kraken-futures': 'kraken',
};
const KRAKEN_PERP = 'PF_';

export const sourceOfExchange = (exchange: string): SourceId | undefined => SOURCE[exchange];

/** The exchange's name of the market on a chart, or null when the chart shows another exchange. */
export function toMarket(info: ExchangeInfo, id: string): MarketKey | null {
  const { source, symbol } = parseSymbolId(id);
  const perp = isPerp(symbol);
  if (SOURCE[info.id] !== source || !(perp ? info.futures : info.spot)) return null;
  if (!perp) return { symbol, product: 'spot' };
  const name = withoutPerp(symbol);
  return { symbol: source === 'kraken' ? KRAKEN_PERP + name : name, product: 'linear' };
}
export function toSymbol(exchange: string, m: MarketKey): string {
  const source = SOURCE[exchange] as SourceId;
  if (m.product === 'spot') return makeSymbolId(source, m.symbol);
  const name =
    source === 'kraken' && m.symbol.startsWith(KRAKEN_PERP)
      ? m.symbol.slice(KRAKEN_PERP.length)
      : m.symbol;
  return makeSymbolId(source, name + PERP);
}

const product = (a: string, b: string): string =>
  decimal(Number((Number(a) * Number(b)).toPrecision(12)));

export const toInstrument = (exchange: string, m: ExchangeMarket): Instrument => ({
  id: toSymbol(exchange, m),
  base: m.base,
  quote: m.quote,
  tick: m.tick,
  step: product(m.step, m.contract),
  min_notional: m.min_value,
  perp: m.product === 'linear',
});

/** Long and short in the same market are possible at some exchanges, so the short one has a name of its own. */
export const positionKey = (id: string, dir: Dir, hedge: boolean): string =>
  hedge && dir === 'short' ? `${id}#short` : id;

const crossOf = (m: 'cross' | 'isolated' | null): boolean | null => (m ? m === 'cross' : null);

const GUARD = /^(.*):(tp|sl)$/;
/** The two halves of the id of a take profit or stop loss. */
export const guardOf = (id: string): { venue: string; role: 'tp' | 'sl' } | null => {
  const m = GUARD.exec(id);
  return m ? { venue: m[1] as string, role: m[2] as 'tp' | 'sl' } : null;
};

function orders(o: ExchangeOrder, ins: Instrument): Order[] {
  const base = {
    instrument: ins,
    side: o.side,
    qty: o.qty,
    filled: o.filled,
    state: 'open' as const,
    created_ms: 0,
    updated_ms: 0,
    pnl: null,
    grid: o.grid,
    reduce_only: o.reduce,
    tif: o.post ? ('post' as const) : ('gtc' as const),
  };
  // Both in one, for a part of the position: it can only be cancelled as one, so it stays one.
  if (o.trigger && o.take_profit && o.stop_loss && !o.whole)
    return [
      {
        ...base,
        id: o.venue_id,
        role: 'stoploss',
        kind: { type: 'stop', trigger: o.stop_loss },
        take_profit: o.take_profit,
        stop_loss: o.stop_loss,
        fixed: true,
      },
    ];
  // For the whole position they are two lines, and each can be changed on its own.
  if (o.trigger && (o.take_profit || o.stop_loss)) {
    const one = (role: 'takeprofit' | 'stoploss', price: string | null, end: string): Order[] =>
      price
        ? [
            {
              ...base,
              id: `${o.venue_id}:${end}`,
              role,
              kind: { type: 'stop', trigger: price },
              fixed: !o.whole,
            },
          ]
        : [];
    return [...one('takeprofit', o.take_profit, 'tp'), ...one('stoploss', o.stop_loss, 'sl')];
  }
  return [
    {
      ...base,
      id: o.venue_id,
      role: 'entry',
      kind: o.price ? { type: 'limit', price: o.price } : { type: 'market' },
      take_profit: o.take_profit,
      stop_loss: o.stop_loss,
      fixed: !o.plain,
    },
  ];
}

export interface ExchangeView extends PaperState {
  /** Long and short in the same market are two positions. */
  hedge: boolean;
  /** The price of the exchange itself, for markets without a live one. */
  marks: Record<string, number>;
  /** Something was left out, or the exchange has more than was read. */
  partial: boolean;
}

/** What the exchange reported, in the shape of the paper account, so that everything on the screen works for both. */
export function toState(
  info: ExchangeInfo,
  s: Snapshot,
  instrument: (m: MarketKey) => Instrument | null,
  /** A line that was moved and is not confirmed yet stays where it is. */
  moving: { id: string; price: string } | null = null,
): ExchangeView {
  const account: Account = {
    cash: {},
    holdings: {},
    open: [],
    history: [],
    positions: {},
    margins: {},
  };
  const view: ExchangeView = {
    status: 'ready',
    account,
    reserved: {},
    free: {},
    liquidation: {},
    marks: {},
    hedge: s.hedge,
    partial: s.partial,
  };
  for (const b of s.balances) {
    account.cash[b.asset] = b.total;
    view.free[b.asset] = b.free;
    view.reserved[b.asset] = decimal(
      Math.max(0, Number((Number(b.total) - Number(b.free)).toPrecision(12))),
    );
  }
  for (const m of s.settings) {
    const id = toSymbol(info.id, { symbol: m.symbol, product: 'linear' });
    account.margins[id] = {
      leverage: m.leverage,
      cross: crossOf(m.margin),
    };
  }
  for (const p of s.positions) {
    const ins = instrument({ symbol: p.symbol, product: 'linear' });
    if (!ins) {
      view.partial = true;
      continue;
    }
    const cost = Number(p.qty) * Number(p.entry);
    const key = positionKey(ins.id, p.dir, s.hedge);
    const position: Position = {
      instrument: ins,
      side: p.dir === 'long' ? 'buy' : 'sell',
      qty: p.qty,
      cost: decimal(cost),
      margin: p.leverage ? decimal(cost / Number(p.leverage)) : '0',
      fees: '0',
    };
    account.positions[key] = position;
    const set = account.margins[ins.id];
    account.margins[ins.id] = {
      leverage: set?.leverage ?? p.leverage,
      cross: set?.cross ?? crossOf(p.margin),
    };
    if (Number(p.mark) > 0) view.marks[ins.id] = Number(p.mark);
    if (p.liquidation) view.liquidation[key] = p.liquidation;
  }
  for (const o of s.orders) {
    const ins = instrument(o.market);
    if (!ins) view.partial = true;
    else account.open.push(...orders(o, ins));
  }
  // Some exchanges leave the size out when it is the whole position.
  for (const x of account.open)
    if (x.role !== 'entry' && !Number(x.qty))
      x.qty =
        Object.values(account.positions).find(
          (p) => p.instrument.id === x.instrument.id && p.side !== x.side,
        )?.qty ?? x.qty;
  if (moving)
    account.open = account.open.map((o) =>
      o.id !== moving.id
        ? o
        : {
            ...o,
            kind:
              o.role === 'entry'
                ? { type: 'limit', price: moving.price }
                : { type: 'stop', trigger: moving.price },
          },
    );
  return view;
}

/** A small account for the calculator of the ticket: what is free, and what is held in this one market. */
/** `dir`: the position the order belongs to. The other one of a hedge has nothing to do with it. */
export function calcAccount(v: ExchangeView, ins: Instrument, dir: Dir, empty: Account): Account {
  const held = Object.entries(v.account?.positions ?? {}).filter(
    ([, p]) =>
      p.instrument.id === ins.id && (!v.hedge || p.side === (dir === 'long' ? 'buy' : 'sell')),
  );
  const position = held[0]?.[1];
  const free = Number(v.free[ins.quote] ?? 0) + Number(position?.margin ?? 0);
  const coins = v.free[ins.base];
  return {
    ...empty,
    cash: { [ins.quote]: decimal(Number(free.toPrecision(12))) },
    holdings:
      !ins.perp && Number(coins) > 0
        ? { [ins.id]: { instrument: ins, qty: coins as string, cost: '0' } }
        : {},
    positions: position ? { [ins.id]: position } : {},
    // Not known: the calculator must not refuse, the exchange decides.
    margins: {
      [ins.id]: { leverage: v.account?.margins[ins.id]?.leverage ?? '125', cross: false },
    },
  };
}

export type Question =
  | { do: 'preview'; intent: Intent; price: string }
  | { do: 'preview_grid'; grid: Grid; price: string };

/** Asks the calculator of the paper account about an order for an exchange. Nothing is kept. */
export function calculate(
  engine: Engine,
  v: ExchangeView,
  command: Question,
  ins: Instrument,
): { ok?: unknown; error?: string } {
  const start = JSON.parse(engine.apply('', JSON.stringify({ do: 'open', quote: ins.quote }))) as {
    ok: { account: Account };
  };
  const x = 'intent' in command ? command.intent : command.grid;
  const { dir } = meaning(x, !!ins.perp, !!x.reduce_only);
  const account = calcAccount(v, ins, dir, start.ok.account);
  return JSON.parse(engine.apply(JSON.stringify(account), JSON.stringify(command))) as object;
}

const meaning = (x: { side: 'buy' | 'sell' }, perp: boolean, closing: boolean) => {
  const buy = x.side === 'buy';
  if (!perp) return { dir: 'long', action: buy ? 'open' : 'reduce' } as const;
  const long = closing ? !buy : buy;
  return { dir: long ? 'long' : 'short', action: closing ? 'reduce' : 'open' } as const;
};

export const placeCommand = (market: MarketKey, i: Intent): Command => ({
  do: 'place',
  ask: {
    market,
    ...meaning(i, market.product === 'linear', !!(i.reduce_only || i.close)),
    size: i.size,
    kind: i.kind,
    tif: i.tif ?? 'gtc',
    take_profit: i.take_profit ?? null,
    stop_loss: i.stop_loss ?? null,
  },
});
export const gridCommand = (market: MarketKey, g: Grid): Command => ({
  do: 'grid',
  grid: {
    market,
    ...meaning(g, market.product === 'linear', !!g.reduce_only),
    from: g.from,
    to: g.to,
    count: g.count,
    total: g.total,
    skew: g.skew,
    tif: g.tif ?? 'gtc',
    take_profit: g.take_profit ?? null,
    stop_loss: g.stop_loss ?? null,
  },
});

export const accountWord = (a: ExchangeAccount): string =>
  a.env === 'live' ? 'Real money' : 'Exchange demo';
