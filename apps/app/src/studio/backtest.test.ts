import { describe, expect, it } from 'vitest';
import {
  backtest,
  indexSignals,
  tradesToCsv,
  resultToJson,
  DEFAULT_BT,
  type BtBar,
  type BtSignal,
} from './backtest';

const mk = (closes: number[], t0 = 0, step = 3_600_000): BtBar[] =>
  closes.map((c, i) => ({ time: t0 + i * step, open: c, high: c, low: c, close: c }));
const Z = { feePct: 0, slippagePct: 0, fill: 'close' as const, useStops: false };
const buy = (index: number, extra: Partial<BtSignal> = {}): BtSignal => ({
  index,
  side: 'buy',
  ...extra,
});
const sell = (index: number): BtSignal => ({ index, side: 'sell' });

describe('backtest', () => {
  it('round trip at close, no costs', () => {
    const r = backtest(mk([100, 110, 99, 120]), [buy(0), sell(1), buy(2), sell(3)], {
      ...Z,
      initialCapital: 1000,
    });
    expect(r.trades).toHaveLength(2);
    expect(r.trades[0]?.pnl).toBeCloseTo(100); // 10 units * 10
    expect(r.stats.finalEquity).toBeCloseTo(1000 * 1.1 * (120 / 99));
    expect(r.stats.winRatePct).toBe(100);
    expect(r.stats.profitFactor).toBe(Infinity);
    expect(r.openTrade).toBeNull();
  });
  it('matches the engine long/flat model (return and drawdown)', () => {
    // same numbers as openwick-backtest::round_trips
    const close = [100, 110, 99, 90, 120, 130];
    const sig = [buy(0), sell(1), buy(2), sell(3), buy(4)];
    const r = backtest(mk(close), sig, { ...Z, initialCapital: 1 });
    expect(r.stats.netReturnPct).toBeCloseTo(8.33, 1);
    expect(r.stats.maxDrawdownPct).toBeCloseTo(9.09, 1);
    expect(r.stats.trades).toBe(2);
    expect(r.openTrade?.reason).toBe('open');
  });
  it('fees and slippage reduce the result', () => {
    const bars = mk([100, 110]);
    const free = backtest(bars, [buy(0), sell(1)], Z);
    const costly = backtest(bars, [buy(0), sell(1)], { ...Z, feePct: 0.1, slippagePct: 0.1 });
    expect(costly.stats.netProfit).toBeLessThan(free.stats.netProfit);
    expect(costly.stats.totalFees).toBeGreaterThan(0);
    expect(costly.trades[0]?.entryPrice).toBeCloseTo(100.1);
    expect(costly.trades[0]?.exitPrice).toBeCloseTo(109.89);
  });
  it('nextOpen fills on the following bar; last-bar signals are dropped', () => {
    const bars: BtBar[] = [100, 101, 102, 103].map((o, i) => ({
      time: i * 1000,
      open: o,
      high: o + 1,
      low: o - 1,
      close: o + 0.5,
    }));
    const r = backtest(bars, [buy(0), sell(2), buy(3)], {
      ...Z,
      fill: 'nextOpen',
      initialCapital: 1000,
    });
    expect(r.trades[0]?.entryPrice).toBe(101);
    expect(r.trades[0]?.exitPrice).toBe(103);
    expect(r.openTrade).toBeNull();
  });
  it('percent / cash / units sizing', () => {
    const bars = mk([100, 110]);
    const half = backtest(bars, [buy(0), sell(1)], {
      ...Z,
      sizeMode: 'percent',
      sizeValue: 50,
      initialCapital: 1000,
    });
    expect(half.trades[0]?.qty).toBeCloseTo(5);
    const cash = backtest(bars, [buy(0), sell(1)], {
      ...Z,
      sizeMode: 'cash',
      sizeValue: 200,
      initialCapital: 1000,
    });
    expect(cash.trades[0]?.qty).toBeCloseTo(2);
    const units = backtest(bars, [buy(0), sell(1)], {
      ...Z,
      sizeMode: 'units',
      sizeValue: 3,
      initialCapital: 1000,
    });
    expect(units.trades[0]?.pnl).toBeCloseTo(30);
    const huge = backtest(bars, [buy(0), sell(1)], {
      ...Z,
      sizeMode: 'units',
      sizeValue: 1e6,
      initialCapital: 1000,
    });
    expect(huge.trades[0]?.qty).toBeCloseTo(10); // capped by cash, no leverage
  });
  it('stops and targets use highs and lows; stop wins a double touch; gaps fill at the open', () => {
    const bars: BtBar[] = [
      { time: 0, open: 100, high: 100, low: 100, close: 100 },
      { time: 1, open: 100, high: 112, low: 94, close: 100 }, // touches 95 stop and 110 target
      { time: 2, open: 100, high: 100, low: 100, close: 100 },
    ];
    const both = backtest(bars, [buy(0, { stop: 95, target: 110 })], { ...Z, useStops: true });
    expect(both.trades[0]?.reason).toBe('stop');
    expect(both.trades[0]?.exitPrice).toBe(95);
    const off = backtest(bars, [buy(0, { stop: 95, target: 110 })], { ...Z, useStops: false });
    expect(off.trades).toHaveLength(0);
    const tgt = backtest(
      [bars[0] as BtBar, { time: 1, open: 100, high: 112, low: 99, close: 100 }],
      [buy(0, { target: 110 })],
      { ...Z, useStops: true },
    );
    expect(tgt.trades[0]?.reason).toBe('target');
    const gap = backtest(
      [bars[0] as BtBar, { time: 1, open: 90, high: 91, low: 89, close: 90 }],
      [buy(0, { stop: 95 })],
      { ...Z, useStops: true },
    );
    expect(gap.trades[0]?.exitPrice).toBe(90);
  });
  it('shorting only when enabled', () => {
    const bars = mk([100, 90]);
    expect(backtest(bars, [sell(0)], Z).trades).toHaveLength(0);
    const r = backtest(bars, [sell(0), { index: 1, side: 'close' }], {
      ...Z,
      allowShort: true,
      initialCapital: 1000,
    });
    expect(r.trades[0]?.dir).toBe('short');
    expect(r.trades[0]?.pnl).toBeCloseTo(100);
  });
  it('startIndex ignores earlier signals and rebases the curves', () => {
    const r = backtest(mk([100, 100, 200, 220]), [buy(0), sell(1), buy(2), sell(3)], {
      ...Z,
      startIndex: 2,
      initialCapital: 100,
    });
    expect(r.times).toHaveLength(2);
    expect(r.trades).toHaveLength(1);
    expect(r.stats.buyHoldPct).toBeCloseTo(10);
  });
  it('stats: drawdown, exposure, sharpe presence, cagr threshold', () => {
    const closes = Array.from({ length: 200 }, (_, i) => 100 + Math.sin(i / 5) * 10 + i * 0.1);
    const bars = mk(closes);
    const r = backtest(bars, [buy(5), sell(60), buy(90), sell(150)], { ...Z, barsPerYear: 8766 });
    expect(r.stats.maxDrawdownPct).toBeGreaterThan(0);
    expect(r.stats.exposurePct).toBeGreaterThan(30);
    expect(r.stats.exposurePct).toBeLessThan(100);
    expect(r.stats.sharpe).not.toBeNull();
    expect(r.stats.cagrPct).toBeNull(); // 200 hourly bars < 30 days
    const long = backtest(mk(closes, 0, 86_400_000), [buy(0), sell(199)], Z);
    expect(long.stats.cagrPct).not.toBeNull();
  });
  it('profit factor and averages', () => {
    const r = backtest(mk([100, 120, 100, 90]), [buy(0), sell(1), buy(2), sell(3)], {
      ...Z,
      sizeMode: 'units',
      sizeValue: 1,
      initialCapital: 1000,
    });
    expect(r.stats.profitFactor).toBeCloseTo(2); // +20 / -10
    expect(r.stats.avgTrade).toBeCloseTo(5);
    expect(r.stats.avgWin).toBeCloseTo(20);
    expect(r.stats.avgLoss).toBeCloseTo(-10);
    expect(r.stats.largestLoss).toBeCloseTo(-10);
  });
  it('no signals: flat curve, null ratios', () => {
    const r = backtest(mk([1, 2, 3]), [], DEFAULT_BT);
    expect(r.stats.trades).toBe(0);
    expect(r.stats.winRatePct).toBeNull();
    expect(r.stats.profitFactor).toBeNull();
    expect(r.stats.netReturnPct).toBe(0);
  });
  it('indexSignals maps times and drops unknown ones', () => {
    const bars = mk([1, 2, 3]);
    const out = indexSignals(
      [
        { bar_time: 3_600_000, side: 'buy', stop_loss: 1, take_profit: null, note: 'x' },
        { bar_time: 42, side: 'sell', stop_loss: null, take_profit: null, note: '' },
      ],
      bars,
    );
    expect(out).toEqual([{ index: 1, side: 'buy', stop: 1, target: null, note: 'x' }]);
  });
  it('exports CSV (escaped) and JSON', () => {
    const bars = mk([100, 110]);
    const r = backtest(bars, [buy(0, { note: 'a,"b"' } as Partial<BtSignal>), sell(1)], Z);
    const csv = tradesToCsv(r);
    expect(csv.split('\n')[0]).toContain('entry_time');
    expect(csv.trim().split('\n')).toHaveLength(2);
    const json = JSON.parse(
      resultToJson({ symbol: 'X', interval: '1h', params: {}, options: DEFAULT_BT, result: r }),
    );
    expect(json.trades).toHaveLength(1);
    expect(json.equity).toHaveLength(2);
  });
});
