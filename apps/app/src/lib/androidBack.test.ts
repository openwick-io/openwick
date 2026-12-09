import { afterEach, describe, expect, it, vi } from 'vitest';
import { backAction, isAndroidApp } from './androidBack';

describe('backAction', () => {
  it('a second back press while the exit question is open closes the app', () => {
    expect(backAction({ dialogOpen: true, canGoBack: true })).toBe('exit');
    expect(backAction({ dialogOpen: true, canGoBack: false })).toBe('exit');
  });
  it('navigates back inside the app while there is history', () => {
    expect(backAction({ dialogOpen: false, canGoBack: true })).toBe('history');
  });
  it('asks before leaving when nothing is left to go back to', () => {
    expect(backAction({ dialogOpen: false, canGoBack: false })).toBe('confirm');
  });
});

describe('isAndroidApp', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('is false in a plain browser, even on Android', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile' });
    expect(isAndroidApp()).toBe(false);
  });
  it('is true in the Tauri app on Android only', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile' });
    expect(isAndroidApp()).toBe(true);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' });
    expect(isAndroidApp()).toBe(false);
  });
});
