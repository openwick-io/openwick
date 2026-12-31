import { describe, expect, it } from 'vitest';
import { detectKind, extractParams, parseHeader } from './header';
import { coerceParams, defaultParams, paramFields } from './params';
import snapshot from '../generated/library-snapshot.json';
import type { ParamDef } from './types';

const defs: ParamDef[] = [
  { name: 'fast_len', default: 12, type: 'int' },
  { name: 'mult', default: 2.5, type: 'float' },
  { name: 'show', default: true, type: 'bool' },
  { name: 'src', default: 'close', type: 'string' },
];

describe('param schema', () => {
  it('turns a schema into settings fields', () => {
    const f = paramFields(defs);
    expect(f.map((x) => [x.label, x.control, x.step])).toEqual([
      ['Fast len', 'int', 1],
      ['Mult', 'float', 'any'],
      ['Show', 'bool', 'any'],
      ['Src', 'text', 'any'],
    ]);
  });

  it('coerces untrusted values and falls back to defaults', () => {
    expect(coerceParams(defs, { fast_len: 7.6, mult: 'x', show: false, nope: 1 })).toEqual({
      fast_len: 8,
      mult: 2.5,
      show: false,
      src: 'close',
    });
    expect(coerceParams(defs, { mult: NaN }).mult).toBe(2.5);
    expect(defaultParams(defs)).toEqual({ fast_len: 12, mult: 2.5, show: true, src: 'close' });
  });
});

describe('script header and params', () => {
  it('reads the header and detects the kind', () => {
    const src = '# name: X\n# kind: strategy\n# tags: a, b\n\nplot("a", close)';
    expect(parseHeader(src)).toMatchObject({ name: 'X', kind: 'strategy', tags: ['a', 'b'] });
    expect(detectKind('signal(0, "buy")')).toBe('strategy');
    expect(detectKind('# signal(0,"buy")\nplot("a", close)')).toBe('indicator');
    expect(detectKind('# kind: indicator\nsignal(0,"buy")')).toBe('indicator');
  });

  it('extracts param() calls with inferred types', () => {
    const src = `a = param("len", 14)\nb = param('m', 2.0)\nc = param("on", True)\nd = param("s", "x")\ne = param("len", 99)\n# param("hidden", 1)`;
    expect(extractParams(src)).toEqual([
      { name: 'len', default: 14, type: 'int' },
      { name: 'm', default: 2, type: 'float' },
      { name: 'on', default: true, type: 'bool' },
      { name: 's', default: 'x', type: 'string' },
    ]);
  });

  it('agrees with the catalogue on every bundled library script', () => {
    const snap = snapshot as unknown as {
      index: { scripts: { id: string; params: ParamDef[]; kind: string }[] };
      sources: Record<string, string>;
    };
    expect(snap.index.scripts.length).toBeGreaterThan(0);
    for (const s of snap.index.scripts) {
      const src = snap.sources[s.id] as string;
      expect(
        extractParams(src).map((p) => [p.name, p.default]),
        s.id,
      ).toEqual(s.params.map((p) => [p.name, p.default]));
      expect(detectKind(src), s.id).toBe(s.kind);
    }
  });
});

it('finds parameters quickly in a very long script', () => {
  const start = performance.now();
  expect(extractParams(`param("a", ${'1'.repeat(90_000)}x`)).toEqual([]);
  expect(performance.now() - start).toBeLessThan(500);
  const found = extractParams(
    'param("a", 1_000)\nparam("b", -.5)\nparam("c", 2.5e-3)\nparam("d", 7)',
  );
  expect(found.map((p) => [p.name, p.default, p.type])).toEqual([
    ['a', 1000, 'int'],
    ['b', -0.5, 'float'],
    ['c', 0.0025, 'float'],
    ['d', 7, 'int'],
  ]);
});
