import { describe, expect, it } from 'vitest';
import { packCharts, unpackCharts } from '../sync/codec';
import { sanitizeScriptStudies } from '../state/workspace';
import { MAX_SOURCE, filesParams, isPacked, packFiles, problemText, unpackFiles } from './files';
import { detectKind } from './header';

const files = {
  'lib/b.star': 'def b():\n  return param("depth", 2.5)\n',
  'main.star': 'load("lib/b.star", "b")\nplot("x", close * param("len", 9, min=1))\n',
  'lib/a.star': 'A = param("len", 20)\nT = "“ü\u2028"\n',
};

describe('scripts of several files', () => {
  it('stay one text that has all files, the same for any order', () => {
    const text = packFiles(files) as string;
    expect(isPacked(text)).toBe(true);
    expect(unpackFiles(text)).toEqual(files);
    const { 'main.star': main, ...rest } = files;
    expect(packFiles({ 'main.star': main, ...rest })).toBe(text);
  });
  it('one file stays as it is', () => {
    const only = { 'main.star': 'plot("x", close)' };
    expect(packFiles(only)).toBe(only['main.star']);
    expect(isPacked(only['main.star'])).toBe(false);
    expect(unpackFiles(only['main.star'])).toEqual(only);
  });
  it('refuses what the chart cannot keep, instead of half of it', () => {
    expect(packFiles({ 'lib/a.star': 'x = 1' })).toBeNull();
    expect(packFiles({ ...files, 'lib/c.star': '#'.repeat(MAX_SOURCE) })).toBeNull();
  });
  it('damaged text is a plain script, and older versions show what to do', () => {
    const text = packFiles(files) as string;
    expect(isPacked(text.slice(0, -5))).toBe(false);
    expect(text.split('\n')[0]).toBe(
      'fail("This script has several files. Update Openwick to use it.")',
    );
    expect(detectKind(text)).toBe('indicator');
  });
  it('finds the settings of all files, main.star first', () => {
    expect(filesParams(files)).toEqual([
      { name: 'len', default: 9, type: 'int' },
      { name: 'depth', default: 2.5, type: 'float' },
    ]);
  });
  it('survives the workspace and the sync with every file, stored once for two charts', () => {
    const source = packFiles(files) as string;
    const s = {
      id: 'sc-1',
      scriptId: 'market:x',
      name: 'X',
      kind: 'strategy',
      version: '1',
      source,
    };
    const [kept] = sanitizeScriptStudies([{ ...s, schema: filesParams(files) }]);
    expect(unpackFiles(kept!.source)).toEqual(files);
    const charts = { cells: [{ scripts: [kept] }, { scripts: [kept] }] } as never;
    const packed = packCharts(charts) as { sources: string[] };
    expect(packed.sources).toEqual([source]);
    expect(unpackCharts(JSON.parse(JSON.stringify(packed)))).toEqual(charts);
  });
  it('an error names the file when it is not main.star', () => {
    expect(problemText({ message: 'no', line: 3, file: 'lib/a.star' })).toBe(
      'lib/a.star, line 3: no',
    );
    expect(problemText({ message: 'no', line: 3, file: 'main.star' })).toBe('Line 3: no');
    expect(problemText({ message: 'no', line: null })).toBe('no');
  });
});
