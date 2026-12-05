/** Lightweight tokenizer for the Openwick Starlark dialect, used for syntax highlighting. No dependencies. */

export type TokenType =
  | 'comment'
  | 'string'
  | 'number'
  | 'keyword'
  | 'constant'
  | 'input'
  | 'builtin'
  | 'function'
  | 'ident'
  | 'op'
  | 'space';

export interface Token {
  type: TokenType;
  text: string;
  /** 0-based column of the first character. */
  start: number;
}

export const KEYWORDS = new Set([
  'and',
  'break',
  'continue',
  'def',
  'elif',
  'else',
  'for',
  'if',
  'in',
  'lambda',
  'load',
  'not',
  'or',
  'pass',
  'return',
]);
export const CONSTANTS = new Set(['True', 'False', 'None']);
export const INPUTS = new Set([
  'open',
  'high',
  'low',
  'close',
  'volume',
  'time',
  'symbol',
  'interval',
]);

/** Names highlighted as builtins (engine + the standard Starlark ones). Kept in sync with builtins.ts by a test. */
export const BUILTIN_NAMES = new Set([
  'sma',
  'ema',
  'wma',
  'rma',
  'rsi',
  'stdev',
  'highest',
  'lowest',
  'change',
  'roc',
  'tr',
  'atr',
  'vwap',
  'obv',
  'macd',
  'bbands',
  'crossover',
  'crossunder',
  'add',
  'sub',
  'mul',
  'div',
  'nan',
  'is_nan',
  'nz',
  'sqrt',
  'floor',
  'ceil',
  'round',
  'pow',
  'log',
  'exp',
  'param',
  'plot',
  'hline',
  'signal',
  'print',
  'abs',
  'all',
  'any',
  'bool',
  'dict',
  'enumerate',
  'fail',
  'float',
  'int',
  'len',
  'list',
  'max',
  'min',
  'range',
  'repr',
  'reversed',
  'sorted',
  'str',
  'tuple',
  'type',
  'zip',
]);

const OPS = /^(\*\*|\/\/|==|!=|<=|>=|\+=|-=|\*=|\/=|%=|->|[-+*/%<>=!&|^~.,:;()[\]{}@])/;
const NUMBER = /^(?:0[xX][0-9a-fA-F_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][-+]?\d+)?)/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*/;

/**
 * Tokenize a whole source into one token list per line. Triple-quoted strings carry across lines. Every
 * character of every line ends up in exactly one token (so joining the texts reproduces the line).
 */
export function tokenize(source: string): Token[][] {
  const lines = source.split('\n');
  const out: Token[][] = [];
  let triple: string | null = null; // the open triple-quote delimiter
  for (const line of lines) {
    const toks: Token[] = [];
    let i = 0;
    const push = (type: TokenType, text: string) => {
      toks.push({ type, text, start: i });
      i += text.length;
    };
    if (triple) {
      const end = line.indexOf(triple);
      if (end === -1) {
        push('string', line);
        out.push(toks);
        continue;
      }
      push('string', line.slice(0, end + 3));
      triple = null;
    }
    while (i < line.length) {
      const rest = line.slice(i);
      const c = rest[0] as string;
      let m: RegExpExecArray | null;
      if (c === ' ' || c === '\t' || c === '\r') {
        const w = /^[ \t\r]+/.exec(rest) as RegExpExecArray;
        push('space', w[0]);
      } else if (c === '#') {
        push('comment', rest);
      } else if (
        c === '"' ||
        c === "'" ||
        ((c === 'f' || c === 'r' || c === 'b') && (rest[1] === '"' || rest[1] === "'"))
      ) {
        const pre = c === '"' || c === "'" ? 0 : 1;
        const q = rest[pre] as string;
        if (rest.startsWith(q.repeat(3), pre)) {
          const delim = q.repeat(3);
          const end = rest.indexOf(delim, pre + 3);
          if (end === -1) {
            triple = delim;
            push('string', rest);
          } else push('string', rest.slice(0, end + 3));
        } else {
          let j = pre + 1;
          while (j < rest.length && rest[j] !== q) j += rest[j] === '\\' ? 2 : 1;
          push('string', rest.slice(0, Math.min(j + 1, rest.length)));
        }
      } else if ((m = NUMBER.exec(rest)) && m[0] !== '' && m[0] !== '.') {
        push('number', m[0]);
      } else if ((m = IDENT.exec(rest))) {
        const w = m[0];
        const prev = lastSignificant(toks);
        const after = /^\s*\(/.test(rest.slice(w.length));
        let type: TokenType = 'ident';
        if (KEYWORDS.has(w)) type = 'keyword';
        else if (CONSTANTS.has(w)) type = 'constant';
        else if (prev?.text === 'def') type = 'function';
        else if (prev?.text === '.') type = 'ident';
        else if (BUILTIN_NAMES.has(w) && after) type = 'builtin';
        else if (INPUTS.has(w)) type = 'input';
        else if (after) type = 'function';
        push(type, w);
      } else if ((m = OPS.exec(rest))) {
        push('op', m[0]);
      } else {
        push('op', c);
      }
    }
    out.push(toks);
  }
  return out;
}

function lastSignificant(toks: Token[]): Token | undefined {
  for (let k = toks.length - 1; k >= 0; k--) if (toks[k]?.type !== 'space') return toks[k];
  return undefined;
}

/** Column (0-based) and length of the identifier a compiler message talks about, else the line's first code. */
export function locateInLine(line: string, message: string): { column: number; length: number } {
  const names = [
    ...[...message.matchAll(/`([^`]+)`/g)].map((m) => m[1] as string),
    ...[...message.matchAll(/'([^']+)'/g)].map((m) => m[1] as string),
  ];
  for (const n of names) {
    const re = new RegExp(
      `(^|[^A-Za-z0-9_])(${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![A-Za-z0-9_])`,
    );
    const m = re.exec(line);
    if (m) return { column: m.index + (m[1] as string).length, length: n.length };
  }
  const first = line.search(/\S/);
  const col = Math.max(0, first);
  return { column: col, length: Math.max(1, line.trimEnd().length - col) };
}
