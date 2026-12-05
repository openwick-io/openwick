/**
 * Studio backtester. Pure TypeScript: takes the bars and the signals an engine run produced and simulates a
 * portfolio with fees, slippage, position sizing, optional stops/targets and optional shorting. The engine's own
 * `stats` is a deliberately simple long/flat model; this one is configurable and also yields the trade list and
 * the equity curve the Studio shows. No I/O, deterministic.
 */

export interface BtBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type SignalSide = 'buy' | 'sell' | 'close';

export interface BtSignal {
  /** Bar index the signal was emitted on. */
  index: number;
  side: SignalSide;
  stop?: number | null;
  target?: number | null;
  note?: string;
}

export type SizeMode = 'percent' | 'cash' | 'units';
export type FillMode = 'close' | 'nextOpen';

export interface BtOptions {
  initialCapital: number;
  /** Percent of notional charged on every fill. */
  feePct: number;
  /** Adverse slippage in percent on every fill. */
  slippagePct: number;
  sizeMode: SizeMode;
  /** percent of equity (0-100], cash amount, or units, depending on `sizeMode`. */
  sizeValue: number;
  /** `close`: fill at the signal bar's close (the engine's model). `nextOpen`: fill at the next bar's open. */
  fill: FillMode;
  /** Honour `stop=` / `target=` of the entry signal using bar highs and lows. */
  useStops: boolean;
  /** `sell` opens a short when flat (otherwise sell only exits longs). */
  allowShort: boolean;
  /** Ignore everything before this bar (the script still saw it for warm-up). */
  startIndex: number;
  /** Bars per year, for the Sharpe/Sortino annualisation. */
  barsPerYear: number;
}

export const DEFAULT_BT: BtOptions = {
  initialCapital: 10_000,
  feePct: 0.05,
  slippagePct: 0.02,
  sizeMode: 'percent',
  sizeValue: 100,
  fill: 'nextOpen',
  useStops: true,
  allowShort: false,
  startIndex: 0,
  barsPerYear: 365.25 * 24,
};

export type ExitReason = 'signal' | 'stop' | 'target' | 'open';

export interface Trade {
  n: number;
  dir: 'long' | 'short';
  entryIndex: number;
  entryTime: number;
  entryPrice: number;
  exitIndex: number;
  exitTime: number;
  exitPrice: number;
  qty: number;
  /** Net of fees. */
  pnl: number;
  /** Net PnL as percent of the entry notional. */
  pnlPct: number;
  fees: number;
  bars: number;
  reason: ExitReason;
  note: string;
}

export interface BtStats {
  initialCapital: number;
  finalEquity: number;
  netProfit: number;
  netReturnPct: number;
  cagrPct: number | null;
  buyHoldPct: number;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  /** `Infinity` when there are wins but no losses. */
  profitFactor: number | null;
  avgTrade: number | null;
  avgTradePct: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  largestWin: number | null;
  largestLoss: number | null;
  avgBars: number | null;
  maxDrawdownPct: number;
  maxDrawdownAbs: number;
  exposurePct: number;
  sharpe: number | null;
  sortino: number | null;
  totalFees: number;
}

export interface BtResult {
  trades: Trade[];
  /** The position still open on the last bar (marked at the last close), if any. */
  openTrade: Trade | null;
  /** Bar times and curves, from `startIndex` on. */
  times: number[];
  equity: number[];
  /** Buy-and-hold equity with the same starting capital. */
  bench: number[];
  /** Drawdown from the running peak, in percent (0 or negative). */
  drawdown: number[];
  stats: BtStats;
}

interface Pos {
  dir: 1 | -1;
  qty: number;
  px: number;
  idx: number;
  entryFee: number;
  stop: number | null;
  target: number | null;
  note: string;
}

const pos = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;

/** Map engine signals (which carry the bar time) to bar indices. Unknown times are dropped. */
export function indexSignals(
  signals: readonly {
    bar_time: number;
    side: SignalSide;
    stop_loss: number | null;
    take_profit: number | null;
    note: string;
  }[],
  bars: readonly BtBar[],
): BtSignal[] {
  const at = new Map<number, number>();
  bars.forEach((b, i) => at.set(b.time, i));
  const out: BtSignal[] = [];
  for (const s of signals) {
    const index = at.get(s.bar_time);
    if (index === undefined) continue;
    out.push({ index, side: s.side, stop: s.stop_loss, target: s.take_profit, note: s.note });
  }
  return out;
}

export function backtest(
  bars: readonly BtBar[],
  signals: readonly BtSignal[],
  opts: Partial<BtOptions> = {},
): BtResult {
  const o: BtOptions = { ...DEFAULT_BT, ...opts };
  const n = bars.length;
  const start = Math.min(Math.max(0, Math.floor(o.startIndex)), Math.max(0, n - 1));
  const slip = o.slippagePct / 100;
  const fee = o.feePct / 100;
  const sorted = signals
    .filter((s) => s.index >= start && s.index < n)
    .map((s, k) => ({ s, k }))
    .sort((a, b) => a.s.index - b.s.index || a.k - b.k)
    .map((x) => x.s);

  let cash = o.initialCapital;
  let cur: Pos | null = null;
  const trades: Trade[] = [];
  let totalFees = 0;
  let sigPtr = 0;
  const queue: BtSignal[] = []; // nextOpen: signals waiting for the next bar
  const times: number[] = [];
  const equity: number[] = [];
  let inMarketBars = 0;

  const bar = (i: number) => bars[i] as BtBar;

  const closePos = (i: number, rawPx: number, reason: ExitReason) => {
    if (!cur) return;
    const p = cur;
    const px = rawPx * (1 - slip * p.dir);
    const notional = p.qty * px;
    const exitFee = notional * fee;
    if (p.dir === 1) cash += notional - exitFee;
    else cash -= notional + exitFee;
    totalFees += exitFee;
    const gross = p.dir * p.qty * (px - p.px);
    const fees = p.entryFee + exitFee;
    const pnl = gross - fees;
    trades.push({
      n: trades.length + 1,
      dir: p.dir === 1 ? 'long' : 'short',
      entryIndex: p.idx,
      entryTime: bar(p.idx).time,
      entryPrice: p.px,
      exitIndex: i,
      exitTime: bar(i).time,
      exitPrice: px,
      qty: p.qty,
      pnl,
      pnlPct: (pnl / (p.qty * p.px)) * 100,
      fees,
      bars: i - p.idx,
      reason,
      note: p.note,
    });
    cur = null;
  };

  const openPos = (i: number, dir: 1 | -1, rawPx: number, sig: BtSignal) => {
    if (cur || !(rawPx > 0)) return;
    const px = rawPx * (1 + slip * dir);
    const eq = cash;
    if (!(eq > 0)) return;
    let notional: number;
    if (o.sizeMode === 'percent') notional = (eq * Math.min(Math.max(o.sizeValue, 0), 100)) / 100;
    else if (o.sizeMode === 'cash') notional = Math.min(o.sizeValue, eq);
    else notional = o.sizeValue * px;
    // keep notional + fee inside the cash available (no leverage)
    notional = Math.min(notional, eq / (1 + fee));
    if (!(notional > 0)) return;
    const qty = notional / px;
    const entryFee = notional * fee;
    if (dir === 1) cash -= notional + entryFee;
    else cash += notional - entryFee;
    totalFees += entryFee;
    cur = {
      dir,
      qty,
      px,
      idx: i,
      entryFee,
      stop: o.useStops ? pos(sig.stop) : null,
      target: o.useStops ? pos(sig.target) : null,
      note: sig.note ?? '',
    };
  };

  const exec = (i: number, sig: BtSignal, px: number) => {
    if (sig.side === 'buy') {
      if (cur && (cur as Pos).dir === -1) closePos(i, px, 'signal');
      if (!cur) openPos(i, 1, px, sig);
    } else if (sig.side === 'sell') {
      if (cur && (cur as Pos).dir === 1) closePos(i, px, 'signal');
      if (!cur && o.allowShort) openPos(i, -1, px, sig);
    } else if (cur) closePos(i, px, 'signal');
  };

  for (let i = start; i < n; i++) {
    const b = bar(i);
    if (o.fill === 'nextOpen') {
      for (const s of queue.splice(0)) exec(i, s, b.open);
    }
    // stops / targets (the entry bar of a close-filled trade has already finished)
    const live = cur as Pos | null;
    if (live && (o.fill === 'nextOpen' ? i >= live.idx : i > live.idx)) {
      const stopHit =
        live.stop !== null && (live.dir === 1 ? b.low <= live.stop : b.high >= live.stop);
      const tgtHit =
        live.target !== null && (live.dir === 1 ? b.high >= live.target : b.low <= live.target);
      if (stopHit) {
        const s = live.stop as number;
        const gap = live.dir === 1 ? b.open <= s : b.open >= s;
        closePos(i, gap ? b.open : s, 'stop');
      } else if (tgtHit) {
        const t = live.target as number;
        const gap = live.dir === 1 ? b.open >= t : b.open <= t;
        closePos(i, gap ? b.open : t, 'target');
      }
    }
    while (sigPtr < sorted.length && (sorted[sigPtr] as BtSignal).index === i) {
      const s = sorted[sigPtr++] as BtSignal;
      if (o.fill === 'close') exec(i, s, b.close);
      else queue.push(s);
    }
    const open = cur as Pos | null;
    if (open) inMarketBars++;
    times.push(b.time);
    equity.push(open ? cash + open.dir * open.qty * b.close : cash);
  }

  let openTrade: Trade | null = null;
  const last = cur as Pos | null;
  if (last && n > 0) {
    const i = n - 1;
    const px = bar(i).close;
    const gross = last.dir * last.qty * (px - last.px);
    const pnl = gross - last.entryFee;
    openTrade = {
      n: trades.length + 1,
      dir: last.dir === 1 ? 'long' : 'short',
      entryIndex: last.idx,
      entryTime: bar(last.idx).time,
      entryPrice: last.px,
      exitIndex: i,
      exitTime: bar(i).time,
      exitPrice: px,
      qty: last.qty,
      pnl,
      pnlPct: (pnl / (last.qty * last.px)) * 100,
      fees: last.entryFee,
      bars: i - last.idx,
      reason: 'open',
      note: last.note,
    };
  }

  const first = n > 0 ? bar(start).close : 1;
  const bench = times.map((_, k) => (o.initialCapital * bar(start + k).close) / first);
  const drawdown: number[] = [];
  let peak = -Infinity;
  for (const e of equity) {
    peak = Math.max(peak, e);
    drawdown.push(peak > 0 ? ((e - peak) / peak) * 100 : 0);
  }
  const stats = computeStats({ trades, equity, times, bench, o, totalFees, inMarketBars });
  return { trades, openTrade, times, equity, bench, drawdown, stats };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Statistics from a finished simulation. Exported for tests. */
export function computeStats(a: {
  trades: readonly Trade[];
  equity: readonly number[];
  times: readonly number[];
  bench: readonly number[];
  o: Pick<BtOptions, 'initialCapital' | 'barsPerYear'>;
  totalFees: number;
  inMarketBars: number;
}): BtStats {
  const { trades, equity, o } = a;
  const init = o.initialCapital;
  const finalEquity = equity.length ? (equity[equity.length - 1] as number) : init;
  const netProfit = finalEquity - init;
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl < 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = -losses.reduce((s, t) => s + t.pnl, 0);
  const c = trades.length;

  let peak = -Infinity;
  let maxDdPct = 0;
  let maxDdAbs = 0;
  for (const e of equity) {
    peak = Math.max(peak, e);
    if (peak > 0) maxDdPct = Math.max(maxDdPct, ((peak - e) / peak) * 100);
    maxDdAbs = Math.max(maxDdAbs, peak - e);
  }

  const rets: number[] = [];
  for (let i = 1; i < equity.length; i++) {
    const p = equity[i - 1] as number;
    if (p > 0) rets.push((equity[i] as number) / p - 1);
  }
  let sharpe: number | null = null;
  let sortino: number | null = null;
  if (rets.length >= 3) {
    const m = mean(rets);
    const sd = Math.sqrt(rets.reduce((s, r) => s + (r - m) ** 2, 0) / (rets.length - 1));
    const ann = Math.sqrt(o.barsPerYear);
    if (sd > 1e-12) sharpe = (m / sd) * ann;
    const dd = Math.sqrt(mean(rets.map((r) => Math.min(r, 0) ** 2)));
    if (dd > 1e-12) sortino = (m / dd) * ann;
  }

  let cagr: number | null = null;
  const span =
    a.times.length > 1 ? (a.times[a.times.length - 1] as number) - (a.times[0] as number) : 0;
  const years = span / (365.25 * 86_400_000);
  if (years >= 30 / 365.25 && finalEquity > 0 && init > 0)
    cagr = ((finalEquity / init) ** (1 / years) - 1) * 100;

  const b0 = a.bench[0];
  const b1 = a.bench[a.bench.length - 1];
  return {
    initialCapital: init,
    finalEquity,
    netProfit,
    netReturnPct: init > 0 ? (netProfit / init) * 100 : 0,
    cagrPct: cagr,
    buyHoldPct: b0 && b1 ? (b1 / b0 - 1) * 100 : 0,
    trades: c,
    wins: wins.length,
    losses: losses.length,
    winRatePct: c ? (wins.length / c) * 100 : null,
    profitFactor:
      c === 0 ? null : grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : null,
    avgTrade: c ? mean(trades.map((t) => t.pnl)) : null,
    avgTradePct: c ? mean(trades.map((t) => t.pnlPct)) : null,
    avgWin: wins.length ? grossWin / wins.length : null,
    avgLoss: losses.length ? -grossLoss / losses.length : null,
    largestWin: wins.length ? Math.max(...wins.map((t) => t.pnl)) : null,
    largestLoss: losses.length ? Math.min(...losses.map((t) => t.pnl)) : null,
    avgBars: c ? mean(trades.map((t) => t.bars)) : null,
    maxDrawdownPct: maxDdPct,
    maxDrawdownAbs: maxDdAbs,
    exposurePct: equity.length ? (a.inMarketBars / equity.length) * 100 : 0,
    sharpe,
    sortino,
    totalFees: a.totalFees,
  };
}

// ------------------------------------------------------------------ export

const csvCell = (v: string | number): string => {
  const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : v;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const TRADE_CSV_HEADER = [
  'n',
  'direction',
  'entry_time',
  'entry_price',
  'exit_time',
  'exit_price',
  'qty',
  'pnl',
  'pnl_pct',
  'fees',
  'bars',
  'exit_reason',
  'note',
];

/** CSV of the closed trades (and the open one, flagged `open`). Times are ISO-8601 UTC. */
export function tradesToCsv(r: Pick<BtResult, 'trades' | 'openTrade'>): string {
  const rows = [...r.trades, ...(r.openTrade ? [r.openTrade] : [])].map((t) =>
    [
      t.n,
      t.dir,
      new Date(t.entryTime).toISOString(),
      t.entryPrice,
      new Date(t.exitTime).toISOString(),
      t.exitPrice,
      t.qty,
      t.pnl,
      t.pnlPct,
      t.fees,
      t.bars,
      t.reason,
      t.note,
    ]
      .map(csvCell)
      .join(','),
  );
  return [TRADE_CSV_HEADER.join(','), ...rows].join('\n') + '\n';
}

/** JSON of a whole result: settings, params, stats, trades and the equity curve. */
export function resultToJson(a: {
  symbol: string;
  interval: string;
  params: Record<string, unknown>;
  options: BtOptions;
  result: BtResult;
}): string {
  const { result: r } = a;
  const safe = (k: string, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? null : v);
  return JSON.stringify(
    {
      symbol: a.symbol,
      interval: a.interval,
      params: a.params,
      options: a.options,
      stats: r.stats,
      trades: r.trades,
      openTrade: r.openTrade,
      equity: r.times.map((t, i) => ({ time: t, equity: r.equity[i], drawdownPct: r.drawdown[i] })),
    },
    safe,
    2,
  );
}
