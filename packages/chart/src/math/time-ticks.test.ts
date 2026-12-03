import { describe, expect, it } from 'vitest';
import { formatCrosshairTime, pickTimeStep, timeTicks } from './time-ticks';

const H = 3_600_000;
const D = 24 * H;

describe('timeTicks', () => {
  it('aligns hourly ticks to UTC and labels them HH:MM', () => {
    const from = Date.UTC(2026, 0, 1, 10, 20);
    const to = Date.UTC(2026, 0, 1, 15, 40);
    const ticks = timeTicks(from, to, 6);
    expect(ticks.map((t) => t.label)).toEqual(['11:00', '12:00', '13:00', '14:00', '15:00']);
    for (const t of ticks) expect(t.value % H).toBe(0);
  });
  it('marks midnight as a major date tick on intraday axes', () => {
    const from = Date.UTC(2026, 0, 1, 18);
    const to = Date.UTC(2026, 0, 2, 6);
    const ticks = timeTicks(from, to, 6);
    const mid = ticks.find((t) => t.value === Date.UTC(2026, 0, 2));
    expect(mid).toMatchObject({ label: '2', major: true });
  });
  it('uses calendar months for long spans', () => {
    const from = Date.UTC(2026, 0, 15);
    const to = Date.UTC(2026, 11, 15);
    const ticks = timeTicks(from, to, 6);
    expect(ticks.every((t) => new Date(t.value).getUTCDate() === 1)).toBe(true);
    expect(ticks.length).toBeLessThanOrEqual(7);
    expect(ticks.length).toBeGreaterThan(1);
  });
  it('never exceeds the requested density by much and stays in range', () => {
    for (const span of [5 * 60_000, 3 * H, 5 * D, 400 * D, 4000 * D]) {
      const from = Date.UTC(2020, 3, 7, 3, 3);
      const ticks = timeTicks(from, from + span, 6);
      expect(ticks.length).toBeLessThanOrEqual(8);
      for (const t of ticks) {
        expect(t.value).toBeGreaterThanOrEqual(from);
        expect(t.value).toBeLessThanOrEqual(from + span);
      }
    }
  });
  it('is ascending and empty for an empty range', () => {
    expect(timeTicks(10, 10)).toEqual([]);
    const t = timeTicks(0, 30 * D, 6).map((x) => x.value);
    expect([...t].sort((a, b) => a - b)).toEqual(t);
  });
});

describe('pickTimeStep / formatCrosshairTime', () => {
  it('picks coarser steps as span grows', () => {
    expect(pickTimeStep(10 * 60_000, 6)).toEqual({ ms: 2 * 60_000 });
    expect(pickTimeStep(100 * D, 6)).toEqual({ months: 1 });
  });
  it('formats crosshair time in UTC', () => {
    const t = Date.UTC(2026, 11, 3, 14, 5);
    expect(formatCrosshairTime(t, 60_000)).toBe('2026-12-03 14:05');
    expect(formatCrosshairTime(t, D)).toBe('2026-12-03');
  });
});
