import { afterEach, describe, expect, it, vi } from 'vitest';
import { getIndicator } from '@openwick/indicators';
import type { Candle } from '@openwick/chart';
import { IndicatorCalc, type CalcReply, type CalcRequest } from './calc';
import { buildIndicatorStudy, type IndicatorCache } from './build';

const bar = (i: number, close = 100 + Math.sin(i / 9) * 5): Candle => ({
  time: i * 1000,
  open: close,
  high: close + 1,
  low: close - 1,
  close,
  volume: i,
});
const bars = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => bar(a + i));
const job = { id: 'e', type: 'ema', params: { length: 5, source: 'close' } };

/** The real worker with a page of its own. */
async function worker() {
  vi.resetModules();
  const scope = { onmessage: null as unknown, postMessage: vi.fn() };
  vi.stubGlobal('self', scope);
  await import('./calc.worker');
  const run = scope.onmessage as (e: { data: CalcRequest }) => void;
  return { run, replies: scope.postMessage.mock.calls as unknown as [CalcReply][] };
}

afterEach(() => vi.unstubAllGlobals());

describe('indicators on another thread', () => {
  it('are the same as in place, whatever was sent before', async () => {
    const w = await worker();
    const sizes: number[] = [];
    const calc = new IndicatorCalc(
      0,
      () => {},
      () => ({
        postMessage: (m: CalcRequest) => {
          sizes.push(m.bars[0].length);
          w.run({ data: structuredClone(m) });
        },
        terminate: () => {},
      }),
    );
    let got: CalcReply['values'] = {};
    const run = (base: object, candles: Candle[]) => {
      calc.request({ base, candles, jobs: [job], done: (v) => (got = v) });
      calc.reply(w.replies.at(-1)![0]);
      const want = getIndicator('ema')!.compute(candles, job.params);
      expect(Array.from(got.e!.ema!)).toEqual(Array.from(want.ema!));
    };
    const live = bars(100, 400);
    run(live, live);
    live[299] = bar(399, 150); // the newest bar moved
    live.push(bar(400));
    run(live, live);
    run(live, live.slice(0, 50)); // replay
    run(live, live.slice(0, 52));
    const longer = bars(0, 100).concat(live);
    run(longer, longer);
    expect(sizes).toEqual([300, 2, 1, 3, 401]);
  });

  it('only calculates the latest of what came meanwhile', () => {
    const sent: CalcRequest[] = [];
    const calc = new IndicatorCalc(
      1,
      () => {},
      () => ({
        postMessage: (m: CalcRequest) => void sent.push(m),
        terminate: () => {},
      }),
    );
    const done: string[] = [];
    const list = bars(0, 10);
    const ask = (n: string) =>
      calc.request({ base: list, candles: list, jobs: [], done: () => done.push(n) });
    ['a', 'b', 'c'].forEach(ask);
    expect(sent).toHaveLength(1);
    calc.reply({ chart: 1, seq: sent[0]!.seq, values: {} });
    expect(sent).toHaveLength(2);
    calc.forget(); // another symbol
    calc.reply({ chart: 1, seq: sent[1]!.seq, values: {} });
    expect(done).toEqual(['a']);
  });
});

describe('a study that is still being calculated', () => {
  const cfg = { ...job, colors: {}, visible: true } as Parameters<typeof buildIndicatorStudy>[0];
  it('keeps its values on their bars, and never shows those of another market', () => {
    const cache: IndicatorCache = new Map();
    const now = bars(100, 120);
    const before = buildIndicatorStudy(cfg, now, cache, '1', 'btc')!.outputs[0]!.values;
    const later = vi.fn();
    const longer = bars(70, 120);
    const after = buildIndicatorStudy(cfg, longer, cache, '2', 'btc', later)!.outputs[0]!.values;
    expect(later).toHaveBeenCalledOnce();
    expect(after).toHaveLength(50);
    expect(after[29]).toBeNaN();
    expect(Array.from(after).slice(30)).toEqual(Array.from(before));
    const other = buildIndicatorStudy(cfg, longer, cache, '3', 'eth', later)!.outputs[0]!.values;
    expect(Array.from(other).every(Number.isNaN)).toBe(true);
  });
});
