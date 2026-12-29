import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Chart, OverlayLine } from '@openwick/chart';
import { createStreamingProvider, displaySymbol, sourceOf } from '../data';
import type { Cell } from '../state/useCell';
import type { CellConfig } from '../state/workspace';
import type { useToasts } from '../components/Toasts';
import { decimal, paperInstrument } from './instrument';
import { PaperStore } from './paper';
import { orderPrice, type Instrument, type Intent, type Order } from './types';

const stores = {
  live: new PaperStore('openwick.paper'),
  // Invented prices never touch the account that follows real ones.
  demo: new PaperStore('openwick.paper.demo'),
};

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

export const ROLE = { entry: '', takeprofit: 'TP', stoploss: 'SL' } as const;
export const orderName = (o: Order): string =>
  o.role !== 'entry'
    ? ROLE[o.role]
    : o.kind.type === 'market'
      ? 'Market'
      : o.kind.type === 'limit'
        ? 'Limit'
        : 'Stop';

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
  amend(o: Order, price: string): Promise<boolean>;
  cancel(o: Order): void;
  cancelAll(): void;
  close(market: string): void;
  reset(): void;
}

/** Paper trading for the app: prices for every market in use, messages for fills, lines on the charts. */
export function useTrading(o: {
  demo: boolean;
  symbol: string;
  cells: Cell[];
  configs: CellConfig[];
  colors: { up: string; down: string };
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
      for (const x of orders) {
        if (x.state !== 'filled' && x.state !== 'rejected') continue;
        const what = `${amount(x.qty)} ${x.instrument.base}`;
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
      timer.current ??= setTimeout(() => {
        timer.current = null;
        setPrices({ ...latest.current });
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

  // ---------------------------------------------------------------- lines on the charts
  const lines = useMemo(() => {
    const out: Record<string, OverlayLine[]> = {};
    for (const [id, h] of Object.entries(account?.holdings ?? {}))
      (out[id] ??= []).push({
        id: `paper:${id}`,
        price: Number(h.cost) / Number(h.qty),
        color: o.colors.up,
        label: `Paper · ${amount(h.qty)}`,
        solid: true,
      });
    for (const x of account?.open ?? [])
      (out[x.instrument.id] ??= []).push({
        id: `paper:${x.id}`,
        price: Number(orderPrice(x.kind)),
        color: x.side === 'buy' ? o.colors.up : o.colors.down,
        label: `Paper · ${x.side === 'buy' ? 'Buy' : 'Sell'} ${orderName(x)} ${amount(x.qty)}`,
      });
    return out;
  }, [account, o.colors.up, o.colors.down]);
  const charts: (Chart | null)[] = o.cells.map((c) => (c.replay.active ? null : c.chart));
  const symbols = o.configs.map((c) => c.symbol).join();
  useEffect(() => {
    cells.forEach((c, i) =>
      c.chart?.setTradeLines(charts[i] ? (lines[(configs[i] as CellConfig).symbol] ?? []) : []),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a fixed number of slots
  }, [lines, symbols, ...charts]);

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
        if (changed[0]?.state === 'open')
          toast.current({
            title: `Order placed · ${displaySymbol(intent.instrument.id)}`,
            body: 'Paper',
          });
      }),
    amend: (x, to) => attempt(() => store.amend(x.id, to, now(x.instrument.id))),
    cancel: (x) => void attempt(() => store.cancel(x.id)),
    cancelAll: () => void attempt(() => store.cancelAll()),
    close: (market) =>
      void attempt(() => {
        const h = account?.holdings[market];
        if (!h) throw new Error('This position is already closed.');
        return store.place(
          {
            instrument: h.instrument,
            side: 'sell',
            size: { unit: 'percent', value: '100' },
            kind: { type: 'market' },
            close: true,
          },
          now(market),
        );
      }),
    reset: () => void attempt(() => store.reset(quote)),
    chartTick: onPrice,
  };
}
