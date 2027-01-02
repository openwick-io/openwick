import { describe, expect, it } from 'vitest';
import { AlertStore, createAlert, sanitizeState } from './store';

describe('alert store', () => {
  it('persists and reloads', () => {
    let saved: unknown = null;
    const io = { load: () => saved, save: (v: unknown) => (saved = v) };
    const s = new AlertStore(io);
    const a = createAlert({ symbol: 'BTCUSDT', condition: { kind: 'cross', level: 5, dir: 'up' } });
    s.add(a);
    s.update(a.id, { status: 'paused' });
    s.pushFire({
      id: 'f',
      alertId: a.id,
      symbol: 'BTCUSDT',
      time: 1,
      price: 5,
      text: 't',
      message: '',
    });
    const again = new AlertStore(io);
    expect(again.get().alerts[0]?.status).toBe('paused');
    expect(again.get().history).toHaveLength(1);
    again.remove(a.id);
    expect(again.get().alerts).toHaveLength(0);
  });

  it('keeps several conditions, and drops the alert when one of them is not valid', () => {
    const cross = (dir: string) => ({ kind: 'cross', level: 5, dir });
    const load = (condition: unknown, more: unknown) =>
      sanitizeState({ alerts: [{ id: 'a', symbol: 'binance:X', condition, more }] }).alerts;
    expect(load(cross('up'), [cross('down')])[0]?.more).toEqual([cross('down')]);
    expect(load(cross('either'), undefined)[0]).not.toHaveProperty('more');
    expect(load(cross('up'), [{ kind: 'new' }])).toEqual([]);
    expect(load(cross('up'), 'x')).toEqual([]);
    expect(load(cross('either'), [cross('up')])).toEqual([]);
    expect(load(cross('up'), Array(5).fill(cross('up')))).toEqual([]);
  });
  it('drops junk and fixes bad fields', () => {
    const st = sanitizeState({
      alerts: [
        { id: 'x', symbol: 'btcusdt', condition: { kind: 'cross', level: 'nope' } },
        {
          id: 'y',
          symbol: 'btcusdt',
          condition: { kind: 'cross', level: 3, dir: 'sideways' },
          frequency: 'weird',
          timeframe: '9z',
        },
        null,
        { id: 'z', symbol: 'ETHUSDT', condition: { kind: 'range', low: 5, high: 1 } },
      ],
      history: [{ id: 'h' }],
    });
    expect(st.alerts).toHaveLength(1);
    expect(st.alerts[0]).toMatchObject({
      symbol: 'binance:BTCUSDT',
      frequency: 'once',
      timeframe: '1m',
    });
    expect(st.alerts[0]?.condition).toMatchObject({ dir: 'either' });
    expect(st.history).toEqual([]);
    expect(sanitizeState('garbage')).toEqual({ alerts: [], history: [] });
  });
});
