import { describe, expect, it } from 'vitest';
import type { Candle } from '@openwick/chart';
import { MAX_BARS, MockRuntime, buildRunInput, emptyResult } from './runtime';
import { buildScriptStudies, scriptMarkers } from '../studies/build';
import type { ScriptStudyConfig } from '../state/workspace';
import { sanitizeScriptStudies } from '../state/workspace';

const candles = (n: number): Candle[] =>
  Array.from({ length: n }, (_, i) => ({
    time: 1_700_000_000_000 + i * 3_600_000,
    open: i,
    high: i + 2,
    low: i - 1,
    close: i + 1,
    volume: 10,
  }));

describe('buildRunInput', () => {
  it('maps candles to engine bars and caps the window at the newest 5000', () => {
    const c = candles(MAX_BARS + 250);
    const input = buildRunInput(c, {
      symbol: 'BTCUSDT',
      interval: '1h',
      kind: 'strategy',
      params: { a: 1 },
    });
    expect(input.bars).toHaveLength(MAX_BARS);
    expect(input.bars[0]).toEqual({ t: c[250]!.time, o: 250, h: 252, l: 249, c: 251, v: 10 });
    expect(input.bars.at(-1)!.t).toBe(c.at(-1)!.time);
    expect([input.symbol, input.interval, input.kind, input.params]).toEqual([
      'BTCUSDT',
      '1h',
      'strategy',
      { a: 1 },
    ]);
  });
});

describe('MockRuntime', () => {
  it('records calls, answers with the handler result and honours abort', async () => {
    const rt = new MockRuntime((_s, input) => ({
      ...emptyResult(input.bars.length),
      logs: ['hi'],
    }));
    const input = buildRunInput(candles(5), {
      symbol: 'X',
      interval: '1h',
      kind: 'indicator',
      params: {},
    });
    const r = await rt.run('plot("a", close)', input);
    expect(r.bars).toBe(5);
    expect(r.logs).toEqual(['hi']);
    expect(rt.calls).toHaveLength(1);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(rt.run('x', input, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('script results on the chart', () => {
  const cfg: ScriptStudyConfig = {
    id: 'sc-1',
    scriptId: 'lib:ema-cross',
    name: 'EMA Cross',
    kind: 'strategy',
    version: '1.0.0',
    source: '',
    schema: [],
    params: {},
    visible: true,
  };
  const c = candles(4);
  const rr = {
    ...emptyResult(4),
    plots: [
      {
        name: 'Fast',
        pane: 'price' as const,
        color: '#4f8cff',
        points: [
          [c[1]!.time, 5],
          [c[2]!.time, null],
        ] as [number, number | null][],
      },
      {
        name: 'RSI',
        pane: 'new' as const,
        color: '#a78bfa',
        points: [[c[3]!.time, 61]] as [number, number | null][],
      },
    ],
    hlines: [{ name: 'OB', value: 70, pane: 'new' as const, color: '#f00' }],
    signals: [
      {
        bar_time: c[1]!.time,
        side: 'buy' as const,
        price: 2,
        stop_loss: 1,
        take_profit: null,
        note: 'up',
      },
      {
        bar_time: c[3]!.time,
        side: 'close' as const,
        price: 4,
        stop_loss: null,
        take_profit: null,
        note: '',
      },
    ],
  };

  it('puts price plots on the price pane and pane:"new" plots in their own pane', () => {
    const s = buildScriptStudies(cfg, rr, c);
    expect(s.map((x) => [x.id, x.pane])).toEqual([
      ['sc:sc-1:price', 'price'],
      ['sc:sc-1:new', 'own'],
    ]);
    expect(Array.from(s[0]!.outputs[0]!.values)).toEqual([NaN, 5, NaN, NaN]);
    expect(s[1]!.spec.hlines).toHaveLength(1);
    expect(s.every((x) => x.scriptId === 'sc-1')).toBe(true);
  });

  it('keeps a removable legend row while nothing is drawn', () => {
    const s = buildScriptStudies(cfg, null, c, ' (error)');
    expect(s).toHaveLength(1);
    expect(s[0]!.title).toBe('EMA Cross (error)');
  });

  it('maps strategy signals to chart markers', () => {
    const m = scriptMarkers(cfg, rr);
    expect(m.map((x) => [x.side, x.price, x.stop])).toEqual([
      ['buy', 2, 1],
      ['close', 4, null],
    ]);
    expect(m[0]!.label).toBe('EMA Cross');
  });

  it('persists script studies in the workspace and validates them on load', () => {
    const back = sanitizeScriptStudies(
      JSON.parse(
        JSON.stringify([
          { ...cfg, schema: [{ name: 'fast', default: 12, type: 'int' }], params: { fast: 'bad' } },
          { id: 1 },
        ]),
      ),
    );
    expect(back).toHaveLength(1);
    expect(back[0]!.params).toEqual({ fast: 12 });
  });
});
