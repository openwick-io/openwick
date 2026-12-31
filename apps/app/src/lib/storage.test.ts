import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeKeys } from '../state/useStorageNotice';
import { readJson, removeKey, resetStorageState, storageState, writeJson } from './storage';

/** A localStorage with room for `max` characters. */
class FakeStorage {
  map = new Map<string, string>();
  max = 1000;
  get length() {
    return this.map.size;
  }
  key = (i: number) => [...this.map.keys()][i] ?? null;
  getItem = (k: string) => this.map.get(k) ?? null;
  removeItem = (k: string) => void this.map.delete(k);
  setItem = (k: string, v: string) => {
    let used = k.length + v.length;
    for (const [a, b] of this.map) if (a !== k) used += a.length + b.length;
    if (used > this.max) throw new DOMException('full', 'QuotaExceededError');
    this.map.set(k, v);
  };
}

let ls: FakeStorage;
beforeEach(() => {
  ls = new FakeStorage();
  vi.stubGlobal('window', { localStorage: ls });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  resetStorageState();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('storage', () => {
  it('saves and reads', () => {
    expect(readJson('a')).toBeNull();
    expect(writeJson('a', [1])).toBe(true);
    expect(readJson('a')).toEqual([1]);
    expect(storageState()).toEqual({ saving: 'ok', broken: [] });
  });

  it('keeps a copy of data it cannot read before new data is saved', () => {
    ls.map.set('openwick.drawings.binance:BTCUSDT', '[{"id":"d1"');
    expect(readJson('openwick.drawings.binance:BTCUSDT')).toBeNull();
    expect(storageState().broken).toEqual(['openwick.drawings.binance:BTCUSDT']);
    writeJson('openwick.drawings.binance:BTCUSDT', []);
    expect(ls.map.get('openwick.broken.openwick.drawings.binance:BTCUSDT')).toBe('[{"id":"d1"');
    expect(readJson('openwick.drawings.binance:BTCUSDT')).toEqual([]);
  });

  it('does not save over unreadable data when there is no room for the copy', () => {
    const raw = `{"x":"${'y'.repeat(50)}`;
    ls.map.set('k', raw);
    ls.max = 1 + raw.length;
    expect(readJson('k')).toBeNull();
    expect(ls.map.get('k')).toBe(raw);
    expect(writeJson('k', 1)).toBe(false);
    expect(ls.map.get('k')).toBe(raw);
    expect(readJson('k')).toBe(1); // this session works with the new value
  });

  it('keeps what does not fit in memory and saves it when there is room', () => {
    writeJson('big', 'x'.repeat(800));
    expect(writeJson('new', 'y'.repeat(300))).toBe(false);
    expect(storageState().saving).toBe('full');
    expect(readJson('new')).toBe('y'.repeat(300));
    expect(ls.map.has('new')).toBe(false);
    writeJson('new', 'z'.repeat(300)); // the latest value counts
    writeJson('big', 'x');
    expect(storageState().saving).toBe('ok');
    expect(JSON.parse(ls.map.get('new')!)).toBe('z'.repeat(300));
  });

  it('keeps the old saved value until the new one fits', () => {
    writeJson('a', 'old');
    expect(writeJson('a', 'x'.repeat(2000))).toBe(false);
    expect(ls.map.get('a')).toBe('"old"');
    removeKey('a');
    expect(readJson('a')).toBeNull();
    expect(storageState().saving).toBe('ok');
  });

  it('changes nothing when it is all or nothing', () => {
    writeJson('a', 'old');
    expect(writeJson('a', 'x'.repeat(2000), true)).toBe(false);
    expect(readJson('a')).toBe('old');
    expect(storageState().saving).toBe('ok');
  });

  it('removes downloaded symbol lists to make room', () => {
    ls.map.set('openwick.symbols.v4.binance', 'x'.repeat(900));
    expect(writeJson('a', 'y'.repeat(300))).toBe(true);
    expect(storageState().saving).toBe('ok');
    expect(ls.map.has('openwick.symbols.v4.binance')).toBe(false);
  });

  it('works without any storage', () => {
    vi.stubGlobal('window', {
      get localStorage() {
        throw new DOMException('no', 'SecurityError');
      },
    });
    expect(readJson('a')).toBeNull();
    expect(writeJson('a', 1)).toBe(false);
    expect(readJson('a')).toBe(1);
    expect(storageState().saving).toBe('blocked');
    expect(() => removeKey('a')).not.toThrow();
  });
});

it('names what could not be read', () => {
  expect(
    describeKeys(['openwick.drawings.binance:BTCUSDT', 'openwick.drawings.binance:ETHUSDT']),
  ).toBe('drawings');
  expect(describeKeys(['openwick.scripts.v1', 'openwick.alerts.v1', 'x'])).toBe(
    'scripts, alerts and settings',
  );
});
