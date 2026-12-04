import { beforeEach, describe, expect, it } from 'vitest';
import { clearConnection, isValidToken, loadConnection, saveConnection } from './storage';

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe('market storage', () => {
  beforeEach(() => {
    (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  });
  it('validates tokens', () => {
    expect(isValidToken('owk_abcDEF12_-')).toBe(true);
    expect(isValidToken('owk_short')).toBe(false);
    expect(isValidToken('abc_abcdefghij')).toBe(false);
  });
  it('round-trips and clears', () => {
    expect(loadConnection()).toBeNull();
    saveConnection({ siteUrl: 'https://openwick.io', token: 'owk_abcdefgh1234' });
    expect(loadConnection()).toEqual({ siteUrl: 'https://openwick.io', token: 'owk_abcdefgh1234' });
    clearConnection();
    expect(loadConnection()).toBeNull();
  });
  it('survives missing or broken storage', () => {
    localStorage.setItem('openwick.market.connection', '{bad');
    expect(loadConnection()).toBeNull();
    delete (globalThis as { localStorage?: unknown }).localStorage;
    expect(loadConnection()).toBeNull();
    expect(() => saveConnection({ siteUrl: 'x', token: 'owk_abcdefgh1' })).not.toThrow();
    expect(() => clearConnection()).not.toThrow();
  });
});
