import type { Bar, RunResult, Signal } from './engine-types';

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
};

/** Long/flat trades from the engine's signals: `buy` opens when flat, `sell`/`close` closes. */
export function tradesFrom(signals: Signal[], bars: Bar[]): Trade[] {
  const idx = new Map(bars.map((b, i) => [b.t, i]));
  const out: Trade[] = [];
  let open: Signal | null = null;
  for (const s of signals) {
    if (s.side === 'buy' && !open) open = s;
    else if ((s.side === 'sell' || s.side === 'close') && open) {
      const a = idx.get(open.bar_time);
      const b = idx.get(s.bar_time);
      out.push({
        n: out.length + 1,
        entryT: open.bar_time,
        exitT: s.bar_time,
        entry: open.price,
        exit: s.price,
        retPct: (s.price / open.price - 1) * 100,
        bars: a !== undefined && b !== undefined ? b - a : null,
        open: false,
      });
      open = null;
    }
  }
  if (open) {
    const last = bars[bars.length - 1];
    out.push({
      n: out.length + 1,
      entryT: open.bar_time,
      exitT: null,
      entry: open.price,
      exit: last?.c ?? null,
      retPct: last ? (last.c / open.price - 1) * 100 : null,
      bars: null,
      open: true,
    });
  }
  return out;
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
