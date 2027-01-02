import { describe, expect, it } from 'vitest';
import type { Candle } from '../types';
import { volumeProfile } from './volume-profile';

const c = (low: number, high: number, volume: number, up = true): Candle => ({
  time: 0,
  open: up ? low : high,
  close: up ? high : low,
  low,
  high,
  volume,
});
const of = (list: Candle[], rows: number, share?: number) =>
  volumeProfile(list, { start: 0, end: list.length }, rows, share)!;

describe('volumeProfile', () => {
  it('spreads the volume of a candle from its low to its high', () => {
    const p = of([c(0, 10, 100), c(2, 7, 50, false)], 10);
    expect([...p.up]).toEqual(Array(10).fill(10));
    expect([...p.down].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([
      0, 0, 10, 10, 10, 10, 10, 0, 0, 0,
    ]);
    expect(p.max).toBeCloseTo(20);
  });
  it('loses nothing, whatever the candles look like', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const list = Array.from({ length: 500 }, () => {
      const low = 100 + rnd() * 50;
      return c(low, low + rnd() * rnd() * 30, rnd() * 10, rnd() > 0.5);
    });
    const p = of(list, 24);
    const sum = [...p.up, ...p.down].reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(
      list.reduce((a, b) => a + b.volume, 0),
      6,
    );
    expect(Math.min(...p.up, ...p.down)).toBeGreaterThan(-1e-9);
  });
  it('finds the point of control and the value area around it', () => {
    const p = of([c(0, 1, 5), c(1.1, 1.9, 10), c(2.1, 2.9, 60), c(3.1, 3.9, 20), c(4, 5, 5)], 5);
    expect([p.poc, p.from, p.to]).toEqual([2, 2, 3]);
    expect(of([c(0, 1, 5), c(4, 5, 5)], 5, 1)).toMatchObject({ from: 0, to: 4 });
  });
  it('handles one price, no volume and nothing at all', () => {
    expect(of([c(5, 5, 3)], 4).up.reduce((a, b) => a + b)).toBe(3);
    expect(of([c(5, 6, 0)], 4)).toBeNull();
    expect(volumeProfile([], { start: 0, end: 0 }, 4)).toBeNull();
  });
});
