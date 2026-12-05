import { describe, expect, it } from 'vitest';
import type { Candle } from '@openwick/chart';
import { ReplayEngine, advance, indexAtTime } from './engine';

const mk = (n: number): Candle[] =>
  Array.from({ length: n }, (_, i) => ({
    time: 1000 + i * 60,
    open: i,
    high: i + 1,
    low: i - 1,
    close: i + 0.5,
    volume: 1,
  }));

describe('indexAtTime', () => {
  const c = mk(5);
  it('finds the containing bar and clamps', () => {
    expect(indexAtTime(c, 1000)).toBe(0);
    expect(indexAtTime(c, 1000 + 60 * 2 + 30)).toBe(2);
    expect(indexAtTime(c, 0)).toBe(0);
    expect(indexAtTime(c, 1e9)).toBe(4);
    expect(indexAtTime([], 5)).toBe(-1);
  });
});

describe('advance', () => {
  it('carries the remainder', () => {
    let r = advance(0, 300, 2);
    expect(r.bars).toBe(0);
    r = advance(r.acc, 300, 2);
    expect(r.bars).toBe(1);
    expect(r.acc).toBeCloseTo(0.2);
  });
  it('does nothing in manual mode', () => {
    expect(advance(0, 5000, 0).bars).toBe(0);
  });
});

describe('ReplayEngine', () => {
  it('never exposes candles after the cursor', () => {
    const e = new ReplayEngine(mk(10), 3);
    expect(e.visible()).toHaveLength(4);
    expect(e.visible().at(-1)!.time).toBe(1000 + 3 * 60);
    expect(e.cutoffTime()).toBe(1000 + 3 * 60);
    e.step(2);
    expect(e.visible()).toHaveLength(6);
    e.step(-100);
    expect(e.view().cursor).toBe(0);
    expect(e.visible()).toHaveLength(1);
  });
  it('keeps the same slice until the cursor moves', () => {
    const e = new ReplayEngine(mk(10), 3);
    expect(e.visible()).toBe(e.visible());
  });
  it('plays by tick and stops at the end', () => {
    const e = new ReplayEngine(mk(6), 2, 10);
    e.play();
    expect(e.view().playing).toBe(true);
    e.tick(100);
    expect(e.view().cursor).toBe(3);
    e.tick(1000);
    expect(e.view().cursor).toBe(5);
    expect(e.view().playing).toBe(false);
    expect(e.view().atEnd).toBe(true);
  });
  it('does not tick while paused', () => {
    const e = new ReplayEngine(mk(6), 2, 10);
    e.tick(1000);
    expect(e.view().cursor).toBe(2);
    e.play();
    e.pause();
    e.tick(1000);
    expect(e.view().cursor).toBe(2);
  });
  it('bar-by-bar mode: play steps one bar and does not run', () => {
    const e = new ReplayEngine(mk(6), 0, 0);
    e.play();
    expect(e.view().cursor).toBe(1);
    expect(e.view().playing).toBe(false);
  });
  it('seeks by time and jumps to realtime', () => {
    const e = new ReplayEngine(mk(10), 0);
    e.seekTime(1000 + 60 * 4 + 1);
    expect(e.view().cursor).toBe(4);
    e.toEnd();
    expect(e.view().cursor).toBe(9);
  });
  it('notifies subscribers', () => {
    const e = new ReplayEngine(mk(10), 0);
    const seen: number[] = [];
    e.subscribe((v) => seen.push(v.cursor));
    e.step();
    e.step();
    expect(seen).toEqual([1, 2]);
  });
  it('handles empty data', () => {
    const e = new ReplayEngine([], undefined);
    expect(e.view().cursor).toBe(-1);
    expect(e.visible()).toEqual([]);
    expect(e.cutoffTime()).toBeNull();
  });
});
