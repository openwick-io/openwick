import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Chart, TradeHandlers, TradeLine } from '@openwick/chart';
import { createStreamingProvider, displaySymbol, priceStep, sourceOf } from '../data';
import { symbolParts, isPerp, parseSymbolId } from '../data';
import type { Cell } from '../state/useCell';
import type { CellConfig } from '../state/workspace';
import type { useToasts } from '../components/Toasts';
import { decimal, onTick, paperInstrument } from './instrument';
import {
  amount,
  orderLine,
  priceText,
  protectLine,
  lookOnly,
  tradeLines,
  type LineColors,
} from './lines';
import { accountWord, toMarket } from './exchange';
import { paperStores, type PaperState } from './paper';
import type { Grid, GridQuote, Instrument, Intent, Margin, Order, Quote } from './types';
import { useExchange, type Exchange } from './useExchange';

/** An order that is being written, as lines on the chart that can be dragged. */
export interface Draft {
  market: string;
  lines: TradeLine[];
  move(id: string, price: number): TradeLine | null;
  drop(id: string, price: number): void;
}

/** What the chosen account can do. The ticket hides the rest. */
export interface Can {
  stops: boolean;
  /** Take profit and stop loss with a new order. */
  protect: boolean;
  /** The same on a position that is open. */
  guard: boolean;
  leverage: boolean;
  marginMode: boolean;
  /** Fee and liquidation price are only known for the paper account. */
  estimates: boolean;
}
const PAPER: Can = {
  stops: true,
  protect: true,
  guard: true,
  leverage: true,
  marginMode: true,
  estimates: true,
};

export interface Trading {
  demo: boolean;
  /** `account` is null in it for paper trading. */
  exchange: Exchange;
  can: Can;
  /** The account may only be looked at. */
  locked: boolean;
  /** Where an order goes: `Paper`, `Exchange demo` or `Real money`. */
  word: string;
  /** The same market at the chosen exchange, when the chart shows another exchange. */
  elsewhere: string | null;
  preview(intent: Intent): { quote?: Quote; error?: string };
  previewGrid(grid: Grid): { quote?: GridQuote; error?: string };
  state: Omit<PaperState, 'away'>;
  /** The market of the focused chart; null when it cannot be traded. */
  instrument: Instrument | null;
  /** Newest price per market. */
  prices: Readonly<Record<string, number>>;
  /** Why nothing can be sent now. */
  blocked: string | null;
  /** The device that runs the paper account, if it is another one. */
  away: string | null;
  /** This device runs it from now on. */
  takeOver(): void;
  start(): void;
  /** Resolves to true when the order was accepted. */
  place(intent: Intent): Promise<boolean>;
  amend(o: Order, price: string, qty?: string): Promise<boolean>;
  cancel(o: Order): void;
  cancelAll(): void;
  /** `percent` of what is held. */
  close(market: string, percent?: number): void;
  /** From long to short or back, same size. */
  reverse(market: string): void;
  placeGrid(g: Grid): Promise<boolean>;
  cancelGrid(id: number | string): void;
  setMargin(market: string, m: Margin): Promise<boolean>;
  protect(market: string, tp: string | null, sl: string | null): Promise<boolean>;
  setDraft(d: Draft | null): void;
  colors: LineColors;
  reset(): void;
}

/** Paper trading for the app: prices for every market in use, messages for fills, lines on the charts. */
export function useTrading(o: {
  demo: boolean;
  symbol: string;
  cells: Cell[];
  configs: CellConfig[];
  colors: LineColors;
  /** The user looks at the ticket or the panel, or has an account. */
  active: boolean;
  toast: ReturnType<typeof useToasts>['push'];
}): Trading & { chartTick(symbol: string, price: number): void } {
  const store = o.demo ? paperStores.demo : paperStores.live;
  const paper = useSyncExternalStore(store.subscribe, store.get);
  const exchange = useExchange({ active: o.active && !o.demo, symbol: o.symbol, toast: o.toast });
  /** The chosen exchange account, or null: paper trading. */
  const live = o.demo ? null : exchange.account;
  const state = live ? exchange.state : paper;
  const locked = !!live && !live.trading;
  const [seen, setPrices] = useState<Record<string, number>>({});
  const latest = useRef<Record<string, number>>({});
  const toast = useRef(o.toast);
  toast.current = o.toast;

  const wanted = o.active || window.localStorage.getItem(store.key) !== null;
  useEffect(() => {
    latest.current = {};
    setPrices({});
    if (!wanted) return;
    void store.init();
    const onStorage = (e: StorageEvent) => store.onStorage(e.key);
    window.addEventListener('storage', onStorage);
    store.onChanged = (orders) => {
      // A whole grid can fill in one go: one message for it.
      const fills = orders.filter((x) => x.state === 'filled' && x.role !== 'liquidation');
      const many = fills.length > 3;
      if (many)
        toast.current({
          title: `${fills.length} orders filled · ${displaySymbol(fills[0]!.instrument.id)}`,
          body: 'Paper',
          testId: 'toast-fill',
        });
      for (const x of orders) {
        if (x.state !== 'filled' && x.state !== 'rejected') continue;
        if (many && fills.includes(x)) continue;
        const what = `${amount(x.qty)} ${x.instrument.base}`;
        if (x.role === 'liquidation') {
          toast.current({
            tone: 'error',
            title: `Position liquidated · ${displaySymbol(x.instrument.id)}`,
            body: 'Paper',
          });
          continue;
        }
        toast.current(
          x.state === 'filled'
            ? {
                tone: x.side === 'buy' ? 'up' : 'down',
                title: `${x.side === 'buy' ? 'Bought' : 'Sold'} ${what} at ${priceText(x.price ?? 0, x.instrument)}`,
                body: 'Paper',
                testId: 'toast-fill',
              }
            : { tone: 'error', title: `Order for ${what} failed`, body: x.reason },
        );
      }
    };
    return () => {
      window.removeEventListener('storage', onStorage);
      store.onChanged = () => undefined;
    };
  }, [store, wanted]);

  /** Screens follow a few times a second; orders see every price. */
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onPrice = useCallback(
    (symbol: string, price: number, traded = true) => {
      if (!(price > 0)) return;
      latest.current[symbol] = price;
      store.mark(symbol, decimal(price));
      timer.current ??= setTimeout(() => {
        timer.current = null;
        setPrices({ ...latest.current });
        store.refresh();
      }, 250);
      if (traded)
        void store
          .price(symbol, decimal(price))
          .catch((e: Error) => toast.current({ tone: 'error', title: e.message }));
    },
    [store],
  );
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );

  // Live charts bring their own prices; every other market with an order or a holding needs a ticker.
  const shown = o.cells.flatMap((c, i) =>
    c.chart && c.ready && !c.replay.active ? [(o.configs[i] as CellConfig).symbol] : [],
  );
  const account = state.account;
  const watch = [
    ...new Set([
      ...(o.active ? [o.symbol] : []),
      // The paper account goes on while an exchange is chosen.
      ...[account, paper.account].flatMap((a) => [
        ...(a?.open.map((x) => x.instrument.id) ?? []),
        ...Object.keys(a?.holdings ?? {}),
        ...Object.values(a?.positions ?? {}).map((p) => p.instrument.id),
      ]),
    ]),
  ]
    .filter((s) => !shown.includes(s) && sourceOf(s) !== 'csv')
    .sort()
    .join(',');
  useEffect(() => {
    if (!watch) return;
    return createStreamingProvider(o.demo).subscribeTickers(watch.split(','), (t) =>
      onPrice(t.symbol, t.last),
    );
  }, [watch, o.demo, onPrice]);

  // Until the first trade: the last bar. It is a price to look at, not one that fills waiting orders.
  const first = o.cells.map((c) => (c.ready && !c.replay.active ? c.barCount : 0)).join();
  const { cells, configs } = o;
  useEffect(() => {
    cells.forEach((c, i) => {
      const symbol = (configs[i] as CellConfig).symbol;
      const last = c.candlesRef.current.at(-1);
      if (c.ready && !c.replay.active && last && !latest.current[symbol])
        onPrice(symbol, last.close, false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a chart gets its data, and when trading starts after that
  }, [first, onPrice, wanted]);

  const marks = live && 'marks' in exchange.state ? exchange.state.marks : null;
  /** A demo market has prices of its own, which are not those on the chart. */
  const own = live?.env === 'demo';
  const prices = useMemo(
    () => (!marks ? seen : own ? { ...seen, ...marks } : { ...marks, ...seen }),
    [marks, seen, own],
  );
  const price = prices[o.symbol] ?? 0;
  /** Price steps of the exchanges. Demo data has no exchange to ask. */
  const [steps, setSteps] = useState<Record<string, string>>({});
  const ask = wanted && !live && !o.demo;
  useEffect(() => {
    if (!ask) return;
    void priceStep(o.symbol).then(
      (tick) => tick && setSteps((s) => (s[o.symbol] ? s : { ...s, [o.symbol]: tick })),
      () => undefined, // the step that fits the price will do
    );
  }, [ask, o.symbol]);
  const paperMarket = useMemo(
    () => paperInstrument(o.symbol, price, paper.account, steps[o.symbol]),
    // The step may not change with every tick, only with the size of the price.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [o.symbol, paper.account, steps[o.symbol], price > 0 && Math.ceil(Math.log10(price))],
  );
  const instrument = live ? (price > 0 ? exchange.instrument(o.symbol) : null) : paperMarket;
  const parts = symbolParts(o.symbol);
  const perp = isPerp(parseSymbolId(o.symbol).symbol);
  const elsewhere = live ? exchange.elsewhere(o.symbol, parts.base, parts.quote, perp) : null;

  const replaying = o.cells.some((c) => c.chart && (c.replay.active || c.replay.picking));
  const blocked = replaying
    ? 'Replay is on.'
    : sourceOf(o.symbol) === 'csv'
      ? 'Imported data cannot be traded.'
      : !o.demo && exchange.waiting
        ? 'Loading…'
        : live && exchange.info && !toMarket(exchange.info, o.symbol)
          ? `This account trades at ${exchange.info.name}.`
          : live && !live.trading
            ? 'This account is view only.'
            : live && exchange.state.status !== 'ready'
              ? (exchange.problem ?? 'Loading…')
              : null;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  const attempt = async (fn: () => Promise<unknown>): Promise<boolean> => {
    try {
      if (replaying) throw new Error('Leave replay to trade.');
      await fn();
      return true;
    } catch (e) {
      if (!(e instanceof Shown))
        toast.current({ tone: 'error', title: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };
  /** With the paper account. The prices are read after it is certain that this device runs it. */
  const onPaper = (fn: () => Promise<unknown>) =>
    attempt(async () => {
      await store.link.turn();
      return fn();
    });
  const now = (market: string) =>
    decimal((own && marks?.[market]) || latest.current[market] || marks?.[market] || 0);
  const quote = instrument?.quote ?? 'USDT';

  const protect = (market: string, tp: string | null, sl: string | null) =>
    live
      ? (() => {
          const p = account?.positions[market];
          const m = p && exchange.info && toMarket(exchange.info, p.instrument.id);
          if (!m) return Promise.resolve(false);
          return exchange.run(
            {
              do: 'protect',
              symbol: m.symbol,
              dir: p.side === 'buy' ? 'long' : 'short',
              take_profit: tp,
              stop_loss: sl,
            },
            'Changed',
          );
        })()
      : onPaper(() => store.protect(market, tp, sl, now(market)));
  const amend = (x: Order, to: string, qty?: string) =>
    live
      ? exchange.amend(x, to, qty)
      : onPaper(() => store.amend(Number(x.id), to, now(x.instrument.id), qty));
  const cancel = (x: Order) =>
    live ? exchange.cancel(x) : void onPaper(() => store.cancel(Number(x.id)));
  const close = (market: string, percent = 100) =>
    void (live ? attempt : onPaper)(() => {
      const p = account?.positions[market];
      const h = p ?? account?.holdings[market];
      if (!h) throw new Error('This position is already closed.');
      const order: Intent = {
        instrument: h.instrument,
        side: p?.side === 'sell' ? 'buy' : 'sell',
        size: { unit: 'percent', value: String(percent) },
        kind: { type: 'market' },
        close: true,
        reduce_only: p !== undefined,
      };
      return live ? exchange.place(order) : store.place(order, now(market));
    });

  // ---------------------------------------------------------------- lines on the charts
  const lines = useMemo(
    () =>
      account
        ? (locked ? lookOnly : same)(
            tradeLines(
              account,
              prices,
              o.colors,
              live?.name,
              !live || exchange.info?.guard !== 'none',
            ),
          )
        : {},
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the colours, not the object
    [account, prices, o.colors.up, o.colors.down, live?.name, exchange.info, locked],
  );
  const charts: (Chart | null)[] = o.cells.map((c) => (c.replay.active ? null : c.chart));
  const symbols = o.configs.map((c) => c.symbol).join();
  const draft = useRef<Draft | null>(null);
  const push = () =>
    cells.forEach((c, i) => {
      const symbol = (configs[i] as CellConfig).symbol;
      const own = draft.current?.market === symbol ? draft.current.lines : [];
      c.chart?.setTradeLines(charts[i] ? [...(lines[symbol] ?? []), ...own] : []);
    });
  const pushRef = useRef(push);
  pushRef.current = push;
  useEffect(() => {
    pushRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a fixed number of slots
  }, [lines, symbols, ...charts]);
  const setDraft = useCallback((d: Draft | null) => {
    draft.current = d;
    pushRef.current();
  }, []);

  // `order:7`, `position:<market>`, and `tp:<market>` / `sl:<market>` while they are pulled out of a position.
  const colors = o.colors;
  const handlers: TradeHandlers = {
    move: (id, price) => {
      const [kind, key] = splitId(id);
      if (kind === 'draft') return draft.current?.move(id, price) ?? null;
      if (!account) return null;
      if (kind === 'order') {
        const x = account.open.find((v) => String(v.id) === key);
        return x ? orderLine(x, account, colors, onTick(price, x.instrument)) : null;
      }
      return kind === 'tp' || kind === 'sl' ? protectLine(kind, key, price, account, colors) : null;
    },
    drop: (id, price) => {
      const [kind, key] = splitId(id);
      if (kind === 'draft') return void draft.current?.drop(id, price);
      const done = (() => {
        if (kind === 'order') {
          const x = account?.open.find((v) => String(v.id) === key);
          return x ? amend(x, onTick(price, x.instrument)) : Promise.resolve(false);
        }
        const h = account?.positions[key] ?? account?.holdings[key];
        if (!h) return Promise.resolve(false);
        const other = (role: Order['role']) => {
          const h = account?.positions[key] ?? account?.holdings[key];
          const side = account?.positions[key]?.side ?? 'buy';
          const x = account?.open.find(
            (v) =>
              v.instrument.id === h?.instrument.id &&
              v.role === role &&
              v.side !== side &&
              !v.fixed,
          );
          return x && x.kind.type === 'limit'
            ? x.kind.price
            : x?.kind.type === 'stop'
              ? x.kind.trigger
              : null;
        };
        const to = onTick(price, h.instrument);
        return kind === 'tp'
          ? protect(key, to, other('stoploss'))
          : protect(key, other('takeprofit'), to);
      })();
      // Also when it was refused: the line goes back to where it was.
      void done.then(() => pushRef.current());
    },
    action: (id, action) => {
      const [kind, key] = splitId(id);
      if (kind === 'position' && action === 'close') close(key);
      const x = kind === 'order' && account?.open.find((v) => String(v.id) === key);
      if (x && action === 'cancel') cancel(x);
    },
  };
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  useEffect(() => {
    const stable: TradeHandlers = {
      move: (id, price) => handlersRef.current.move(id, price),
      drop: (id, price) => handlersRef.current.drop(id, price),
      action: (id, a) => handlersRef.current.action(id, a),
    };
    charts.forEach((c) => c?.setTradeHandlers(stable));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a fixed number of slots
  }, [...charts]);

  return {
    demo: o.demo,
    exchange,
    locked,
    can:
      live && exchange.info
        ? {
            stops: false,
            protect: exchange.info.protect && perp,
            guard: exchange.info.guard !== 'none',
            leverage: exchange.info.leverage && !locked,
            marginMode: exchange.info.margin_mode,
            estimates: false,
          }
        : PAPER,
    word: live ? accountWord(live) : 'Paper',
    elsewhere,
    preview: (intent) =>
      live
        ? answer(
            exchange.engine(
              { do: 'preview', intent, price: now(intent.instrument.id) },
              intent.instrument,
            ),
            'quote',
          )
        : store.preview(intent, now(intent.instrument.id)),
    previewGrid: (grid) =>
      live
        ? answer(
            exchange.engine(
              { do: 'preview_grid', grid, price: now(grid.instrument.id) },
              grid.instrument,
            ),
            'grid',
          )
        : store.previewGrid(grid, now(grid.instrument.id)),
    state,
    instrument,
    prices,
    blocked,
    away: live ? null : (paper.away ?? null),
    takeOver: () => void attempt(() => store.link.turn(true)),
    start: () => void onPaper(() => store.start(quote)),
    place: (intent) =>
      (live ? attempt : onPaper)(async () => {
        if (blockedRef.current) throw new Error(blockedRef.current);
        if (live) return sent(await exchange.place(intent));
        const { changed } = await store.place(intent, now(intent.instrument.id));
        const first = changed[0];
        if (first?.state === 'open' || first?.state === 'cancelled')
          toast.current({
            title: `${first.state === 'open' ? 'Order placed' : 'Not filled, cancelled'} · ${displaySymbol(intent.instrument.id)}`,
            body: 'Paper',
          });
      }),
    amend,
    cancel,
    cancelAll: () =>
      void (live
        ? exchange.run({ do: 'cancel_all' }, 'Orders cancelled')
        : onPaper(() => store.cancelAll())),
    close,
    reverse: (market) =>
      void (live ? attempt : onPaper)(() => {
        const p = account?.positions[market];
        if (!p) throw new Error('This position is already closed.');
        const m = live && exchange.info && toMarket(exchange.info, p.instrument.id);
        if (m)
          return exchange.run(
            { do: 'reverse', symbol: m.symbol, dir: p.side === 'buy' ? 'long' : 'short' },
            'Position reversed',
          );
        return store.place(
          {
            instrument: p.instrument,
            side: p.side === 'sell' ? 'buy' : 'sell',
            size: { unit: 'base', value: decimal(Number((Number(p.qty) * 2).toPrecision(12))) },
            kind: { type: 'market' },
          },
          now(market),
        );
      }),
    placeGrid: (g) =>
      (live ? attempt : onPaper)(async () => {
        if (blockedRef.current) throw new Error(blockedRef.current);
        if (live) return sent(await exchange.placeGrid(g));
        const { changed } = await store.placeGrid(g, now(g.instrument.id));
        const open = changed.filter((x) => x.state === 'open').length;
        if (open)
          toast.current({
            title: `${open} orders placed · ${displaySymbol(g.instrument.id)}`,
            body: 'Paper',
          });
      }),
    cancelGrid: (id) =>
      void (live
        ? exchange.run({ do: 'cancel_grid', grid: String(id) }, 'Grid cancelled')
        : onPaper(() => store.cancelGrid(Number(id)))),
    setMargin: (market, m) => {
      const { leverage, cross } = m;
      if (leverage === null || cross === null) return Promise.resolve(false);
      const key = live && exchange.info && toMarket(exchange.info, market);
      return key
        ? exchange.run(
            {
              do: 'leverage',
              symbol: key.symbol,
              leverage,
              margin: cross ? 'cross' : 'isolated',
            },
            'Leverage changed',
          )
        : onPaper(() => store.setMargin(market, m));
    },
    protect,
    setDraft,
    colors: o.colors,
    reset: () => void onPaper(() => store.reset(quote)),
    chartTick: onPrice,
  };
}

const same = <T>(x: T): T => x;
/** The outcome was shown already. */
class Shown extends Error {}
const sent = (ok: boolean): void => {
  if (!ok) throw new Shown();
};
const answer = <K extends 'quote' | 'grid'>(
  r: { ok?: unknown; error?: string },
  key: K,
): { quote?: (K extends 'grid' ? GridQuote : Quote) | undefined; error?: string } =>
  r.ok
    ? { quote: (r.ok as Record<K, K extends 'grid' ? GridQuote : Quote>)[key] }
    : r.error
      ? { error: r.error }
      : {};

const splitId = (id: string): [string, string] => {
  const i = id.indexOf(':');
  return [id.slice(0, i), id.slice(i + 1)];
};
