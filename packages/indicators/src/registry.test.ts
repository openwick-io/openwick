import { describe, expect, it } from 'vitest';
import { INDICATORS, defaultParams, getIndicator, sanitizeParams, studyTitle } from './registry';
import type { BarLike } from './source';

function bars(n: number): BarLike[] {
  const out: BarLike[] = [];
  let p = 100;
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = Math.max(1, o * (1 + (rnd() - 0.5) * 0.02));
    out.push({
      time: i * 3_600_000,
      open: o,
      high: Math.max(o, c) * 1.003,
      low: Math.min(o, c) * 0.997,
      close: c,
      volume: 10 + rnd() * 90,
    });
    p = c;
  }
  return out;
}

describe('registry', () => {
  it('has unique ids and the expected set', () => {
    const ids = INDICATORS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual(
      [
        'atr',
        'bb',
        'ema',
        'macd',
        'obv',
        'rsi',
        'sma',
        'stoch',
        'volma',
        'vpvr',
        'vwap',
        'wma',
      ].sort(),
    );
    expect(getIndicator('rsi')?.shortName).toBe('RSI');
    expect(getIndicator('nope')).toBeUndefined();
  });

  it('every indicator computes all outputs with length N', () => {
    const b = bars(300);
    for (const def of INDICATORS) {
      const out = def.compute(b, defaultParams(def));
      expect(Object.keys(out).sort()).toEqual(def.outputs.map((o) => o.key).sort());
      for (const o of def.outputs) {
        const s = out[o.key] as Float64Array;
        expect(s.length).toBe(300);
        expect(Number.isFinite(s[299])).toBe(true);
      }
    }
  });

  it('handles empty input', () => {
    for (const def of INDICATORS) {
      const out = def.compute([], defaultParams(def));
      for (const o of def.outputs) expect(out[o.key]?.length).toBe(0);
    }
  });

  it('sanitizeParams clamps, rounds and falls back', () => {
    const sma = getIndicator('sma')!;
    expect(sanitizeParams(sma, undefined)).toEqual({ length: 20, source: 'close' });
    expect(sanitizeParams(sma, { length: 0, source: 'hl2', junk: 5 })).toEqual({
      length: 1,
      source: 'hl2',
    });
    expect(sanitizeParams(sma, { length: 12.6, source: 'nope' })).toEqual({
      length: 13,
      source: 'close',
    });
    expect(sanitizeParams(sma, { length: 99999 }).length).toBe(500);
    expect(sanitizeParams(sma, { length: '30' }).length).toBe(30);
    expect(sanitizeParams(sma, { length: 'abc' }).length).toBe(20);
    const bb = getIndicator('bb')!;
    expect(sanitizeParams(bb, { mult: 2.5 }).mult).toBe(2.5);
  });

  it('studyTitle', () => {
    const t = (id: string) => {
      const d = getIndicator(id)!;
      return studyTitle(d, defaultParams(d));
    };
    expect(t('sma')).toBe('SMA 20 close');
    expect(t('bb')).toBe('BB 20 2 close');
    expect(t('macd')).toBe('MACD 12 26 9 close');
    expect(t('rsi')).toBe('RSI 14 close');
    expect(t('vwap')).toBe('VWAP');
    expect(t('volma')).toBe('Vol MA 20');
  });

  it('computes all indicators on 10k bars quickly', () => {
    const b = bars(10_000);
    const t0 = performance.now();
    for (const def of INDICATORS) def.compute(b, defaultParams(def));
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
