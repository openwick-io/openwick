import { describe, expect, it, vi } from 'vitest';
import type { Candle } from '@openwick/chart';
import type { DataProvider, KlineHandlers, StreamingProvider, Ticker } from '../data';
import { AlertEngine } from './engine';
import { createAlert } from './store';
import type { Alert, AlertCondition, AlertFire } from './types';

function setup(alerts: Alert[]) {
  let tickHandler: ((t: Ticker) => void) | null = null;
  const tickerSubs: string[][] = [];
  const klineHandlers: KlineHandlers[] = [];
  const stream: StreamingProvider = {
    id: 'fake',
    subscribeKlines: (_s, _tf, h) => {
      klineHandlers.push(h);
      return () => {};
    },
    subscribeTickers: (symbols, onTick) => {
      tickerSubs.push(symbols);
      tickHandler = onTick;
      return () => {};
    },
  };
  const hist: Candle[] = Array.from({ length: 30 }, (_, i) => ({
    time: i * 60_000,
    open: 10,
    high: 10,
    low: 10,
    close: 10,
    volume: 1,
  }));
  const provider: DataProvider = {
    id: 'p',
    label: 'p',
    getKlines: async () => ({ candles: hist, source: 'p', synthetic: true }),
  };
  const fires: { a: Alert; f: AlertFire }[] = [];
  const expired: string[] = [];
  let clock = 1_000_000;
  const engine = new AlertEngine({
    stream,
    provider,
    getAlerts: () => alerts,
    onFire: (a, f) => {
      fires.push({ a, f });
      const i = alerts.findIndex((x) => x.id === a.id);
      alerts[i] = {
        ...a,
        lastFiredAt: f.time,
        fireCount: a.fireCount + 1,
        status: a.frequency === 'once' ? 'fired' : a.status,
      };
    },
    onExpire: (id) => expired.push(id),
    now: () => clock,
  });
  const tick = (symbol: string, last: number) =>
    tickHandler?.({
      symbol,
      last,
      open: last,
      high: last,
      low: last,
      changePct: 0,
      quoteVolume: 0,
    });
  return {
    engine,
    fires,
    expired,
    tick,
    tickerSubs: () => tickerSubs,
    klineHandlers,
    advance: (ms: number) => (clock += ms),
    alerts,
  };
}

const cross = (level: number, dir: 'up' | 'down' | 'either' = 'up'): AlertCondition => ({
  kind: 'cross',
  level,
  dir,
});
const candle = (time: number, close: number): Candle => ({
  time,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
});

describe('AlertEngine', () => {
  it('fires a once alert exactly once from the ticker stream and disables it', () => {
    const s = setup([createAlert({ symbol: 'ETHUSDT', condition: cross(100) })]);
    s.engine.sync(null);
    expect(s.tickerSubs()).toEqual([['ETHUSDT']]);
    s.tick('ETHUSDT', 99);
    s.tick('ETHUSDT', 101);
    s.tick('ETHUSDT', 99);
    s.tick('ETHUSDT', 101);
    expect(s.fires).toHaveLength(1);
    expect(s.alerts[0]?.status).toBe('fired');
  });

  it('checks several conditions on closed bars when one of them needs bars, with live prices for a % move', () => {
    const s = setup([
      createAlert({
        symbol: 'X',
        condition: cross(100),
        more: [
          { kind: 'ma-cross', ma: 'sma', fast: 1, slow: 2, dir: 'up' },
          { kind: 'pctmove', pct: 1, minutes: 1, dir: 'up' },
        ],
        timeframe: '1m',
      }),
    ]);
    s.engine.sync(null);
    expect(s.tickerSubs()).toEqual([['X']]);
    s.engine.sync({ symbol: 'X', tf: '1m' });
    const bars = [candle(0, 90)];
    s.engine.chartTick('X', '1m', bars[0]!, true, bars);
    for (const [i, close] of [95, 99, 104].entries()) {
      s.advance(60_000);
      bars.push(candle((i + 1) * 60_000, close));
      s.engine.chartTick('X', '1m', bars.at(-1)!, false, bars);
      expect(s.fires).toHaveLength(0);
      s.engine.chartTick('X', '1m', bars.at(-1)!, true, bars);
    }
    expect(s.fires.map((x) => x.f.text)).toEqual([
      'Price above 100 and SMA 1 above 2 and +1% in 1 min · 1m',
    ]);
  });

  it('takes the next bar as the end of the last one where the exchange does not say it', () => {
    const s = setup([
      createAlert({ symbol: 'X', condition: cross(100), frequency: 'bar-close', timeframe: '1m' }),
    ]);
    s.engine.sync({ symbol: 'X', tf: '1m' });
    const m = 60_000;
    const a = candle(0, 99);
    s.engine.chartTick('X', '1m', a, false, [a]);
    const b = candle(m, 101);
    s.engine.chartTick('X', '1m', b, false, [a, b]);
    expect(s.fires).toHaveLength(0);
    const c = candle(2 * m, 50);
    s.engine.chartTick('X', '1m', c, false, [a, b, c]);
    expect(s.fires).toHaveLength(1);
    // After a break nobody knows how the last bar ended: 50 is not taken.
    const d = candle(9 * m, 150);
    s.engine.chartTick('X', '1m', d, false, [a, b, c, d]);
    const e = candle(10 * m, 50);
    s.engine.chartTick('X', '1m', e, false, [a, b, c, d, e]);
    expect(s.fires).toHaveLength(1);
    const f = candle(11 * m, 150);
    s.engine.chartTick('X', '1m', f, false, [a, b, c, d, e, f]);
    const g = candle(12 * m, 150);
    s.engine.chartTick('X', '1m', g, false, [a, b, c, d, e, f, g]);
    expect(s.fires).toHaveLength(2);
  });

  it('does not subscribe a ticker for the chart symbol and uses the chart feed', () => {
    const s = setup([createAlert({ symbol: 'BTCUSDT', condition: cross(100) })]);
    s.engine.sync({ symbol: 'BTCUSDT', tf: '1m' });
    expect(s.tickerSubs()).toEqual([]);
    s.engine.chartTick('BTCUSDT', '1m', candle(0, 99), false, [candle(0, 99)]);
    s.engine.chartTick('BTCUSDT', '1m', candle(0, 101), false, [candle(0, 101)]);
    expect(s.fires).toHaveLength(1);
  });

  it('every-time alerts re-fire on a new crossing, with a cooldown', () => {
    const s = setup([
      createAlert({ symbol: 'ETHUSDT', condition: cross(100, 'either'), frequency: 'every' }),
    ]);
    s.engine.sync(null);
    s.tick('ETHUSDT', 99);
    s.tick('ETHUSDT', 101);
    s.tick('ETHUSDT', 99); // inside cooldown
    expect(s.fires).toHaveLength(1);
    s.advance(10_000);
    s.tick('ETHUSDT', 101);
    expect(s.fires).toHaveLength(2);
  });

  it('bar-close alerts evaluate closed bars only and ignore replayed bars', () => {
    const s = setup([
      createAlert({
        symbol: 'BTCUSDT',
        condition: cross(100),
        frequency: 'bar-close',
        timeframe: '1m',
      }),
    ]);
    s.engine.sync({ symbol: 'BTCUSDT', tf: '1m' });
    const a = [candle(0, 95)];
    s.engine.chartTick('BTCUSDT', '1m', candle(0, 95), true, a);
    // intrabar spike above does not count
    s.engine.chartTick('BTCUSDT', '1m', candle(60_000, 120), false, [...a, candle(60_000, 120)]);
    expect(s.fires).toHaveLength(0);
    const b = [...a, candle(60_000, 110)];
    s.engine.chartTick('BTCUSDT', '1m', candle(60_000, 110), true, b);
    s.engine.chartTick('BTCUSDT', '1m', candle(60_000, 110), true, b); // reconnect replay
    expect(s.fires).toHaveLength(1);
  });

  it('indicator alerts open one kline feed per symbol/timeframe, not per alert', async () => {
    const cond: AlertCondition = {
      kind: 'indicator',
      indicator: 'rsi',
      params: { length: 14 },
      output: 'rsi',
      op: 'above',
      level: 70,
    };
    const s = setup([
      createAlert({ symbol: 'SOLUSDT', condition: cond, timeframe: '5m' }),
      createAlert({ symbol: 'SOLUSDT', condition: { ...cond, level: 80 }, timeframe: '5m' }),
    ]);
    s.engine.sync(null);
    await vi.waitFor(() => expect(s.klineHandlers).toHaveLength(1));
    s.engine.sync(null);
    expect(s.klineHandlers).toHaveLength(1);
  });

  it('marks expired alerts and never fires them', () => {
    const al = createAlert({ symbol: 'ETHUSDT', condition: cross(100), expiresAt: 500 });
    const s = setup([al]);
    s.engine.sync(null);
    expect(s.expired).toEqual([al.id]);
    expect(s.tickerSubs()).toEqual([]);
  });

  it('switching a symbol between feeds does not fire spuriously', () => {
    const s = setup([createAlert({ symbol: 'BTCUSDT', condition: cross(100) })]);
    s.engine.sync(null);
    s.tick('BTCUSDT', 50);
    s.engine.sync({ symbol: 'BTCUSDT', tf: '1m' });
    s.engine.chartTick('BTCUSDT', '1m', candle(0, 150), false, [candle(0, 150)]);
    expect(s.fires).toHaveLength(0);
  });
});
