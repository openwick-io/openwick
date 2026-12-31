import { beforeEach, expect, it, vi } from 'vitest';
import { loadPlatformUrl } from './platform';

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
});

it('a link cannot send the sign-in to another server', () => {
  expect(loadPlatformUrl('?platform=https://evil.example', false)).toBe('https://openwick.io');
  expect(loadPlatformUrl('?platform=http://localhost.evil.example', false)).toBe(
    'https://openwick.io',
  );
  expect(kept.size).toBe(0);
});
it('a server on this computer works, and is remembered', () => {
  expect(loadPlatformUrl('?platform=http://localhost:4390', false)).toBe('http://localhost:4390');
  expect(loadPlatformUrl('', false)).toBe('http://localhost:4390');
});
