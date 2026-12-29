import { describe, expect, it } from 'vitest';
import { backtest } from '@openwick/studio/analysis';
import { strategyRows } from './StrategyPanel';

const bar = (t: number, o: number, h: number, l: number, c: number) => ({ t, o, h, l, c, v: 1 });
const sig = (t: number, side: 'buy' | 'close', price: number, stop: number | null = null) => ({
  bar_time: t,
  side,
  price,
  stop_loss: stop,
  take_profit: null,
  note: '',
});

describe('strategyRows', () => {
  it('lists stop exits between the signals, newest first, with the return of each trade', () => {
    const signals = [sig(0, 'buy', 100, 95), sig(1, 'buy', 96), sig(2, 'close', 120)];
    const bars = [bar(0, 100, 100, 100, 100), bar(1, 99, 99, 94, 96), bar(2, 96, 120, 96, 120)];
    const rows = strategyRows(signals, backtest(signals, bars).trades);
    expect(rows.map((r) => [r.label, r.time, r.price, r.ret && Math.round(r.ret)])).toEqual([
      ['close', 2, 120, 25],
      ['buy', 1, 96, null],
      ['stop', 1, 95, -5],
      ['buy', 0, 100, null],
    ]);
  });
});
