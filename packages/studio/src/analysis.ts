import type { Bar, RunResult, Signal, Stats } from './engine-types';

export type ParamDef = {
  name: string;
  type: 'int' | 'float' | 'bool' | 'str';
  def: number | boolean | string;
  files: string[];
};

/** `param("name", default)` calls across all project files (the first default for a name wins). */
export function scanParams(files: Record<string, string>): ParamDef[] {
  const out = new Map<string, ParamDef>();
  const re = /\bparam\(\s*(["'])([\w .-]+)\1\s*,\s*([^)]*?)\s*\)/g;
  for (const [path, src] of Object.entries(files)) {
    // strip comments so commented-out calls don't count
    const clean = src.replace(/^\s*#.*$/gm, '');
    let m: RegExpExecArray | null;
    while ((m = re.exec(clean))) {
      const raw = m[3]!;
      let d: Omit<ParamDef, 'name' | 'files'> | null = null;
      if (/^-?\d+$/.test(raw)) d = { type: 'int', def: Number(raw) };
      else if (/^-?\d*\.\d+$|^-?\d+\.\d*$/.test(raw)) d = { type: 'float', def: Number(raw) };
      else if (raw === 'True' || raw === 'False') d = { type: 'bool', def: raw === 'True' };
      else if (/^(["']).*\1$/.test(raw)) d = { type: 'str', def: raw.slice(1, -1) };
      if (!d) continue;
      const cur = out.get(m[2]!);
      if (cur) {
        if (!cur.files.includes(path)) cur.files.push(path);
      } else out.set(m[2]!, { name: m[2]!, ...d, files: [path] });
    }
  }
  return [...out.values()];
}

export type Trade = {
  n: number;
  entryT: number;
  exitT: number | null;
  entry: number;
  exit: number | null;
  retPct: number | null;
  bars: number | null;
  open: boolean;
  /** What ended the trade: a sell or close signal, its stop or its target. Null while it is open. */
  by: 'signal' | 'stop' | 'target' | null;
};

export type Backtest = { stats: Stats; trades: Trade[] };

const level = (v: number | null | undefined) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * The simple test behind the Strategy tab and the Studio: long/flat, full position, filled at the signal price, no costs,
 * with stops and targets (the engine's own `stats` ignore those). The levels follow the engine's event simulator: they
 * work from the bar after the entry, a gap through a level fills at the open, and when one bar touches both the stop
 * counts first. openwick.io uses the same rules for the results on the Marketplace.
 */
export function backtest(signals: Signal[], bars: Bar[]): Backtest {
  const at = new Map<number, Signal[]>();
  for (const s of signals) {
    const list = at.get(s.bar_time);
    if (list) list.push(s);
    else at.set(s.bar_time, [s]);
  }
  const trades: Trade[] = [];
  let pos: { i: number; entry: number; stop: number | null; target: number | null } | null = null;
  let equity = 1;
  let mark = 1;
  let peak = 1;
  let drop = 0;
  const add = (exit: number, i: number | null, by: Trade['by']) => {
    const p = pos!;
    trades.push({
      n: trades.length + 1,
      entryT: bars[p.i]!.t,
      exitT: i === null ? null : bars[i]!.t,
      entry: p.entry,
      exit,
      retPct: (exit / p.entry - 1) * 100,
      bars: i === null ? null : i - p.i,
      open: i === null,
      by,
    });
    if (i !== null) {
      equity *= exit / p.entry;
      pos = null;
    }
  };
  bars.forEach((b, i) => {
    if (pos) {
      const { stop, target } = pos;
      if (stop !== null && b.o <= stop) add(b.o, i, 'stop');
      else if (target !== null && b.o >= target) add(b.o, i, 'target');
      else if (stop !== null && b.l <= stop) add(stop, i, 'stop');
      else if (target !== null && b.h >= target) add(target, i, 'target');
    }
    for (const s of at.get(b.t) ?? []) {
      if (!(Number.isFinite(s.price) && s.price > 0)) continue;
      if (s.side === 'buy')
        pos ??= { i, entry: s.price, stop: level(s.stop_loss), target: level(s.take_profit) };
      else if (pos) add(s.price, i, 'signal');
    }
    mark = pos ? (equity * b.c) / pos.entry : equity;
    peak = Math.max(peak, mark);
    drop = Math.max(drop, (peak - mark) / peak);
  });
  const wins = trades.filter((t) => (t.retPct ?? 0) > 0).length;
  const closed = trades.length;
  if (pos) add(bars[bars.length - 1]!.c, null, null);
  return {
    stats: {
      trades: closed,
      win_rate: closed ? round2((wins / closed) * 100) : null,
      net_return_pct: round2((mark - 1) * 100),
      max_drawdown_pct: round2(drop * 100),
    },
    trades,
  };
}

/** Equity curve (compounded closed trades), normalised 0..1 for the Sparkline. */
export function equityPoints(trades: Trade[]): number[] {
  const pts = [1];
  for (const t of trades)
    if (!t.open && t.retPct !== null) pts.push(pts[pts.length - 1]! * (1 + t.retPct / 100));
  if (pts.length < 2) return [];
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  return pts.map((p) => (hi === lo ? 0.5 : (p - lo) / (hi - lo)));
}

/** Removes `#` comments, leaving `#` inside string literals alone (e.g. colours like "#4f8cff"). */
export function stripComments(src: string): string {
  let out = '';
  let q: string | null = null;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (q) {
      out += ch;
      if (ch === '\\') out += src[++i] ?? '';
      else if (ch === q || ch === '\n') q = null;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      out += ch;
    } else if (ch === '#') {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else out += ch;
  }
  return out;
}

export const kindOf = (files: Record<string, string>): 'strategy' | 'indicator' =>
  Object.values(files).some((s) => /(^|[^\w.])signal\s*\(/m.test(stripComments(s)))
    ? 'strategy'
    : 'indicator';

export type RunOut = RunResult & {
  error?: { message: string; line: number | null; file?: string | null };
};
