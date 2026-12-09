import { describe, expect, it } from 'vitest';
import { kindOf, scanParams, tradesFrom } from './analysis';

describe('analysis', () => {
  it('scans params across files with types', () => {
    const p = scanParams({
      'main.star': 'a = param("length", 14)\n# b = param("no", 1)\nc = param("k", 2.0)',
      'lib/x.star': 'param("on", True)\nparam("length", 99)\nparam("s", "hi")',
    });
    expect(p.map((x) => [x.name, x.type, x.def])).toEqual([
      ['length', 'int', 14],
      ['k', 'float', 2],
      ['on', 'bool', true],
      ['s', 'str', 'hi'],
    ]);
    expect(p[0]!.files).toEqual(['main.star', 'lib/x.star']);
  });
  it('derives long/flat trades', () => {
    const bars = [100, 110, 120, 90].map((c, i) => ({ t: i, o: c, h: c, l: c, c, v: 1 }));
    const sig = (i: number, side: 'buy' | 'sell') => ({
      bar_time: i,
      side,
      price: bars[i]!.c,
      stop_loss: null,
      take_profit: null,
      note: '',
    });
    const t = tradesFrom([sig(0, 'buy'), sig(1, 'buy'), sig(2, 'sell'), sig(3, 'buy')], bars);
    expect(t).toHaveLength(2);
    expect(t[0]!.retPct).toBeCloseTo(20);
    expect(t[1]!.open).toBe(true);
  });
  it('kind detection', () => {
    expect(kindOf({ 'main.star': 'signal(i, "buy")' })).toBe('strategy');
    expect(kindOf({ 'main.star': 'plot("a", close)  # signal(' })).toBe('indicator');
  });
});
