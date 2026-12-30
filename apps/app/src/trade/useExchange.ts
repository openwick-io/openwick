import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isTauri } from '../data';
import type { useToasts } from '../components/Toasts';
import {
  accountWord,
  calculate,
  gridCommand,
  guardOf,
  placeCommand,
  toInstrument,
  toMarket,
  toState,
  toSymbol,
  type ExchangeView,
  type Question,
} from './exchange';
import type {
  Account,
  ExchangeInfo,
  ExchangeMarket,
  Command,
  Done,
  Entered,
  Entry,
  MarketKey,
  Overview,
  Rights,
  Snapshot,
} from './exchange-types';
import { loadEngine, type Engine, type PaperState } from './paper';
import type { Grid, Instrument, Intent, Order } from './types';

const RETRY_MS = 5_000;
const CHOSEN = 'openwick.exchange';
/** Kraken counts every look at the account, and allows about one in three seconds. */
const EVERY: Record<string, number> = { kraken: 10_000, 'kraken-futures': 8_000 };

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}
const text = (e: unknown) =>
  typeof e === 'string' ? e : e instanceof Error ? e.message : 'Failed';
const keyOf = (m: MarketKey) => `${m.product}:${m.symbol}`;
const LOADING: PaperState = {
  status: 'loading',
  account: null,
  reserved: {},
  free: {},
  liquidation: {},
};

export interface Exchange {
  overview: Overview | null;
  /** The chosen account, or null for paper trading. */
  account: Account | null;
  /** An account is chosen, but not known yet. Not the moment to trade with anything. */
  waiting: boolean;
  info: ExchangeInfo | null;
  choose(id: string | null): void;
  /** The open dialog: a new account, or the settings of one. */
  dialog: { account: string | null } | null;
  open(account?: string): void;
  closeDialog(): void;
  /** Saves the key, chooses the account and closes the dialog. False: the user said no. */
  connect(e: Entered): Promise<boolean>;
  save(a: Account): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  rights(id: string): Promise<Rights>;
  state: PaperState | ExchangeView;
  /** Why the numbers are old. */
  problem: string | null;
  /** Orders nobody knows the outcome of. */
  questions: Entry[];
  history: Entry[];
  loadHistory(): void;
  checkAgain(): void;
  dismiss(id: string): void;
  symbolOf(m: MarketKey): string;
  instrument(symbol: string): Instrument | null;
  /** The highest leverage of a market, or null when the exchange does not say. */
  maxLeverage(symbol: string): number | null;
  /** The futures or spot market of the same name at this exchange, when the chart shows another exchange. */
  elsewhere(symbol: string, base: string, quote: string, perp: boolean): string | null;
  engine(command: Question, ins: Instrument): { ok?: unknown; error?: string };
  run(c: Command, words?: string): Promise<boolean>;
  place(i: Intent): Promise<boolean>;
  placeGrid(g: Grid): Promise<boolean>;
  amend(o: Order, price: string, qty?: string): Promise<boolean>;
  cancel(o: Order): void;
}

/** The chosen exchange account. Reads it again and again while it is in use, and after every change. */
export function useExchange(o: {
  /** The user can see trading. */
  active: boolean;
  symbol: string;
  toast: ReturnType<typeof useToasts>['push'];
}): Exchange {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [chosen, setChosen] = useState(() => window.localStorage.getItem(CHOSEN));
  const [snap, setSnap] = useState<{ id: string; s: Snapshot } | null>(null);
  const [markets, setMarkets] = useState<{ id: string; all: ExchangeMarket[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [marketProblem, setMarketProblem] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Entry[]>([]);
  const [history, setHistory] = useState<Entry[]>([]);
  const [moving, setMoving] = useState<{ id: string; price: string } | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const toast = useRef(o.toast);
  toast.current = o.toast;

  const account = overview?.accounts.find((a) => a.id === chosen) ?? null;
  const info = overview?.exchanges.find((b) => b.id === account?.exchange) ?? null;
  const id = account?.id ?? null;
  const [none, setNone] = useState(false);
  const waiting = isTauri() && chosen !== null && !overview && !none;

  const choose = useCallback((next: string | null) => {
    if (next) window.localStorage.setItem(CHOSEN, next);
    else window.localStorage.removeItem(CHOSEN);
    setChosen(next);
  }, []);

  // ---------------------------------------------------------------- the accounts
  const wanted = isTauri() && (o.active || chosen !== null);
  useEffect(() => {
    if (!wanted) return;
    let off = false;
    call<Overview>('exchange_overview').then(
      (v) => !off && setOverview(v),
      // The phone app has no exchanges.
      () => !off && setNone(true),
    );
    return () => {
      off = true;
    };
  }, [wanted]);

  useEffect(() => {
    if (id && !engine) void loadEngine().then(setEngine, () => undefined);
  }, [id, engine]);

  const [dialog, setDialog] = useState<Exchange['dialog']>(null);
  const reload = async () => setOverview(await call<Overview>('exchange_overview'));
  const connect = async (entered: Entered) => {
    const a = await call<Account | null>('exchange_connect', { entered });
    if (!a) return false;
    await reload();
    choose(a.id);
    setDialog(null);
    toast.current({ title: `${a.name} connected`, body: accountWord(a), testId: 'toast-exchange' });
    return true;
  };
  const save = async (a: Account) => {
    const saved = await call<Account | null>('exchange_save', { account: a });
    if (saved) await reload();
    return saved !== null;
  };
  const remove = async (which: string) => {
    // `false`: there is an order nobody knows the outcome of, and the user wants to look first.
    if (!(await call<boolean>('exchange_remove', { account: which }))) return false;
    if (current.current === which) choose(null);
    await reload();
    return true;
  };

  // ---------------------------------------------------------------- what is in the account
  const focus = info && toMarket(info, o.symbol);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const current = useRef(id);
  current.current = id;
  const reading = useRef<Promise<void> | null>(null);
  const refresh = useCallback(async (): Promise<void> => {
    const of = current.current;
    if (!of) return;
    // Never two at a time. Who asks while one is running gets the next one.
    if (reading.current) await reading.current;
    if (reading.current) return reading.current;
    const run = (async () => {
      try {
        const r = await call<{ snapshot: Snapshot; questions: Entry[] | null }>(
          'exchange_snapshot',
          {
            account: of,
            focus: focusRef.current,
          },
        );
        if (current.current !== of) return;
        setSnap({ id: of, s: r.snapshot });
        if (r.questions) setQuestions(r.questions);
        setProblem(null);
      } catch (e) {
        if (current.current === of) setProblem(text(e));
      }
    })();
    reading.current = run;
    await run;
    reading.current = null;
  }, []);

  useEffect(() => {
    setSnap(null);
    setQuestions([]);
    setHistory([]);
    setProblem(null);
    setMarketProblem(null);
    if (!id) return;
    let off = false;
    // Without the markets nothing can be shown, so it goes on until they are there.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void call<ExchangeMarket[]>('exchange_markets', { account: id }).then(
        (all) => {
          if (off) return;
          setMarkets({ id, all });
          setMarketProblem(null);
        },
        (e: unknown) => {
          if (off) return;
          setMarketProblem(text(e));
          timer = setTimeout(load, RETRY_MS);
        },
      );
    load();
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, [id]);

  const place = focus && keyOf(focus);
  useEffect(() => {
    if (!id) return;
    void refresh();
    const every = EVERY[info?.id ?? ''] ?? 5_000;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, every);
    const back = () => !document.hidden && void refresh();
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [id, info?.id, place, refresh]);

  // Also the markets that are paused: a position in one of them has to be seen.
  const known = useMemo(() => {
    const out = new Map<string, Instrument>();
    if (info && markets && markets.id === id)
      for (const m of markets.all) out.set(keyOf(m), toInstrument(info.id, m));
    return out;
  }, [info, markets, id]);
  const paused = useMemo(
    () => new Set(markets?.all.filter((m) => !m.open).map((m) => keyOf(m))),
    [markets],
  );
  const state = useMemo(
    () =>
      info && snap?.id === id && known.size > 0
        ? toState(info, snap!.s, (m) => known.get(keyOf(m)) ?? null, moving)
        : LOADING,
    [info, snap, id, known, moving],
  );

  // ---------------------------------------------------------------- doing something
  const word = account ? `${account.name} · ${accountWord(account)}` : '';
  const run = async (command: Command, words = 'Done'): Promise<boolean> => {
    if (!id) return false;
    try {
      const r = await call<Done | null>('exchange_run', { account: id, command });
      // The user said no in the other window.
      if (!r) return false;
      if (r.result === 'accepted')
        toast.current({ title: r.note ?? words, body: word, testId: 'toast-exchange' });
      else
        toast.current({
          tone: 'error',
          title: r.result === 'rejected' ? r.reason : `Not confirmed. ${r.note}`,
          body: word,
          testId: 'toast-exchange',
        });
      return r.result === 'accepted';
    } catch (e) {
      toast.current({ tone: 'error', title: text(e), body: word, testId: 'toast-exchange' });
      return false;
    } finally {
      await refresh();
    }
  };
  const marketOf = (symbol: string) => {
    const m = info && toMarket(info, symbol);
    if (!m) throw new Error('This market is not at your exchange.');
    return m;
  };
  const amend = async (x: Order, price: string, qty?: string): Promise<boolean> => {
    const key = String(x.id);
    const guard = guardOf(key);
    if (x.fixed) {
      toast.current({ tone: 'error', title: 'This order can only be cancelled.' });
      return false;
    }
    setMoving({ id: key, price });
    const done = await (guard
      ? protectWith(x, guard.role, price)
      : run({ do: 'amend', id: key, price, qty: qty ?? null }, 'Order changed'));
    // Another line may be on its way by now.
    setMoving((m) => (m?.id === key && m.price === price ? null : m));
    return done;
  };
  /** Changes one of take profit and stop loss, and keeps the other. */
  const protectWith = (x: Order, role: 'tp' | 'sl', price: string | null) => {
    const dir = x.side === 'sell' ? 'long' : 'short';
    const symbol = marketOf(x.instrument.id).symbol;
    const p = snap?.s.positions.find((v) => v.symbol === symbol && v.dir === dir);
    // Without it nobody knows the other one, and sending nothing would remove it.
    if (!p) {
      toast.current({ tone: 'error', title: 'This position is already closed.' });
      return Promise.resolve(false);
    }
    return run(
      {
        do: 'protect',
        symbol,
        dir,
        take_profit: role === 'tp' ? price : p.take_profit,
        stop_loss: role === 'sl' ? price : p.stop_loss,
      },
      price ? 'Changed' : 'Removed',
    );
  };

  return {
    overview,
    account,
    waiting,
    info,
    choose,
    dialog,
    open: (which) => setDialog({ account: which ?? null }),
    closeDialog: () => setDialog(null),
    connect,
    save,
    remove,
    maxLeverage: (symbol) => {
      const key = info && toMarket(info, symbol);
      const m = key && markets?.id === id && markets.all.find((x) => keyOf(x) === keyOf(key));
      return m ? Number(m.max_leverage) || null : null;
    },
    rights: (which) => call<Rights>('exchange_rights', { account: which }),
    state,
    problem: marketProblem ?? problem,
    questions,
    history,
    loadHistory: () =>
      void (
        id &&
        call<Entry[]>('exchange_history', { account: id }).then(setHistory, (e: unknown) =>
          setProblem(text(e)),
        )
      ),
    checkAgain: () =>
      void (
        id &&
        call<Entry[]>('exchange_questions', { account: id })
          .then(setQuestions)
          .then(refresh)
          .catch((e: unknown) => setProblem(text(e)))
      ),
    dismiss: (which) =>
      void (
        id &&
        call('exchange_dismiss', { account: id, id: which })
          .then(refresh)
          .catch((e: unknown) => toast.current({ tone: 'error', title: text(e) }))
      ),
    symbolOf: (m) => toSymbol(info?.id ?? '', m),
    instrument: (symbol) => {
      const m = info && toMarket(info, symbol);
      return m && !paused.has(keyOf(m)) ? (known.get(keyOf(m)) ?? null) : null;
    },
    elsewhere: (symbol, base, quote, perp) => {
      if (!info || known.size === 0 || toMarket(info, symbol)) return null;
      const all = [...known.values()].filter((x) => x.base === base);
      const same = (x: Instrument) => (x.perp === perp ? 2 : 0) + (x.quote === quote ? 1 : 0);
      return all.sort((a, b) => same(b) - same(a))[0]?.id ?? null;
    },
    engine: (command, ins) => {
      if (!engine || state.status !== 'ready') return {};
      return calculate(engine, state as ExchangeView, command, ins);
    },
    run,
    place: (i) => run(placeCommand(marketOf(i.instrument.id), i), 'Order sent'),
    placeGrid: (g) => run(gridCommand(marketOf(g.instrument.id), g), `${g.count} orders placed`),
    amend,
    cancel: (x) => {
      const guard = guardOf(String(x.id));
      // A partial one is an order like any other.
      if (guard && !x.fixed) return void protectWith(x, guard.role, null);
      void run({ do: 'cancel', id: guard?.venue ?? String(x.id) }, 'Order cancelled');
    },
  };
}
