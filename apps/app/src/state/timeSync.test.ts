import { describe, expect, it } from 'vitest';
import type { TimeRange } from '@openwick/chart';
import { createTimeSync } from './timeSync';

const chart = (from: number, to: number, clamp = (r: TimeRange) => r) => {
  let view = { from, to };
  return {
    getVisibleTimeRange: () => view,
    setVisibleTimeRange: (r: TimeRange) => void (view = clamp(r)),
    see: () => [view.from, view.to],
  };
};

describe('time sync', () => {
  it('a chart without data neither moves the others nor is moved', () => {
    const s = createTimeSync();
    const [a, empty] = [chart(100, 200), chart(0, 1)];
    s.loaded(a);
    s.enable(true, a);
    s.moved(empty);
    s.enable(true, empty);
    expect(a.see()).toEqual([100, 200]);
    expect(empty.see()).toEqual([0, 1]);
  });

  it('a new chart takes over the range, also when it cannot show all of it', () => {
    const s = createTimeSync();
    const a = chart(100, 200);
    const short = chart(0, 50, (r) => ({ from: Math.max(180, r.from), to: r.to }));
    s.enable(true, null);
    s.loaded(a);
    s.loaded(short);
    expect(short.see()).toEqual([180, 200]);
    expect(a.see()).toEqual([100, 200]);
  });

  it('the others follow the chart that is moved, only while it is on', () => {
    const s = createTimeSync();
    const [a, b] = [chart(0, 10), chart(20, 30)];
    s.loaded(a);
    s.loaded(b);
    s.moved(a);
    expect(b.see()).toEqual([20, 30]);
    s.enable(true, b);
    expect(a.see()).toEqual([20, 30]);
    a.setVisibleTimeRange({ from: 5, to: 6 });
    s.moved(a);
    expect(b.see()).toEqual([5, 6]);
  });

  it('new bars move the others only from the chart that leads', () => {
    const s = createTimeSync();
    const [a, b] = [chart(0, 10), chart(0, 10)];
    s.loaded(a);
    s.loaded(b);
    s.enable(true, a);
    b.setVisibleTimeRange({ from: 1, to: 11 });
    s.followed(b);
    expect(a.see()).toEqual([0, 10]);
    a.setVisibleTimeRange({ from: 2, to: 12 });
    s.followed(a);
    expect(b.see()).toEqual([2, 12]);
  });

  it('a leading chart that loads another market comes back to the range of the others', () => {
    const s = createTimeSync();
    const [a, b] = [chart(40, 50), chart(0, 10)];
    s.loaded(a);
    s.loaded(b);
    s.enable(true, a);
    s.unloaded(a);
    a.setVisibleTimeRange({ from: 90, to: 99 }); // fits its new data
    s.loaded(a);
    expect(a.see()).toEqual([40, 50]);
    expect(b.see()).toEqual([40, 50]);
  });
});
