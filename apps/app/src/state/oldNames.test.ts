import { describe, expect, it } from 'vitest';
import { marketName, newMarketName, renameOldDrawings } from './oldNames';
import { NOTES_KEY } from '../sync/notes';

class Disk {
  map = new Map<string, string>();
  room = Infinity;
  get length() {
    return this.map.size;
  }
  key = (i: number) => [...this.map.keys()][i] ?? null;
  getItem = (k: string) => this.map.get(k) ?? null;
  removeItem = (k: string) => void this.map.delete(k);
  setItem = (k: string, v: string) => {
    const others = [...this.map].filter(([x]) => x !== k);
    if (others.reduce((n, [a, b]) => n + a.length + b.length, k.length + v.length) > this.room)
      throw new Error('full');
    this.map.set(k, v);
  };
}
const P = 'openwick.drawings.';
const run = (d: Disk) => renameOldDrawings(d as unknown as Storage);

describe('older names of drawings', () => {
  it('every market has its exchange', () => {
    expect(newMarketName('BTCUSDT')).toBe('binance:BTCUSDT');
    expect(newMarketName('BTCUSDT.P')).toBe('binance:BTCUSDT.P');
    for (const now of ['binance:BTCUSDT', 'bitget:BTCUSDT', 'csv:my file']) {
      expect(newMarketName(now)).toBeNull();
      expect(marketName(now)).toBe(now);
    }
    expect(newMarketName('not a market!')).toBeNull();
  });

  it('moves the old ones once and touches nothing else', () => {
    const d = new Disk();
    d.map.set(`${P}BTCUSDT`, '[{"id":"a"}]');
    d.map.set(`${P}SOLUSDT`, '{broken');
    d.map.set(`${P}bybit:BTCUSDT`, '[{"id":"b"}]');
    d.map.set('openwick.workspace.v1', '{}');
    run(d);
    const after = new Map(d.map);
    expect([...after].sort()).toEqual([
      [`${P}binance:BTCUSDT`, '[{"id":"a"}]'],
      [`${P}binance:SOLUSDT`, '{broken'],
      [`${P}bybit:BTCUSDT`, '[{"id":"b"}]'],
      ['openwick.workspace.v1', '{}'],
    ]);
    run(d);
    expect(d.map).toEqual(after);
  });

  it('adds what an older version saved in between, and never writes over what is here', () => {
    const d = new Disk();
    d.map.set(`${P}binance:BTCUSDT`, '[{"id":"a","v":2}]');
    d.map.set(`${P}BTCUSDT`, '[{"id":"a","v":1},{"id":"b"}]');
    d.map.set(`${P}binance:ETHUSDT`, '{broken');
    d.map.set(`${P}ETHUSDT`, '[{"id":"c"}]');
    run(d);
    expect(d.map.get(`${P}binance:BTCUSDT`)).toBe('[{"id":"a","v":2},{"id":"b"}]');
    expect(d.map.has(`${P}BTCUSDT`)).toBe(false);
    expect(d.map.get(`${P}binance:ETHUSDT`)).toBe('{broken');
    expect(d.map.get(`${P}ETHUSDT`)).toBe('[{"id":"c"}]');
  });

  it('loses nothing when the storage is full', () => {
    const d = new Disk();
    d.map.set(`${P}BTCUSDT`, '[{"id":"a"}]');
    d.room = `${P}BTCUSDT`.length + 12;
    run(d);
    expect([...d.map]).toEqual([[`${P}BTCUSDT`, '[{"id":"a"}]']]);
    d.room = Infinity;
    run(d);
    expect([...d.map.keys()]).toEqual([`${P}binance:BTCUSDT`]);
  });

  it('takes the times of edits along', () => {
    const d = new Disk();
    const n = {
      mark: 4,
      t: {
        'drawings/BTCUSDT': { a: 5, b: 1 },
        'drawings/binance:BTCUSDT': { b: 3 },
        layout: { x: 1 },
      },
      gone: { 'drawings/ETHUSDT': { z: 2 } },
      far: ['BTCUSDT/a', 'bybit:ETHUSDT/q'],
      paper: { away: null, acts: 0 },
    };
    d.map.set(NOTES_KEY, JSON.stringify(n));
    run(d);
    expect(JSON.parse(d.map.get(NOTES_KEY)!)).toEqual({
      ...n,
      t: { 'drawings/binance:BTCUSDT': { a: 5, b: 3 }, layout: { x: 1 } },
      gone: { 'drawings/binance:ETHUSDT': { z: 2 } },
      far: ['binance:BTCUSDT/a', 'bybit:ETHUSDT/q'],
    });
  });
});
