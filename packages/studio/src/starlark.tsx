import type { ReactNode } from 'react';
import type { Kind } from './engine-types';

/* ───────────── Starlark language data ───────────── */

const KEYWORDS = new Set(
  'and as assert break continue def elif else for if in lambda load not or pass return None True False'.split(
    ' ',
  ),
);
const INPUTS = new Set('open high low close volume time symbol interval'.split(' '));
const FUNCS = new Set(
  (
    'sma ema wma rma rsi stdev highest lowest change roc atr tr vwap obv macd bbands crossover crossunder add sub mul div ' +
    'nan is_nan nz sqrt floor ceil round pow log exp param plot hline signal print ' +
    'abs all any bool bytes chr dict dir enumerate fail float getattr hasattr hash int len list max min ord range repr reversed sorted str tuple type zip'
  ).split(' '),
);

type Seg = [cls: string, text: string];
type Mode = '' | '"""' | "'''";

const RE = new RegExp(
  [
    '(#.*)', // 1 comment
    '([rRbBfF]{0,2}(?:"""|\'\'\'))', // 2 triple-quote open
    '([rRbBfF]{0,2}"(?:[^"\\\\]|\\\\.)*(?:"|$))', // 3 "string"
    "([rRbBfF]{0,2}'(?:[^'\\\\]|\\\\.)*(?:'|$))", // 4 'string'
    '((?<![\\w.])(?:0[xX][\\da-fA-F]+|\\d+\\.?\\d*(?:[eE][+-]?\\d+)?|\\.\\d+(?:[eE][+-]?\\d+)?))', // 5 number
    '([A-Za-z_]\\w*)', // 6 identifier
  ].join('|'),
  'g',
);

const cache = new Map<string, { segs: Seg[]; next: Mode }>();

/** Tokenise one line given the string state carried over from the previous line (triple-quoted strings span lines). */
function tokenizeLine(line: string, mode: Mode): { segs: Seg[]; next: Mode } {
  const key = mode + '\u0000' + line;
  const hit = cache.get(key);
  if (hit) return hit;
  const segs: Seg[] = [];
  let pos = 0;
  let cur: Mode = mode;
  const plain = (to: number) => to > pos && segs.push(['', line.slice(pos, to)]);
  if (cur) {
    const end = line.indexOf(cur);
    if (end < 0) {
      const r = { segs: [['tk-s', line] as Seg], next: cur };
      remember(key, r);
      return r;
    }
    segs.push(['tk-s', line.slice(0, end + 3)]);
    pos = end + 3;
    cur = '';
  }
  RE.lastIndex = pos;
  let m: RegExpExecArray | null;
  while ((m = RE.exec(line))) {
    plain(m.index);
    const t = m[0];
    pos = RE.lastIndex;
    if (m[1]) segs.push(['tk-c', t]);
    else if (m[2]) {
      const q = t.slice(-3) as Mode;
      const end = line.indexOf(q, pos);
      if (end < 0) {
        segs.push(['tk-s', line.slice(m.index)]);
        pos = line.length;
        cur = q;
        break;
      }
      segs.push(['tk-s', line.slice(m.index, end + 3)]);
      pos = end + 3;
      RE.lastIndex = pos;
    } else if (m[3] || m[4]) segs.push(['tk-s', t]);
    else if (m[5]) segs.push(['tk-n', t]);
    else if (KEYWORDS.has(t)) segs.push(['tk-k', t]);
    else if (INPUTS.has(t)) segs.push(['tk-b', t]);
    else if (FUNCS.has(t) && line[pos] === '(') segs.push(['tk-f', t]);
    else if (/^def\s+$/.test(line.slice(0, m.index).trimStart())) segs.push(['tk-f', t]);
    else segs.push(['', t]);
  }
  plain(line.length);
  const r = { segs, next: cur };
  remember(key, r);
  return r;
}
function remember(key: string, v: { segs: Seg[]; next: Mode }) {
  if (cache.size > 4000) cache.clear();
  cache.set(key, v);
}

/** Per-line string state, so each line can be tokenised (and memoised) independently. */
export function lineModes(lines: string[]): Mode[] {
  const out: Mode[] = new Array(lines.length);
  let mode: Mode = '';
  for (let i = 0; i < lines.length; i++) {
    out[i] = mode;
    mode = tokenizeLine(lines[i]!, mode).next;
  }
  return out;
}

/** Highlighted line as React spans (plain text nodes only, never innerHTML). */
export function highlightLine(line: string, mode: Mode): ReactNode[] {
  return tokenizeLine(line, mode).segs.map(([cls, t], i) =>
    cls ? (
      <span key={i} className={cls}>
        {t}
      </span>
    ) : (
      t
    ),
  );
}

/* ───────────── Editing helpers (pure) ───────────── */

export const INDENT = '    ';
export type Edit = { from: number; to: number; text: string; selStart: number; selEnd: number };

const lineStart = (v: string, i: number) => v.lastIndexOf('\n', i - 1) + 1;
const lineEnd = (v: string, i: number) => {
  const e = v.indexOf('\n', i);
  return e < 0 ? v.length : e;
};

/** Enter: keep the current indent; add one level after a line ending in `:`. */
export function enterEdit(v: string, a: number, b: number): Edit {
  const ls = lineStart(v, a);
  const before = v.slice(ls, a);
  let indent = /^[ \t]*/.exec(before)![0];
  const code = before.replace(/\s+#[^"']*$/, '').trimEnd();
  if (code.endsWith(':') && !/^\s*#/.test(before)) indent += INDENT;
  const text = '\n' + indent;
  return { from: a, to: b, text, selStart: a + text.length, selEnd: a + text.length };
}

/** Tab with a caret / single-line selection inserts 4 spaces; a multi-line selection indents every line. */
export function tabEdit(v: string, a: number, b: number): Edit {
  if (!v.slice(a, b).includes('\n'))
    return { from: a, to: b, text: INDENT, selStart: a + INDENT.length, selEnd: a + INDENT.length };
  const from = lineStart(v, a);
  const to = lineEnd(v, b > a && v[b - 1] === '\n' ? b - 1 : b);
  const lines = v.slice(from, to).split('\n');
  const text = lines.map((l) => (l ? INDENT + l : l)).join('\n');
  return {
    from,
    to,
    text,
    selStart: a + INDENT.length,
    selEnd: b + INDENT.length * lines.filter(Boolean).length,
  };
}

/** Shift+Tab: remove up to one indent level (4 spaces or a tab) from the caret line / each selected line. */
export function dedentEdit(v: string, a: number, b: number): Edit {
  const from = lineStart(v, a);
  const to = lineEnd(v, b > a && v[b - 1] === '\n' ? b - 1 : b);
  const lines = v.slice(from, to).split('\n');
  const cut: number[] = [];
  const text = lines
    .map((l) => {
      const m = /^(?: {1,4}|\t)/.exec(l);
      cut.push(m ? m[0].length : 0);
      return m ? l.slice(m[0].length) : l;
    })
    .join('\n');
  const total = cut.reduce((x, y) => x + y, 0);
  return {
    from,
    to,
    text,
    selStart: Math.max(from, a - cut[0]!),
    selEnd: Math.max(from, b - total),
  };
}

/** Ctrl/Cmd+/: comment the lines out (at the block's minimum indent) or, when all are commented, uncomment them. */
export function commentEdit(v: string, a: number, b: number): Edit {
  const from = lineStart(v, a);
  const to = lineEnd(v, b > a && v[b - 1] === '\n' ? b - 1 : b);
  const lines = v.slice(from, to).split('\n');
  const body = lines.filter((l) => l.trim());
  const allOn = body.length > 0 && body.every((l) => l.trimStart().startsWith('#'));
  let first = 0;
  let delta = 0;
  let out: string[];
  if (allOn) {
    out = lines.map((l, i) => {
      const m = /^(\s*)# ?/.exec(l);
      if (!m) return l;
      const n = m[0].length - m[1]!.length;
      if (i === 0) first = -n;
      delta -= n;
      return m[1] + l.slice(m[0].length);
    });
  } else {
    const col = Math.min(...body.map((l) => /^\s*/.exec(l)![0].length), 1e9);
    const at = Number.isFinite(col) && body.length ? col : 0;
    out = lines.map((l, i) => {
      if (!l.trim() && body.length) return l;
      if (i === 0) first = 2;
      delta += 2;
      return l.slice(0, at) + '# ' + l.slice(at);
    });
  }
  return {
    from,
    to,
    text: out.join('\n'),
    selStart: Math.max(from, a + first),
    selEnd: Math.max(from, b + delta),
  };
}

/** Applies an edit to a textarea through the browser's edit pipeline so Ctrl+Z keeps working. */
export function applyEdit(ta: HTMLTextAreaElement, e: Edit) {
  ta.focus();
  ta.setSelectionRange(e.from, e.to);
  const ok = e.text !== '' && document.execCommand('insertText', false, e.text);
  if (!ok) {
    ta.setRangeText(e.text, e.from, e.to, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  ta.setSelectionRange(e.selStart, e.selEnd);
}

/* ───────────── Error helpers ───────────── */

/** Best-effort line number from a compiler/runtime message (`line 3`, `x.star:3:5`, `--> 3:5`). */
export function errorLine(msg: string | null | undefined): number | null {
  if (!msg) return null;
  const pats = [
    /\bline[ :]+(\d+)/i,
    /\.star:(\d+)/,
    /-->\s*(?:[^\s:]*:)?(\d+):\d+/,
    /\bat (\d+):\d+/,
    /:(\d+):\d+\b/,
  ];
  for (const p of pats) {
    const m = p.exec(msg);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Suggests a default-params JSON from `param("name", default)` calls in the source. */
export function paramsFromSource(src: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const re = /\bparam\(\s*(["'])([\w .-]+)\1\s*,\s*([^)]*?)\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const raw = m[3]!;
    if (/^-?\d+(\.\d+)?$/.test(raw)) out[m[2]!] = Number(raw);
    else if (raw === 'True' || raw === 'False') out[m[2]!] = raw === 'True';
    else if (/^(["']).*\1$/.test(raw)) out[m[2]!] = raw.slice(1, -1);
  }
  return out;
}

/* ───────────── Starter templates ───────────── */

export function starterSource(kind: Kind, title: string): string {
  const name = title.trim().replace(/[\r\n]+/g, ' ') || 'Untitled';
  if (kind === 'indicator')
    return `# name: ${name}
# kind: indicator
# description: RSI with a smoothed signal line and overbought / oversold zones.

r = rsi(close, param("length", 14))
smooth = sma(r, param("smooth", 5))
plot("RSI", r, color="#a78bfa", pane="new")
plot("Signal", smooth, color="#f5a524", pane="new")
hline("Overbought", param("overbought", 70.0), color="#f0616d", pane="new")
hline("Midline", 50.0, color="#8b95a7", pane="new")
hline("Oversold", param("oversold", 30.0), color="#22c55e", pane="new")
`;
  return `# name: ${name}
# kind: strategy
# description: Go long when the fast EMA crosses above the slow EMA, exit on the cross back down.

fast = ema(close, param("fast", 12))
slow = ema(close, param("slow", 26))
stop_pct = param("stop_pct", 3.0)
up = crossover(fast, slow)
dn = crossunder(fast, slow)
for i in range(len(close)):
    if up[i]:
        signal(i, "buy", stop=close[i] * (1.0 - stop_pct / 100.0), note="EMA cross up")
    if dn[i]:
        signal(i, "sell", note="EMA cross down")
plot("Fast EMA", fast, color="#4f8cff")
plot("Slow EMA", slow, color="#f5a524")
`;
}

export const starterParams = (kind: Kind): Record<string, unknown> =>
  paramsFromSource(starterSource(kind, ''));

/* ───────────── Cheat sheet (from openwick-engine/docs/LANGUAGE.md) ───────────── */

export type CheatItem = { sig: string; ins: string; desc: string };
export type CheatGroup = { title: string; items: CheatItem[] };

export const CHEAT: CheatGroup[] = [
  {
    title: 'Inputs',
    items: [
      {
        sig: 'open high low close volume',
        ins: 'close',
        desc: 'OHLCV as list[float], N bars, oldest first.',
      },
      { sig: 'time', ins: 'time', desc: 'Bar open time, Unix ms.' },
      { sig: 'symbol, interval', ins: 'symbol', desc: 'Strings, e.g. "BTCUSDT", "1h".' },
      {
        sig: 'param("name", default)',
        ins: 'param("length", 14)',
        desc: 'Creator input; type must match the default (int, float, bool, str).',
      },
    ],
  },
  {
    title: 'Series helpers',
    items: [
      {
        sig: 'sma / ema / wma / rma (src, n)',
        ins: 'ema(close, 20)',
        desc: 'Moving averages; NaN during warm-up.',
      },
      { sig: 'rsi(src, n)', ins: 'rsi(close, 14)', desc: 'Wilder RSI.' },
      { sig: 'stdev(src, n)', ins: 'stdev(close, 20)', desc: 'Population standard deviation.' },
      {
        sig: 'highest / lowest (src, n)',
        ins: 'highest(high, 20)',
        desc: 'Window extremes incl. current bar.',
      },
      {
        sig: 'change / roc (src, n)',
        ins: 'roc(close, 10)',
        desc: 'Difference / percent rate of change.',
      },
      { sig: 'tr(), atr(n)', ins: 'atr(14)', desc: 'True range, average true range.' },
      { sig: 'vwap(), obv()', ins: 'vwap()', desc: 'VWAP (daily reset), on-balance volume.' },
      {
        sig: 'macd(src, fast, slow, signal)',
        ins: 'macd(close, 12, 26, 9)',
        desc: 'dict with "macd", "signal", "hist".',
      },
      {
        sig: 'bbands(src, n, mult)',
        ins: 'bbands(close, 20, 2.0)',
        desc: 'dict with "upper", "middle", "lower".',
      },
      {
        sig: 'crossover / crossunder (a, b[, i])',
        ins: 'crossover(fast, slow)',
        desc: 'list[bool]; with i, a single bool for bar i.',
      },
      {
        sig: 'add / sub / mul / div (a, b)',
        ins: 'div(sub(high, low), close)',
        desc: 'Element-wise; either side may be a number.',
      },
    ],
  },
  {
    title: 'Scalar helpers',
    items: [
      {
        sig: 'nan(), is_nan(x), nz(x, 0.0)',
        ins: 'nz(x, 0.0)',
        desc: 'NaN handling; nz also works on lists.',
      },
      {
        sig: 'sqrt floor ceil round pow log exp',
        ins: 'sqrt(x)',
        desc: 'Math, return floats. Plus abs, min, max.',
      },
    ],
  },
  {
    title: 'Outputs',
    items: [
      {
        sig: 'plot(name, series, color="#4f8cff", pane="price")',
        ins: 'plot("Name", series, color="#4f8cff")',
        desc: 'Line; series needs N values. pane "price" or "new". Max 20.',
      },
      {
        sig: 'hline(name, value, color, pane)',
        ins: 'hline("Level", 50.0, pane="new")',
        desc: 'Horizontal line. Max 10.',
      },
      {
        sig: 'signal(i, side, stop=None, target=None, note="")',
        ins: 'signal(i, "buy", stop=close[i] * 0.97, note="")',
        desc: 'side: "buy", "sell", "close". Use only bars <= i. Max 5000.',
      },
      {
        sig: 'print(...)',
        ins: 'print("close", close[len(close) - 1])',
        desc: 'Appends to the run log (100 lines).',
      },
    ],
  },
  {
    title: 'The dialect',
    items: [
      {
        sig: 'for i in range(len(close)):',
        ins: 'for i in range(len(close)):\n    ',
        desc: 'No `while`; loop over indices.',
      },
      {
        sig: 'def, lambda, if/elif/else, comprehensions',
        ins: 'def f(x):\n    return x',
        desc: 'Standard Starlark.',
      },
      { sig: 'f"{x}"', ins: 'f"{x}"', desc: 'f-strings take a plain identifier.' },
    ],
  },
];

export const NOT_AVAILABLE =
  'No while loops, **, set, struct, sum, map, filter. load() pulls in other files of the project. Limits: 64 KiB per file, 10M steps, 2 s.';
