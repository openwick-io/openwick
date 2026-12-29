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
}

const NONE = { account: null, reserved: {}, free: {}, liquidation: {} };

/** The paper account in this browser. The rules are in `crates/trade`; this loads, saves and shares it. */
export class PaperStore {
  private state: PaperState = { status: 'loading', ...NONE };
  /** The account without its history: enough to calculate with, and much shorter. */
  private lite = '';
  private quiet: Outcome['quiet'] = {};
  /** Newest price by market. */
  private readonly marks: Record<string, string> = {};
  private eng: Engine | null = null;
  private readonly listeners = new Set<() => void>();
  /** Orders that were filled, cancelled or rejected. */
  onChanged: (orders: Order[]) => void = () => undefined;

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

  private set(s: PaperState): void {
    this.state = s;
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
    await this.run({ do: 'price', market, price, now: this.now() });
  }
}
