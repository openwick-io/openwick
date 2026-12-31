import { normalizeSymbolId } from '../data';
import type {
  Account,
  Command,
  Grid,
  GridQuote,
  Intent,
  Margin,
  Order,
  Outcome,
  Quote,
} from './types';

export interface Engine {
  apply(state: string, command: string): string;
}

/** The Rust core as WebAssembly, loaded when trading is first used. */
let engine: Promise<Engine> | null = null;
export function loadEngine(): Promise<Engine> {
  engine ??= Promise.all([
    import('./wasm/openwick_trade.js'),
    import('./wasm/openwick_trade_bg.wasm?url'),
  ]).then(
    async ([m, url]) => {
      await m.default({ module_or_path: url.default });
      return { apply: m.apply };
    },
    (e) => {
      engine = null;
      throw e;
    },
  );
  return engine;
}

/** One at a time, also across browser tabs: two of them must not fill the same order. */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(name: string, fn: () => T): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks)
    return navigator.locks.request(name, async () => fn()) as Promise<T>;
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

/** Account sync, if it is on: only one device runs the account and fills its orders. */
export interface PaperLink {
  /** The device that runs it, if it is another one. */
  away(): string | null;
  /** Prices fill nothing yet: another device may have taken over while this one was closed. */
  waiting(): boolean;
  /** Before the user does something: makes this device the one that runs it. Throws if that is not possible, or if the account
   *  is another one than on the screen now (not with `look`). */
  turn(look?: boolean): Promise<void>;
  changed(byUser: boolean): void;
}
const ALONE: PaperLink = {
  away: () => null,
  waiting: () => false,
  turn: () => Promise.resolve(),
  changed: () => undefined,
};
class Away extends Error {
  constructor() {
    super('Paper trading runs on another device.');
  }
}

export interface PaperState {
  /** `off`: never started. */
  status: 'loading' | 'off' | 'ready' | 'broken';
  account: Account | null;
  /** What open orders hold back, by currency (buys) and by market (sells). */
  reserved: Record<string, string>;
  /** Money that can be used, by currency. */
  free: Record<string, string>;
  /** Liquidation price by futures market. */
  liquidation: Record<string, string>;
  /** The device that runs the account, if it is another one. */
  away?: string | null;
}

const NONE = { account: null, reserved: {}, free: {}, liquidation: {} };

/** The paper account in this browser. The rules are in `crates/trade`; this loads, saves and shares it. */
export class PaperStore {
  private state: PaperState = { status: 'loading', ...NONE, away: null };
  /** The account without its history: enough to calculate with, and much shorter. */
  private lite = '';
  private quiet: Outcome['quiet'] = {};
  /** Newest price by market. */
  private readonly marks: Record<string, string> = {};
  private eng: Engine | null = null;
  private readonly listeners = new Set<() => void>();
  /** Orders that were filled, cancelled or rejected. */
  onChanged: (orders: Order[]) => void = () => undefined;

  link: PaperLink = ALONE;

  constructor(
    readonly key: string,
    private readonly load: () => Promise<Engine> = loadEngine,
    private readonly now: () => number = Date.now,
  ) {}

  get = (): PaperState => this.state;
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  };

  /** Read the saved account. Also called when another tab changed it. */
  async init(): Promise<void> {
    try {
      this.eng = await this.load();
    } catch {
      return this.set({ status: 'broken', ...NONE });
    }
    this.read();
  }

  private read(): void {
    const raw = window.localStorage.getItem(this.key);
    if (raw === null) return this.set({ status: 'off', ...NONE });
    try {
      // An empty price changes nothing: it only calculates what is reserved.
      const o = this.call(raw, { do: 'price', market: '', price: '0', now: 0 });
      this.accept(o);
    } catch {
      this.set({ status: 'broken', ...NONE });
    }
  }

  /** The `storage` event of the window: another tab wrote. */
  onStorage(key: string | null): void {
    if ((key === this.key || key === null) && this.eng) this.read();
  }

  /** Something else wrote: account sync, or which device runs it. */
  async reload(): Promise<void> {
    if (this.eng) this.read();
    else if (window.localStorage.getItem(this.key) !== null) await this.init();
  }
  /** For account sync. Nothing is filled in between, also not in another window. */
  swap(before: string | null, next: string | null): Promise<'done' | 'changed' | 'full'> {
    return exclusive(this.key, () => {
      if (window.localStorage.getItem(this.key) !== before) return 'changed';
      try {
        if (next === null) window.localStorage.removeItem(this.key);
        else window.localStorage.setItem(this.key, next);
      } catch {
        return 'full';
      }
      if (this.eng) this.read();
      else void this.reload();
      return 'done';
    });
  }
  /** Whether this app can go on with an account from another device without losing anything of it. */
  async check(account: object): Promise<boolean> {
    if (!wellFormed(account)) return false;
    const eng = await this.load();
    const r = JSON.parse(
      eng.apply(
        JSON.stringify(account),
        JSON.stringify({ do: 'price', market: '', price: '0', now: 0, marks: {} }),
      ),
    ) as { ok?: Outcome };
    return !!r.ok && within(account, r.ok.account);
  }

  private accept(o: Outcome): void {
    this.lite = JSON.stringify({ ...o.account, history: [] });
    this.quiet = o.quiet;
    const { account, reserved, free, liquidation } = o;
    this.set({ status: 'ready', account, reserved, free, liquidation });
  }

  /** In cross margin every price moves what is free and where the other positions end. */
  private cross(): boolean {
    const a = this.state.account;
    return !!a && Object.keys(a.positions).some((m) => a.margins[m]?.cross);
  }
  refresh(): void {
    if (!this.cross() || !this.state.account) return;
    const o = this.call(this.lite, { do: 'price', market: '', price: '0', now: 0 });
    this.quiet = o.quiet;
    this.set({ ...this.state, free: o.free, liquidation: o.liquidation });
  }

  private set(s: Omit<PaperState, 'away'>): void {
    this.state = { ...s, away: this.link.away() };
    this.listeners.forEach((l) => l());
  }

  private call(raw: string, command: Command): Outcome {
    if (!this.eng) throw new Error('Paper trading is still loading.');
    const r = JSON.parse(
      this.eng.apply(raw, JSON.stringify({ ...command, marks: this.marks })),
    ) as {
      ok?: Outcome;
      error?: string;
    };
    if (!r.ok) throw new Error(r.error ?? 'This did not work.');
    return r.ok;
  }

  private run(command: Command, fresh = false): Promise<Outcome> {
    return exclusive(this.key, () => {
      if (this.link.away() !== null) throw new Away();
      const raw = fresh ? '' : window.localStorage.getItem(this.key);
      if (raw === null) throw new Error('Start paper trading first.');
      const o = this.call(raw, command);
      const text = JSON.stringify(o.account);
      if (text !== raw) {
        // Not saved means not done.
        try {
          window.localStorage.setItem(this.key, text);
        } catch {
          throw new Error('The paper account could not be saved. Storage is full or blocked.');
        }
        this.accept(o);
        // A trailing stop that moved is not worth a round of its own.
        const byUser = command.do !== 'price';
        if (byUser || o.changed.length) this.link.changed(byUser);
      }
      if (o.changed.length) this.onChanged(o.changed);
      return o;
    });
  }

  start(quote: string): Promise<Outcome> {
    const fresh = this.state.status !== 'ready';
    return this.run({ do: 'open', quote }, fresh);
  }
  preview(intent: Intent, price: string): { quote?: Quote; error?: string } {
    try {
      return { quote: this.call(this.lite, { do: 'preview', intent, price }).quote };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }
  previewGrid(grid: Grid, price: string): { quote?: GridQuote; error?: string } {
    try {
      return { quote: this.call(this.lite, { do: 'preview_grid', grid, price }).grid };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }
  placeGrid(grid: Grid, price: string): Promise<Outcome> {
    return this.run({ do: 'place_grid', grid, price, now: this.now() });
  }
  cancelGrid(grid: number): Promise<Outcome> {
    return this.run({ do: 'cancel_grid', grid, now: this.now() });
  }
  setMargin(market: string, margin: Margin): Promise<Outcome> {
    return this.run({ do: 'set_margin', market, margin });
  }
  protect(
    market: string,
    take_profit: string | null,
    stop_loss: string | null,
    price: string,
  ): Promise<Outcome> {
    return this.run({ do: 'protect', market, take_profit, stop_loss, price, now: this.now() });
  }
  place(intent: Intent, price: string): Promise<Outcome> {
    return this.run({ do: 'place', intent, price, now: this.now() });
  }
  amend(id: number, price: string, marketPrice: string, qty?: string): Promise<Outcome> {
    return this.run({
      do: 'amend',
      id,
      price,
      market_price: marketPrice,
      ...(qty ? { qty } : {}),
      now: this.now(),
    });
  }
  cancel(id: number): Promise<Outcome> {
    return this.run({ do: 'cancel', id, now: this.now() });
  }
  cancelAll(): Promise<Outcome> {
    return this.run({ do: 'cancel_all', now: this.now() });
  }
  async reset(quote: string): Promise<void> {
    if (this.state.status === 'ready') await this.run({ do: 'reset' });
    await this.run({ do: 'open', quote }, this.state.status !== 'ready');
  }
  /** A price to look at: it fills nothing. */
  mark(market: string, price: string): void {
    this.marks[market] = price;
  }
  /** A trade happened in `market`. */
  async price(market: string, price: string): Promise<void> {
    this.mark(market, price);
    const a = this.state.account;
    if (!a || !(a.positions[market] || a.open.some((o) => o.instrument.id === market))) return;
    const [low, high] = this.quiet[market] ?? [null, null];
    const p = Number(price);
    if (!this.cross() && (low === null || p > Number(low)) && (high === null || p < Number(high)))
      return;
    if (this.link.waiting() || this.link.away() !== null) return;
    await this.run({ do: 'price', market, price, now: this.now() }).catch((e: unknown) => {
      if (!(e instanceof Away)) throw e;
    });
  }
}

const MAX_ORDERS = 500;
/** What the rules in `crates/trade` do not look at, but the app relies on: real markets, dates and a sensible size. */
export function wellFormed(account: object): boolean {
  const a = account as Partial<Record<keyof Account, unknown>>;
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const market = (v: unknown) => typeof v === 'string' && normalizeSymbolId(v) === v;
  const at = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 8.64e15;
  const known = (v: unknown) => isObj(v) && isObj(v.instrument) && market(v.instrument.id);
  const byMarket = (v: unknown, ok: (x: unknown) => boolean) =>
    v === undefined ||
    (isObj(v) &&
      Object.keys(v).length <= MAX_ORDERS &&
      Object.entries(v).every(([id, x]) => market(id) && ok(x)));
  const orders = (v: unknown) =>
    v === undefined ||
    (Array.isArray(v) &&
      v.length <= MAX_ORDERS &&
      v.every((o) => known(o) && at((o as Order).created_ms) && at((o as Order).updated_ms)));
  return (
    orders(a.open) &&
    orders(a.history) &&
    byMarket(a.holdings, known) &&
    byMarket(a.positions, known) &&
    byMarket(a.margins, isObj)
  );
}

/** Everything in `a` is also in `b`. */
function within(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || a === false) return true; // left out when it is written
  if (typeof a !== 'object') return a === b;
  if (typeof b !== 'object' || b === null) return false;
  return Object.entries(a).every(([k, v]) => within(v, (b as Record<string, unknown>)[k]));
}

export const paperStores = {
  live: new PaperStore('openwick.paper'),
  // Invented prices never touch the account that follows real ones. This one is never synced.
  demo: new PaperStore('openwick.paper.demo'),
};
