import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Chart, TradeHandlers, TradeLine } from '@openwick/chart';
import { createStreamingProvider, displaySymbol, sourceOf } from '../data';
import type { Cell } from '../state/useCell';
import type { CellConfig } from '../state/workspace';
import type { useToasts } from '../components/Toasts';
import { decimal, onTick, paperInstrument } from './instrument';
import { amount, orderLine, priceText, protectLine, tradeLines, type LineColors } from './lines';
import { PaperStore } from './paper';
import type { Grid, Instrument, Intent, Margin, Order } from './types';

const stores = {
  live: new PaperStore('openwick.paper'),
  // Invented prices never touch the account that follows real ones.
  demo: new PaperStore('openwick.paper.demo'),
};

/** An order that is being written, as lines on the chart that can be dragged. */
export interface Draft {
  market: string;
  lines: TradeLine[];
  move(id: string, price: number): TradeLine | null;
  drop(id: string, price: number): void;
}

export interface Trading {
  demo: boolean;
  store: PaperStore;
  state: ReturnType<PaperStore['get']>;
  /** The market of the focused chart; null when it cannot be traded. */
  instrument: Instrument | null;
  /** Newest price per market. */
  prices: Readonly<Record<string, number>>;
  /** Why nothing can be sent now. */
  blocked: string | null;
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
  cancelGrid(id: number): void;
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
  const store = o.demo ? stores.demo : stores.live;
  const state = useSyncExternalStore(store.subscribe, store.get);
  const [prices, setPrices] = useState<Record<string, number>>({});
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
      ...(account?.open.map((x) => x.instrument.id) ?? []),
      ...Object.keys(account?.holdings ?? {}),
      ...Object.keys(account?.positions ?? {}),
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a chart gets its data
  }, [first, onPrice]);

  const price = prices[o.symbol] ?? 0;
  const instrument = useMemo(
    () => paperInstrument(o.symbol, price, account),
    // The step may not change with every tick, only with the size of the price.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [o.symbol, account, price > 0 && Math.ceil(Math.log10(price))],
  );

  const replaying = o.cells.some((c) => c.chart && (c.replay.active || c.replay.picking));
  const blocked = replaying
    ? 'Replay is on.'
    : sourceOf(o.symbol) === 'csv'
      ? 'Imported data cannot be traded.'
      : null;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  const attempt = async (fn: () => Promise<unknown>): Promise<boolean> => {
    try {
      if (replaying) throw new Error('Leave replay to trade.');
      await fn();
      return true;
    } catch (e) {
      toast.current({ tone: 'error', title: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };
  const now = (market: string) => decimal(latest.current[market] ?? 0);
  const quote = instrument?.quote ?? 'USDT';

  const protect = (market: string, tp: string | null, sl: string | null) =>
    attempt(() => store.protect(market, tp, sl, now(market)));
  const amend = (x: Order, to: string, qty?: string) =>
    attempt(() => store.amend(x.id, to, now(x.instrument.id), qty));
  const cancel = (x: Order) => void attempt(() => store.cancel(x.id));
  const close = (market: string, percent = 100) =>
    void attempt(() => {
      const p = account?.positions[market];
      const h = p ?? account?.holdings[market];
      if (!h) throw new Error('This position is already closed.');
      return store.place(
        {
          instrument: h.instrument,
          side: p?.side === 'sell' ? 'buy' : 'sell',
          size: { unit: 'percent', value: String(percent) },
          kind: { type: 'market' },
          close: true,
          reduce_only: p !== undefined,
        },
        now(market),
      );
    });

  // ---------------------------------------------------------------- lines on the charts
  const lines = useMemo(
    () => (account ? tradeLines(account, prices, o.colors) : {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the colours, not the object
    [account, prices, o.colors.up, o.colors.down],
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
          const x = account?.open.find((v) => v.instrument.id === key && v.role === role);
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
    store,
    state,
    instrument,
    prices,
    blocked,
    start: () => void attempt(() => store.start(quote)),
    place: (intent) =>
      attempt(async () => {
        if (blockedRef.current) throw new Error(blockedRef.current);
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
    cancelAll: () => void attempt(() => store.cancelAll()),
    close,
    reverse: (market) =>
      void attempt(() => {
        const p = account?.positions[market];
        if (!p) throw new Error('This position is already closed.');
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
      attempt(async () => {
        if (blockedRef.current) throw new Error(blockedRef.current);
        const { changed } = await store.placeGrid(g, now(g.instrument.id));
        const open = changed.filter((x) => x.state === 'open').length;
        if (open)
          toast.current({
            title: `${open} orders placed · ${displaySymbol(g.instrument.id)}`,
            body: 'Paper',
          });
      }),
    cancelGrid: (id) => void attempt(() => store.cancelGrid(id)),
    setMargin: (market, m) => attempt(() => store.setMargin(market, m)),
    protect,
    setDraft,
    colors: o.colors,
    reset: () => void attempt(() => store.reset(quote)),
    chartTick: onPrice,
  };
}

const splitId = (id: string): [string, string] => {
  const i = id.indexOf(':');
  return [id.slice(0, i), id.slice(i + 1)];
};
