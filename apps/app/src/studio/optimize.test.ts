import { describe, expect, it } from 'vitest';
import {
  MAX_GRID,
  defaultRange,
  generateGrid,
  gridSize,
  heat,
  metricById,
  rangeValues,
  rankResults,
  runGrid,
  type GridResult,
} from './optimize';
import type { BtStats } from './backtest';
import { summarizeWalkForward, walkForwardSplits, runWalkForward } from './walkforward';

const stats = (o: Partial<BtStats>): BtStats =>
  ({
    trades: 10,
    netReturnPct: 0,
    maxDrawdownPct: 5,
    sharpe: 1,
    profitFactor: 1.5,
    winRatePct: 50,
    avgTradePct: 1,
    ...o,
  }) as BtStats;

describe('grid', () => {
  it('rangeValues: ints, floats, inclusive, rounding', () => {
    expect(rangeValues({ type: 'int', from: 5, to: 20, step: 5 })).toEqual([5, 10, 15, 20]);
    expect(rangeValues({ type: 'float', from: 0.1, to: 0.5, step: 0.1 })).toEqual([
      0.1, 0.2, 0.3, 0.4, 0.5,
    ]);
    expect(rangeValues({ type: 'int', from: 1, to: 2, step: 0.2 })).toEqual([1, 2]); // step floors to 1
    expect(rangeValues({ type: 'int', from: 5, to: 1, step: 1 })).toEqual([]);
    expect(rangeValues({ type: 'float', from: 1, to: 2, step: 0 })).toEqual([]);
    expect(rangeValues({ type: 'float', from: NaN, to: 2, step: 1 })).toEqual([]);
  });
  it('generateGrid is the cartesian product, first param slowest', () => {
    const g = generateGrid([
      { name: 'a', type: 'int', from: 1, to: 2, step: 1 },
      { name: 'b', type: 'int', from: 10, to: 30, step: 10 },
    ]);
    expect(g).toHaveLength(6);
    expect(g[0]).toEqual({ a: 1, b: 10 });
    expect(g[2]).toEqual({ a: 1, b: 30 });
    expect(g[3]).toEqual({ a: 2, b: 10 });
    expect(gridSize([{ name: 'a', type: 'int', from: 1, to: 4, step: 1 }])).toBe(4);
  });
  it('rejects grids that are too big or have too many params', () => {
    const big = { name: 'a', type: 'int' as const, from: 1, to: MAX_GRID, step: 1 };
    expect(() => generateGrid([big, { ...big, name: 'b' }])).toThrow(/combinations/);
    expect(() =>
      generateGrid(['a', 'b', 'c', 'd'].map((n) => ({ ...big, name: n, to: 2 }))),
    ).toThrow(/At most/);
    expect(generateGrid([])).toEqual([]);
  });
  it('defaultRange brackets the default', () => {
    const r = defaultRange({ name: 'fast', type: 'int', default: 12 });
    expect(r).toMatchObject({ from: 6, to: 24 });
    expect(rangeValues(r as never).length).toBeLessThanOrEqual(10);
    expect(defaultRange({ name: 'x', type: 'bool', default: true })).toBeNull();
  });
});

describe('ranking', () => {
  const rs: GridResult[] = [
    { params: { a: 1 }, stats: stats({ netReturnPct: 5 }) },
    { params: { a: 2 }, stats: stats({ netReturnPct: 20, trades: 1 }) },
    { params: { a: 3 }, stats: stats({ netReturnPct: 12 }) },
    { params: { a: 4 }, stats: null, error: 'boom' },
  ];
  it('sorts best first, failures and thin results last', () => {
    expect(rankResults(rs, metricById('netReturn'), 3).map((r) => r.params.a)).toEqual([
      3, 1, 2, 4,
    ]);
    expect(rankResults(rs, metricById('netReturn'), 0).map((r) => r.params.a)).toEqual([
      2, 3, 1, 4,
    ]);
  });
  it('lower-is-better for drawdown', () => {
    const d: GridResult[] = [
      { params: { a: 1 }, stats: stats({ maxDrawdownPct: 30 }) },
      { params: { a: 2 }, stats: stats({ maxDrawdownPct: 10 }) },
    ];
    expect(rankResults(d, metricById('maxDrawdown'))[0]?.params.a).toBe(2);
  });
  it('heat normalises and flips', () => {
    expect(heat(5, 0, 10, true)).toBe(0.5);
    expect(heat(0, 0, 10, false)).toBe(1);
    expect(heat(1, 1, 1, true)).toBe(0.5);
  });
});

describe('runGrid', () => {
  const combos = [{ a: 1 }, { a: 2 }, { a: 3 }];
  it('runs everything with progress, turns throws into errors', async () => {
    const seen: number[] = [];
    const { results, cancelled } = await runGrid({
      combos,
      evaluate: async (p) => {
        if (p.a === 2) throw new Error('bad');
        return stats({ netReturnPct: p.a as number });
      },
      onProgress: (d) => seen.push(d),
    });
    expect(cancelled).toBe(false);
    expect(seen).toEqual([1, 2, 3]);
    expect(results[1]?.error).toBe('bad');
    expect(results[2]?.stats?.netReturnPct).toBe(3);
  });
  it('stops on abort and returns partial results', async () => {
    const ctrl = new AbortController();
    const { results, cancelled } = await runGrid({
      combos,
      signal: ctrl.signal,
      evaluate: async (p) => {
        if (p.a === 2) ctrl.abort();
        return stats({});
      },
    });
    expect(cancelled).toBe(true);
    expect(results).toHaveLength(1);
  });
});

describe('walk-forward', () => {
  it('splits into rolling windows that tile the data', () => {
    const f = walkForwardSplits(1000, 4, 60);
    expect(f).toHaveLength(4);
    // ratio 1.5: oos = floor(1000 / 5.5) = 181, is = 271
    expect(f[0]).toMatchObject({ isStart: 0, isEnd: 271, oosStart: 271, oosEnd: 452 });
    expect(f[1]?.isStart).toBe(181);
    expect(f[3]?.oosEnd).toBeLessThanOrEqual(1000);
    for (let i = 1; i < f.length; i++) expect(f[i]?.oosStart).toBe(f[i - 1]?.oosEnd);
    for (const x of f) expect(x.isEnd).toBe(x.oosStart);
  });
  it('anchored windows grow from bar 0', () => {
    const f = walkForwardSplits(1000, 3, 70, true);
    expect(f.every((x) => x.isStart === 0)).toBe(true);
    expect((f[2]?.isEnd ?? 0) > (f[0]?.isEnd ?? 0)).toBe(true);
  });
  it('refuses unusable input', () => {
    expect(walkForwardSplits(100, 4, 70)).toEqual([]); // windows < 30 bars
    expect(walkForwardSplits(1000, 0, 70)).toEqual([]);
    expect(walkForwardSplits(1000, 13, 70)).toEqual([]);
    expect(walkForwardSplits(1000, 3, 100)).toEqual([]);
    expect(walkForwardSplits(0, 3, 50)).toEqual([]);
  });
  it('summarises OOS results', () => {
    const fold = { fold: 1, isStart: 0, isEnd: 1, oosStart: 1, oosEnd: 2 };
    const s = summarizeWalkForward([
      {
        fold,
        params: { a: 1 },
        isStats: stats({ netReturnPct: 20 }),
        oosStats: stats({ netReturnPct: 10, maxDrawdownPct: 8 }),
      },
      {
        fold,
        params: { a: 1 },
        isStats: stats({ netReturnPct: 10 }),
        oosStats: stats({ netReturnPct: -5, maxDrawdownPct: 12 }),
      },
      { fold, params: null, isStats: null, oosStats: null, error: 'x' },
    ]);
    expect(s.evaluated).toBe(2);
    expect(s.oosCompoundedPct).toBeCloseTo((1.1 * 0.95 - 1) * 100);
    expect(s.profitableFoldsPct).toBe(50);
    expect(s.efficiency).toBeCloseTo(2.5 / 15);
    expect(s.worstOosDrawdownPct).toBe(12);
  });
  it('runWalkForward picks the IS winner and evaluates it OOS', async () => {
    const folds = walkForwardSplits(600, 2, 50);
    const calls: [number, number, number][] = [];
    const { results } = await runWalkForward({
      folds,
      combos: [{ a: 1 }, { a: 2 }, { a: 3 }],
      metric: metricById('netReturn'),
      minTrades: 1,
      evaluate: async (from, to, p, start) => {
        calls.push([from, to, start]);
        return stats({ netReturnPct: start === 0 ? 10 - Math.abs((p.a as number) - 2) : 7 });
      },
    });
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.params?.a === 2)).toBe(true);
    expect(results[0]?.oosStats?.netReturnPct).toBe(7);
    // OOS call spans IS+OOS and starts backtesting at the OOS boundary
    const oosCall = calls.find((c) => c[2] > 0) as [number, number, number];
    expect(oosCall[2]).toBe((folds[0]?.oosStart ?? 0) - (folds[0]?.isStart ?? 0));
  });
});
