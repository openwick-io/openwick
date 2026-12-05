/** Autocomplete catalogue: engine builtins (openwick-engine/docs/LANGUAGE.md), inputs, keywords and snippets. */
import { BUILTIN_NAMES, CONSTANTS, INPUTS, KEYWORDS } from './tokenizer';

export type CompletionKind =
  'series' | 'scalar' | 'output' | 'input' | 'std' | 'keyword' | 'snippet';

export interface Completion {
  label: string;
  kind: CompletionKind;
  /** Shown next to the label. */
  detail: string;
  doc: string;
  /** Text to insert (defaults to label). `$0` marks where the caret ends up. */
  insert?: string;
}

const fn = (
  label: string,
  kind: CompletionKind,
  sig: string,
  doc: string,
  insert?: string,
): Completion => ({
  label,
  kind,
  detail: sig,
  doc,
  insert: insert ?? `${label}($0)`,
});

export const ENGINE_COMPLETIONS: Completion[] = [
  fn('sma', 'series', '(src, n)', 'Simple moving average.'),
  fn('ema', 'series', '(src, n)', 'Exponential moving average (alpha 2/(n+1), SMA seed).'),
  fn('wma', 'series', '(src, n)', 'Linearly weighted moving average.'),
  fn('rma', 'series', '(src, n)', "Wilder's moving average (alpha 1/n)."),
  fn('rsi', 'series', '(src, n)', 'Relative strength index, Wilder smoothing.'),
  fn('stdev', 'series', '(src, n)', 'Population standard deviation over n values.'),
  fn('highest', 'series', '(src, n)', 'Highest value of the last n bars.'),
  fn('lowest', 'series', '(src, n)', 'Lowest value of the last n bars.'),
  fn('change', 'series', '(src, n)', 'src[i] - src[i-n].'),
  fn('roc', 'series', '(src, n)', 'Rate of change in percent.'),
  fn('tr', 'series', '()', 'True range (reads high, low, close).'),
  fn('atr', 'series', '(n)', 'Average true range = rma(tr(), n).'),
  fn('vwap', 'series', '()', 'Volume-weighted average price, reset each UTC day.'),
  fn('obv', 'series', '()', 'On-balance volume.'),
  fn('macd', 'series', '(src, fast, slow, signal)', 'Dict with keys "macd", "signal", "hist".'),
  fn('bbands', 'series', '(src, n, mult)', 'Dict with keys "upper", "middle", "lower".'),
  fn('crossover', 'series', '(a, b[, i])', 'a crosses above b: list[bool], or one bool at bar i.'),
  fn('crossunder', 'series', '(a, b[, i])', 'a crosses below b: list[bool], or one bool at bar i.'),
  fn('add', 'series', '(a, b)', 'Element-wise a + b (lists or numbers).'),
  fn('sub', 'series', '(a, b)', 'Element-wise a - b.'),
  fn('mul', 'series', '(a, b)', 'Element-wise a * b.'),
  fn('div', 'series', '(a, b)', 'Element-wise a / b (division by zero gives NaN).'),
  fn('nan', 'scalar', '()', 'Returns NaN.'),
  fn('is_nan', 'scalar', '(x)', 'True for NaN and None.'),
  fn('nz', 'scalar', '(x, default=0.0)', 'Replace NaN/None with default (element-wise on lists).'),
  fn('sqrt', 'scalar', '(x)', 'Square root.'),
  fn('floor', 'scalar', '(x)', 'Round down.'),
  fn('ceil', 'scalar', '(x)', 'Round up.'),
  fn('round', 'scalar', '(x)', 'Round half away from zero.'),
  fn('pow', 'scalar', '(x, y)', 'x to the power y.'),
  fn('log', 'scalar', '(x)', 'Natural logarithm.'),
  fn('exp', 'scalar', '(x)', 'e to the power x.'),
  fn(
    'param',
    'output',
    '(name, default)',
    'A setting the host can change. Type follows the default.',
    'param("$0", )',
  ),
  fn(
    'plot',
    'output',
    '(name, series, color="#4f8cff", pane="price")',
    'Draw a line (pane "price" or "new").',
    'plot("$0", )',
  ),
  fn(
    'hline',
    'output',
    '(name, value, color, pane)',
    'Horizontal reference line.',
    'hline("$0", )',
  ),
  fn(
    'signal',
    'output',
    '(i, side, stop=None, target=None, note="")',
    'Emit a trading signal on bar i. side: "buy", "sell" or "close".',
    'signal(i, "$0")',
  ),
  fn('print', 'output', '(...)', 'Append a line to the run log.'),
  fn('len', 'std', '(x)', 'Length of a list or string.'),
  fn('range', 'std', '(n)', 'Integers 0..n-1 (max 1,000,000).'),
  fn('abs', 'std', '(x)', 'Absolute value.'),
  fn('min', 'std', '(a, b, ...)', 'Smallest value.'),
  fn('max', 'std', '(a, b, ...)', 'Largest value.'),
  fn('float', 'std', '(x)', 'Convert to float; float("nan"), float("inf").'),
  fn('int', 'std', '(x)', 'Convert to int.'),
  fn('str', 'std', '(x)', 'Convert to string.'),
  fn('bool', 'std', '(x)', 'Convert to bool.'),
  fn('list', 'std', '(x)', 'Convert to list.'),
  fn('dict', 'std', '(...)', 'Create a dict.'),
  fn('tuple', 'std', '(x)', 'Convert to tuple.'),
  fn('enumerate', 'std', '(xs)', '(index, value) pairs.'),
  fn('zip', 'std', '(a, b, ...)', 'Pairs elements of several lists.'),
  fn('sorted', 'std', '(xs)', 'Sorted copy.'),
  fn('reversed', 'std', '(xs)', 'Reversed copy.'),
  fn('any', 'std', '(xs)', 'True if any element is truthy.'),
  fn('all', 'std', '(xs)', 'True if all elements are truthy.'),
  fn('type', 'std', '(x)', 'Type name as a string.'),
  fn('repr', 'std', '(x)', 'Debug string.'),
  fn('fail', 'std', '(msg)', 'Abort the script with an error.'),
];

const INPUT_DOCS: Record<string, string> = {
  open: 'list[float], bar opens, oldest to newest',
  high: 'list[float], bar highs',
  low: 'list[float], bar lows',
  close: 'list[float], bar closes',
  volume: 'list[float], bar volumes',
  time: 'list[float], bar open time, Unix ms',
  symbol: 'str, e.g. "BTCUSDT"',
  interval: 'str, e.g. "1h"',
};

export const INPUT_COMPLETIONS: Completion[] = [...INPUTS].map((n) => ({
  label: n,
  kind: 'input' as const,
  detail: 'input',
  doc: INPUT_DOCS[n] ?? '',
}));

export const KEYWORD_COMPLETIONS: Completion[] = [...KEYWORDS, ...CONSTANTS]
  .filter((k) => k !== 'load')
  .map((k) => ({ label: k, kind: 'keyword' as const, detail: 'keyword', doc: '' }));

export const SNIPPET_COMPLETIONS: Completion[] = [
  {
    label: 'forbars',
    kind: 'snippet',
    detail: 'for i in range(len(close))',
    doc: 'Bar-by-bar loop.',
    insert: 'for i in range(len(close)):\n    $0',
  },
  {
    label: 'defn',
    kind: 'snippet',
    detail: 'def name(args)',
    doc: 'Function definition.',
    insert: 'def $0(x):\n    return x',
  },
  {
    label: 'buysell',
    kind: 'snippet',
    detail: 'crossover entry / exit',
    doc: 'Buy on cross up, close on cross down.',
    insert:
      'up = crossover(fast, slow)\ndn = crossunder(fast, slow)\nfor i in range(len(close)):\n    if up[i]:\n        signal(i, "buy")\n    if dn[i]:\n        signal(i, "close")$0',
  },
];

/** All completion candidates (static). */
export const ALL_COMPLETIONS: Completion[] = [
  ...ENGINE_COMPLETIONS,
  ...INPUT_COMPLETIONS,
  ...KEYWORD_COMPLETIONS,
  ...SNIPPET_COMPLETIONS,
];

/** Names the tokenizer highlights as builtins but that have no completion entry (should stay empty). */
export function undocumentedBuiltins(): string[] {
  const have = new Set(ENGINE_COMPLETIONS.map((c) => c.label));
  return [...BUILTIN_NAMES].filter((n) => !have.has(n));
}

/** Identifier prefix ending at `caret`, and where it starts. Null when not inside an identifier or after `.`. */
export function prefixAt(text: string, caret: number): { prefix: string; start: number } | null {
  let s = caret;
  while (s > 0 && /[A-Za-z0-9_]/.test(text[s - 1] as string)) s--;
  const prefix = text.slice(s, caret);
  if (prefix === '' || /^\d/.test(prefix)) return null;
  // inside a string literal or comment on this line?
  const lineStart = text.lastIndexOf('\n', s - 1) + 1;
  const before = text.slice(lineStart, s);
  if (before.includes('#')) return null;
  if ((before.match(/"/g)?.length ?? 0) % 2 === 1 || (before.match(/'/g)?.length ?? 0) % 2 === 1)
    return null;
  if (s > 0 && text[s - 1] === '.') return null;
  return { prefix, start: s };
}

/** User-defined names (def names and assigned variables) found in the project sources. */
export function userNames(sources: string[]): string[] {
  const out = new Set<string>();
  for (const src of sources) {
    for (const m of src.matchAll(/^\s*def\s+([A-Za-z_]\w*)/gm)) out.add(m[1] as string);
    for (const m of src.matchAll(/^[ \t]*([A-Za-z_]\w*)\s*=[^=]/gm)) out.add(m[1] as string);
    for (const m of src.matchAll(/\bfor\s+([A-Za-z_]\w*)\s+in\b/g)) out.add(m[1] as string);
  }
  return [...out].filter((n) => !BUILTIN_NAMES.has(n) && !INPUTS.has(n) && !KEYWORDS.has(n));
}

/** Ranked suggestions for a prefix: prefix matches first (shorter first), then substring matches. */
export function suggest(prefix: string, extraNames: string[] = [], limit = 10): Completion[] {
  const p = prefix.toLowerCase();
  const extra: Completion[] = extraNames.map((n) => ({
    label: n,
    kind: 'std' as const,
    detail: 'variable',
    doc: 'Defined in this project.',
    insert: n,
  }));
  const seen = new Set<string>();
  const pool = [
    ...ENGINE_COMPLETIONS,
    ...INPUT_COMPLETIONS,
    ...extra,
    ...SNIPPET_COMPLETIONS,
    ...KEYWORD_COMPLETIONS,
  ].filter((c) => (seen.has(c.label) ? false : (seen.add(c.label), true)));
  const starts = pool.filter((c) => c.label.toLowerCase().startsWith(p) && c.label !== prefix);
  starts.sort((a, b) => a.label.length - b.label.length || a.label.localeCompare(b.label));
  if (starts.length >= limit) return starts.slice(0, limit);
  const contains = pool.filter(
    (c) =>
      !c.label.toLowerCase().startsWith(p) && p.length >= 2 && c.label.toLowerCase().includes(p),
  );
  return [...starts, ...contains].slice(0, limit);
}
