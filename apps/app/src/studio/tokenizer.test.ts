import { describe, expect, it } from 'vitest';
import { tokenize, locateInLine } from './tokenizer';
import { undocumentedBuiltins, prefixAt, suggest, userNames } from './builtins';

const types = (src: string, line = 0) =>
  (tokenize(src)[line] ?? []).filter((t) => t.type !== 'space').map((t) => [t.type, t.text]);

describe('tokenizer', () => {
  it('classifies the basics', () => {
    expect(types('fast = ema(close, param("fast", 12))  # hi')).toEqual([
      ['ident', 'fast'],
      ['op', '='],
      ['builtin', 'ema'],
      ['op', '('],
      ['input', 'close'],
      ['op', ','],
      ['builtin', 'param'],
      ['op', '('],
      ['string', '"fast"'],
      ['op', ','],
      ['number', '12'],
      ['op', ')'],
      ['op', ')'],
      ['comment', '# hi'],
    ]);
  });
  it('knows keywords, constants, def names and user calls', () => {
    expect(types('def foo(x):')[0]).toEqual(['keyword', 'def']);
    expect(types('def foo(x):')[1]).toEqual(['function', 'foo']);
    expect(types('if True and foo(1): pass').map((t) => t[0])).toContain('constant');
    expect(types('x = foo(1)')[2]).toEqual(['function', 'foo']);
  });
  it('does not treat attribute names as builtins and keeps `open` a variable use', () => {
    expect(types('xs.append(1)')[2]).toEqual(['ident', 'append']);
    expect(types('x = open[i]')[2]).toEqual(['input', 'open']);
  });
  it('numbers: floats, exponents, underscores', () => {
    expect(types('1.5e-3 + 1_000 + .5').filter((t) => t[0] === 'number')).toHaveLength(3);
  });
  it('strings: escapes, prefixes, triple quotes across lines', () => {
    expect(types('"a\\"b" + f"x{y}"').filter((t) => t[0] === 'string')).toHaveLength(2);
    const t = tokenize('x = """one\ntwo\nthree""" + 1');
    expect(t[1]?.[0]?.type).toBe('string');
    expect(t[2]?.[0]?.text).toBe('three"""');
    expect(t[2]?.some((x) => x.type === 'number')).toBe(true);
  });
  it('comment markers inside strings stay strings', () => {
    expect(types('s = "a # b"')[2]).toEqual(['string', '"a # b"']);
  });
  it('is lossless', () => {
    const src =
      'for i in range(len(close)):\n    if up[i]:  signal(i, "buy", stop=close[i]*0.97)\n\t# end';
    tokenize(src).forEach((toks, k) =>
      expect(toks.map((t) => t.text).join('')).toBe(src.split('\n')[k]),
    );
  });
});

describe('locateInLine', () => {
  it('finds the identifier named in the message', () => {
    expect(locateInLine('b = fsat + 1', 'Use of undefined variable `fsat`')).toEqual({
      column: 4,
      length: 4,
    });
    expect(
      locateInLine('print(i)', "Parse error: unexpected identifier 'print', expected"),
    ).toEqual({
      column: 0,
      length: 5,
    });
  });
  it('falls back to the first code column', () => {
    expect(locateInLine('    x = (1 +', 'Parse error')).toEqual({ column: 4, length: 8 });
  });
});

describe('autocomplete', () => {
  it('every highlighted builtin is documented', () => {
    expect(undocumentedBuiltins()).toEqual([]);
  });
  it('prefixAt', () => {
    expect(prefixAt('x = em', 6)).toEqual({ prefix: 'em', start: 4 });
    expect(prefixAt('x = 12', 6)).toBeNull();
    expect(prefixAt('# em', 4)).toBeNull();
    expect(prefixAt('s = "em', 7)).toBeNull();
    expect(prefixAt('xs.ap', 5)).toBeNull();
  });
  it('suggest ranks prefix matches first', () => {
    const s = suggest('cross').map((c) => c.label);
    expect(s.slice(0, 2).sort()).toEqual(['crossover', 'crossunder']);
    expect(suggest('em')[0]?.label).toBe('ema');
    expect(suggest('zzzz')).toEqual([]);
  });
  it('userNames finds defs and assignments', () => {
    const n = userNames([
      'def my_fn(x):\n    y = 1\nfast = ema(close, 3)\nfor k in range(3):\n    pass',
    ]);
    expect(n).toEqual(expect.arrayContaining(['my_fn', 'y', 'fast', 'k']));
  });
});
