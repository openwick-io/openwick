import { describe, expect, it } from 'vitest';
import { buildTree, validatePath, validateSizes } from './paths';

describe('validatePath', () => {
  const others = ['main.star', 'lib/x.star'];
  it('accepts good paths', () => {
    for (const p of ['a.star', 'lib/y.star', 'lib/deep/z_1.star', 'my-file.v2.star'])
      expect(validatePath(p, others)).toBeNull();
  });
  it('rejects bad paths', () => {
    const bad = [
      '',
      '/a.star',
      'a.star/',
      'a.txt',
      'lib//a.star',
      '../a.star',
      'a/../b.star',
      'a b.star',
      'lib\\a.star',
      '.star',
      'a/./b.star',
      'é.star',
      'a/b/c/d/e/f/g.star',
    ];
    for (const p of bad) expect(validatePath(p, others), p).not.toBeNull();
  });
  it('rejects duplicates and file/folder clashes', () => {
    expect(validatePath('main.star', others)).toMatch(/exists/);
    expect(validatePath('lib', others)).not.toBeNull(); // no .star
    expect(validatePath('lib/x.star/y.star', others)).toMatch(/is a file/);
    expect(validatePath('lib.star', ['lib.star/a.star'])).toMatch(/folder/);
  });
});
describe('limits and tree', () => {
  it('sizes', () => {
    expect(validateSizes([{ path: 'a.star', body: 'x'.repeat(64 * 1024) }])).toBeNull();
    expect(validateSizes([{ path: 'a.star', body: 'x'.repeat(64 * 1024 + 1) }])).toMatch(/64 KiB/);
    expect(
      validateSizes(Array.from({ length: 51 }, (_, i) => ({ path: `f${i}.star`, body: '' }))),
    ).toMatch(/50/);
    expect(
      validateSizes(
        Array.from({ length: 5 }, (_, i) => ({ path: `f${i}.star`, body: 'x'.repeat(60000) })),
      ),
    ).toMatch(/256/);
  });
  it('tree: dirs first, implied folders', () => {
    const t = buildTree(['main.star', 'lib/b.star', 'lib/a.star', 'z/y/q.star'], ['empty']);
    expect(t.map((n) => n.name)).toEqual(['empty', 'lib', 'z', 'main.star']);
    expect((t[1] as { children: { name: string }[] }).children.map((c) => c.name)).toEqual([
      'a.star',
      'b.star',
    ]);
  });
});
