import type { Candle } from '@openwick/chart';
import type { Params } from '@openwick/indicators';

/** Up to here indicators are calculated in place: faster than asking another thread. */
export const IN_PLACE_BARS = 5000;

export interface CalcJob {
  id: string;
  type: string;
  params: Params;
}
type Columns = [
  time: Float64Array,
  open: Float64Array,
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  volume: Float64Array,
];
export interface CalcRequest {
  chart: number;
  seq: number;
  /** The worker keeps its first `from` bars and puts `bars` behind them. */
  from: number;
  bars: Columns;
  jobs: CalcJob[];
}
export interface CalcReply {
  chart: number;
  seq: number;
  values: Record<string, Record<string, Float64Array>>;
}

function columns(list: readonly Candle[], from: number): Columns {
  const n = list.length - from;
  const out = Array.from({ length: 6 }, () => new Float64Array(n)) as Columns;
  for (let i = 0; i < n; i++) {
    const c = list[from + i] as Candle;
    out[0][i] = c.time;
    out[1][i] = c.open;
    out[2][i] = c.high;
    out[3][i] = c.low;
    out[4][i] = c.close;
    out[5][i] = c.volume;
  }
  return out;
}

type Port = Pick<Worker, 'postMessage' | 'terminate'>;
type Values = CalcReply['values'];

let failed = false;
/** False when this browser cannot run it; everything is calculated in place then. */
export const calcAvailable = (): boolean => !failed && typeof Worker !== 'undefined';

/** A few threads for all charts: several charts are calculated at the same time. */
const threads: (Port | undefined)[] = [];
const calcs = new Map<number, IndicatorCalc>();
function thread(chart: number): Port {
  const count = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
  const i = chart % count;
  const known = threads[i];
  if (known) return known;
  const w = new Worker(new URL('./calc.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<CalcReply>) => calcs.get(e.data.chart)?.reply(e.data);
  w.onerror = () => {
    failed = true;
    threads.forEach((t) => t?.terminate());
    threads.length = 0;
    calcs.forEach((c) => c.fail());
  };
  threads[i] = w;
  return w;
}

interface Wanted {
  /** Changes whenever bars that were sent before are different now, except for the newest. */
  base: object;
  candles: readonly Candle[];
  jobs: CalcJob[];
  done(values: Values): void;
}

/** The indicators of one chart. Only what is new is sent, and only the latest request waits while one is running. */
export class IndicatorCalc {
  private seq = 0;
  private sent: { base: object; count: number } | null = null;
  private running: Wanted | null = null;
  private next: Wanted | null = null;

  constructor(
    private readonly chart: number,
    /** The worker does not work here: calculate in place. */
    private readonly onFail: () => void,
    private readonly port: (chart: number) => Port = thread,
  ) {
    calcs.set(chart, this);
  }

  request(w: Wanted): void {
    if (this.running) {
      this.next = w;
      return;
    }
    this.running = w;
    // The newest bar may have changed since it was sent.
    const from =
      this.sent?.base === w.base ? Math.max(0, Math.min(this.sent.count, w.candles.length) - 1) : 0;
    this.sent = { base: w.base, count: w.candles.length };
    const bars = columns(w.candles, from);
    const msg: CalcRequest = { chart: this.chart, seq: ++this.seq, from, bars, jobs: w.jobs };
    try {
      this.port(this.chart).postMessage(
        msg,
        bars.map((b) => b.buffer as ArrayBuffer),
      );
    } catch {
      failed = true;
      this.fail();
    }
  }

  reply(r: CalcReply): void {
    if (r.seq !== this.seq || !this.running) return;
    const { done } = this.running;
    this.running = null;
    const next = this.next;
    this.next = null;
    done(r.values);
    if (next) this.request(next);
  }

  fail(): void {
    this.running = this.next = this.sent = null;
    this.onFail();
  }

  /** The chart shows something else: an answer on its way is of no use. */
  forget(): void {
    this.running = this.next = this.sent = null;
    this.seq++;
  }
}
