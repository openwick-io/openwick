import { describe, expect, it } from 'vitest';
import { backtest, kindOf, scanParams } from './analysis';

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
    const t = backtest([sig(0, 'buy'), sig(1, 'buy'), sig(2, 'sell'), sig(3, 'buy')], bars).trades;
    expect(t).toHaveLength(2);
    expect(t[0]!.retPct).toBeCloseTo(20);
    expect(t[1]!.open).toBe(true);
  });
  it('kind detection', () => {
    expect(kindOf({ 'main.star': 'signal(i, "buy")' })).toBe('strategy');
    expect(kindOf({ 'main.star': 'plot("a", close)  # signal(' })).toBe('indicator');
  });
});

describe('backtest with stops and targets', () => {
  const bar = (t: number, o: number, h: number, l: number, c: number) => ({ t, o, h, l, c, v: 1 });
  const sig = (
    t: number,
    side: 'buy' | 'sell' | 'close',
    price: number,
    stop: number | null = null,
    target: number | null = null,
  ) => ({ bar_time: t, side, price, stop_loss: stop, take_profit: target, note: '' });
  const flat = bar(0, 100, 100, 100, 100);

  it('matches the plain model without levels', () => {
    const b = [100, 110, 105, 100, 102, 108].map((c, t) => bar(t, c, c, c, c));
    const s = [
      sig(0, 'buy', 100),
      sig(1, 'sell', 110),
      sig(2, 'buy', 105),
      sig(3, 'close', 100),
      sig(4, 'buy', 102),
    ];
    const r = backtest(s, b);
    expect(r.stats).toEqual({
      trades: 2,
      win_rate: 50,
      net_return_pct: 10.92,
      max_drawdown_pct: 4.76,
    });
    expect(r.trades.map((t) => t.by)).toEqual(['signal', 'signal', null]);
  });
  it('leaves at the stop and stays out of the fall after it', () => {
    const r = backtest(
      [sig(0, 'buy', 100, 95)],
      [flat, bar(1, 99, 99, 94, 96), bar(2, 96, 96, 50, 50)],
    );
    expect(r.stats).toEqual({ trades: 1, win_rate: 0, net_return_pct: -5, max_drawdown_pct: 5 });
    expect(r.trades[0]).toMatchObject({ exit: 95, exitT: 1, bars: 1, by: 'stop', open: false });
  });
  it.each([
    ['a gap through the stop fills at the open', 95, null, bar(1, 90, 97, 89, 96), -10, 'stop'],
    ['the target', null, 110, bar(1, 101, 112, 100, 101), 10, 'target'],
    [
      'a gap above the target fills at the open',
      null,
      110,
      bar(1, 115, 116, 100, 101),
      15,
      'target',
    ],
    ['the stop first when one bar touches both', 95, 110, bar(1, 100, 112, 94, 105), -5, 'stop'],
  ] as const)('%s', (_n, stop, target, b, net, by) => {
    const r = backtest([sig(0, 'buy', 100, stop, target)], [flat, b]);
    expect(r.stats.net_return_pct).toBe(net);
    expect(r.trades[0]!.by).toBe(by);
  });
  it('does not use the levels on the entry bar, and can buy again on the bar of the stop', () => {
    const first = backtest(
      [sig(0, 'buy', 100, 95)],
      [bar(0, 100, 101, 80, 100), bar(1, 100, 103, 99, 103)],
    );
    expect(first.stats).toMatchObject({ trades: 0, win_rate: null, net_return_pct: 3 });
    const again = backtest(
      [sig(0, 'buy', 100, 95), sig(1, 'buy', 98, 90), sig(2, 'close', 98), sig(2, 'close', 98)],
      [flat, bar(1, 99, 99, 94, 98), bar(2, 98, 98, 98, 98)],
    );
    expect(again.stats).toMatchObject({ trades: 2, net_return_pct: -5 });
  });
});
