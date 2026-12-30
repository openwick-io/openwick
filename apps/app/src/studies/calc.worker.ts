/// <reference lib="webworker" />
// Calculates the indicators of long histories next to the page, so that a live price never waits for them.
import { getIndicator } from '@openwick/indicators';
import type { Candle } from '@openwick/chart';
import type { CalcReply, CalcRequest } from './calc';

const charts = new Map<number, Candle[]>();

self.onmessage = (e: MessageEvent<CalcRequest>) => {
  const { chart, seq, from, bars, jobs } = e.data;
  const list = charts.get(chart) ?? [];
  charts.set(chart, list);
  list.length = from;
  const [time, open, high, low, close, volume] = bars;
  for (let i = 0; i < time.length; i++)
    list.push({
      time: time[i] as number,
      open: open[i] as number,
      high: high[i] as number,
      low: low[i] as number,
      close: close[i] as number,
      volume: volume[i] as number,
    });
  const values: CalcReply['values'] = {};
  const buffers = new Set<ArrayBuffer>();
  for (const j of jobs) {
    const out = getIndicator(j.type)?.compute(list, j.params);
    if (!out) continue;
    values[j.id] = out;
    for (const v of Object.values(out)) buffers.add(v.buffer as ArrayBuffer);
  }
  self.postMessage({ chart, seq, values } satisfies CalcReply, [...buffers]);
};
