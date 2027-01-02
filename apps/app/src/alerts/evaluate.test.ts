import { describe, expect, it } from 'vitest';
import { describeCondition, drawingPriceAt, evaluate, overlayLevels } from './evaluate';
import { createAlert } from './store';
import type { Alert, AlertCondition } from './types';

const mk = (condition: AlertCondition, extra: Partial<Alert> = {}): Alert =>
  createAlert({ symbol: 'BTCUSDT', condition, ...extra });

/** Feed prices through `evaluate`, returning the indices at which it fired. */
function run(a: Alert, prices: number[], ctx: (i: number) => object = () => ({})): number[] {
  let mem: number | null = null;
  const fires: number[] = [];
  prices.forEach((price, i) => {
    const r = evaluate(a, { price, time: i * 1000, ...ctx(i) }, mem);
    mem = r.mem;
    if (r.fire) fires.push(i);
  });
  return fires;
}

describe('cross', () => {
  const up = mk({ kind: 'cross', level: 100, dir: 'up' });
  it('fires once when crossing up, not while above, not on the first sample', () => {
    expect(run(up, [101, 102, 99, 98, 101, 103, 104])).toEqual([4]);
  });
  it('ignores downward crosses for dir=up and handles exact touches', () => {
    expect(run(up, [105, 99, 98])).toEqual([]);
    expect(run(up, [99, 100, 101])).toEqual([2]);
  });
  it('down and either', () => {
    expect(run(mk({ kind: 'cross', level: 100, dir: 'down' }), [101, 99, 101, 99])).toEqual([1, 3]);
    expect(run(mk({ kind: 'cross', level: 100, dir: 'either' }), [99, 101, 99])).toEqual([1, 2]);
  });
  it('a gap across the level (reconnect) fires exactly once', () => {
    expect(run(up, [90, 90, 120, 121])).toEqual([2]);
  });
});

describe('range', () => {
  it('enter and exit', () => {
    const enter = mk({ kind: 'range', low: 10, high: 20, mode: 'enter' });
    const exit = mk({ kind: 'range', low: 10, high: 20, mode: 'exit' });
    const prices = [5, 12, 15, 25, 18];
    expect(run(enter, prices)).toEqual([1, 4]);
    expect(run(exit, prices)).toEqual([3]);
  });
});

describe('pctmove', () => {
  it('fires when the move over the window reaches the threshold, once', () => {
    const a = mk({ kind: 'pctmove', pct: 2, minutes: 5, dir: 'up' });
    const prices = [100, 100, 101, 102.5, 103, 100, 103];
    const fires = run(a, prices, () => ({ priceAgo: () => 100 }));
    expect(fires).toEqual([3, 6]);
  });
  it('does nothing without history', () => {
    const a = mk({ kind: 'pctmove', pct: 1, minutes: 5, dir: 'either' });
    expect(run(a, [100, 200], () => ({ priceAgo: () => null }))).toEqual([]);
  });
  it('down direction', () => {
    const a = mk({ kind: 'pctmove', pct: 3, minutes: 1, dir: 'down' });
    expect(run(a, [100, 98, 96], () => ({ priceAgo: () => 100 }))).toEqual([2]);
  });
});

describe('drawing alerts', () => {
  const trend = (extra: object = {}): Extract<AlertCondition, { kind: 'drawing' }> => ({
    kind: 'drawing',
    drawingId: 'd1',
    drawingType: 'trend',
    points: [
      { time: 0, price: 100 },
      { time: 10_000, price: 200 },
    ],
    level: null,
    dir: 'either',
    ...extra,
  });
  it('projects sloped lines to the current time', () => {
    const c = trend({ drawingType: 'ray' });
    expect(drawingPriceAt(c, 5_000)).toBe(150);
    expect(drawingPriceAt(c, 20_000)).toBe(300);
    expect(drawingPriceAt(c, -1)).toBeNull();
  });
  it('finite segments only exist between anchors unless extended', () => {
    expect(drawingPriceAt(trend(), 20_000)).toBeNull();
    expect(drawingPriceAt(trend({ extendRight: true }), 20_000)).toBe(300);
    expect(drawingPriceAt(trend({ drawingType: 'extended' }), -10_000)).toBe(0);
  });
  it('horizontal line and fib level', () => {
    expect(drawingPriceAt(trend({ drawingType: 'hline' }), 99)).toBe(100);
    const fib = trend({ drawingType: 'fib', level: 0.5 });
    expect(drawingPriceAt(fib, 1)).toBe(150);
  });
  it('fires when price crosses the moving line', () => {
    const a = mk(trend({ drawingType: 'ray', dir: 'up' }));
    // line = 100 + 0.01 * t. Price 150 at t=2000 (line 120): above. t=4000 price 130 (line 140): below. t=6000 price 170 (line 160): up-cross.
    const times = [2000, 4000, 6000];
    const prices = [150, 130, 170];
    let mem: number | null = null;
    const fires: number[] = [];
    prices.forEach((price, i) => {
      const r = evaluate(a, { price, time: times[i] as number }, mem);
      mem = r.mem;
      if (r.fire) fires.push(i);
    });
    expect(fires).toEqual([2]);
  });
});

const bars = (closes: number[]) =>
  closes.map((close, i) => ({
    time: i * 60_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
  }));

describe('indicator alerts', () => {
  it('RSI above 70 fires only on the bar it crosses', () => {
    const a = mk({
      kind: 'indicator',
      indicator: 'rsi',
      params: { length: 2 },
      output: 'rsi',
      op: 'above',
      level: 70,
    });
    const flat = [10, 10, 10, 10, 10];
    const crossBars = bars([...flat, 12]);
    const r = evaluate(a, { price: 12, time: 0, candles: crossBars }, null);
    expect(r.fire).toContain('RSI above 70');
    const after = bars([...flat, 12, 14]);
    expect(evaluate(a, { price: 14, time: 0, candles: after }, r.mem).fire).toBeNull();
  });
  it('EMA cross detects the crossover bar', () => {
    const a = mk({ kind: 'ma-cross', ma: 'ema', fast: 2, slow: 5, dir: 'up' });
    const down = [20, 19, 18, 17, 16, 15, 14, 13];
    let fired = -1;
    const series = [...down, 14, 16, 19, 23, 28];
    for (let n = 6; n <= series.length; n++) {
      const r = evaluate(a, { price: 0, time: 0, candles: bars(series.slice(0, n)) }, null);
      if (r.fire && fired < 0) fired = n;
    }
    expect(fired).toBeGreaterThan(8);
  });
});

describe('helpers', () => {
  it('overlay levels and descriptions', () => {
    const a = mk({ kind: 'range', low: 1, high: 2, mode: 'enter' });
    expect(overlayLevels(a)).toEqual([1, 2]);
    expect(overlayLevels(mk({ kind: 'cross', level: 5, dir: 'up' }))).toEqual([5]);
    expect(describeCondition(mk({ kind: 'cross', level: 5, dir: 'up' }))).toBe('Crosses up 5');
  });
});

describe('several conditions', () => {
  const both = (...more: AlertCondition[]) =>
    mk({ kind: 'cross', level: 100, dir: 'up' }, { more, timeframe: '1h' });
  it('fires when the last one becomes true, once, and again after one was false', () => {
    const a = both({ kind: 'range', low: 105, high: 200, mode: 'enter' });
    expect(run(a, [99, 101, 104, 106, 107, 101, 106, 90, 300, 150])).toEqual([3, 6, 9]);
    expect(run(a, [106, 107])).toEqual([]);
    expect(describeCondition(a)).toBe('Price above 100 and Price inside 105 – 200');
    expect(overlayLevels(a)).toEqual([100, 105, 200]);
  });
  it('says nothing while one of them is unknown', () => {
    const a = both({ kind: 'pctmove', pct: 2, minutes: 5, dir: 'up' });
    const ago = (i: number) => ({ priceAgo: () => (i < 2 ? null : 100) });
    expect(run(a, [99, 110, 110, 99, 110], ago)).toEqual([2, 4]);
    expect(run(a, [110, 110, 110], ago)).toEqual([]);
  });
  it('reads indicators and averages as states', () => {
    const bars = (closes: number[]) =>
      closes.map((c, i) => ({ time: i, open: c, high: c, low: c, close: c, volume: 1 }));
    const a = both({ kind: 'ma-cross', ma: 'sma', fast: 1, slow: 3, dir: 'up' });
    const all = bars([90, 90, 90, 101, 110, 105, 90, 120]);
    const at = (i: number) => ({ candles: all.slice(0, i + 1) });
    expect(
      run(
        a,
        all.map((c) => c.close),
        at,
      ),
    ).toEqual([3, 7]);
    expect(describeCondition(a)).toBe('Price above 100 and SMA 1 above 3 · 1h');
  });
});
