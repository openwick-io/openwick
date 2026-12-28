import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKGROUND_KEY, BackgroundStore, type Shell } from './background';

const saved = () => JSON.parse(localStorage.getItem(BACKGROUND_KEY) ?? 'null') as unknown;

function fakeShell(over: Partial<Shell> = {}) {
  let emit: (hidden: boolean) => void = () => {};
  const shell = {
    setBackground: vi.fn(async (_: boolean) => {}),
    notify: vi.fn(async (_t: string, _b: string) => {}),
    onHidden: vi.fn(async (cb: (hidden: boolean) => void) => {
      emit = cb;
    }),
    ...over,
  };
  return { shell, hide: (h: boolean) => emit(h) };
}

beforeEach(() => {
  const m = new Map<string, string>();
  const storage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { localStorage: storage });
});

describe('BackgroundStore', () => {
  it('is off by default and does not touch the shell', () => {
    const { shell } = fakeShell();
    const s = new BackgroundStore(shell);
    expect(s.get()).toEqual({ enabled: false, hidden: false, error: null });
    expect(shell.setBackground).not.toHaveBeenCalled();
  });

  it('does nothing outside the desktop app', async () => {
    const s = new BackgroundStore(null);
    await s.set(true);
    expect(s.supported).toBe(false);
    expect(s.get().enabled).toBe(false);
  });

  it('remembers the switch and sends it to the shell at the next start', async () => {
    await new BackgroundStore(fakeShell().shell).set(true);
    expect(saved()).toEqual({ enabled: true, noticed: false });
    const { shell } = fakeShell();
    const s = new BackgroundStore(shell);
    expect(shell.setBackground).toHaveBeenCalledWith(true);
    expect(s.get().enabled).toBe(true);
  });

  it('switches back off with the reason when there is no tray', async () => {
    const { shell } = fakeShell({ setBackground: () => Promise.reject('no tray') });
    const s = new BackgroundStore(shell);
    await s.set(true);
    expect(s.get()).toEqual({ enabled: false, hidden: false, error: 'no tray' });
    expect(saved()).toBeNull();
  });

  it('keeps the newest choice when requests overlap', async () => {
    const done: (() => void)[] = [];
    const { shell } = fakeShell({ setBackground: () => new Promise<void>((r) => done.push(r)) });
    const s = new BackgroundStore(shell);
    const on = s.set(true);
    const off = s.set(false);
    done[1]?.();
    done[0]?.();
    await Promise.all([on, off]);
    expect(s.get().enabled).toBe(false);
    expect(saved()).toEqual({ enabled: false, noticed: false });
  });

  it('explains once that it keeps running', async () => {
    const { shell, hide } = fakeShell();
    const s = new BackgroundStore(shell);
    await s.set(true);
    hide(true);
    expect(s.get().hidden).toBe(true);
    hide(false);
    hide(true);
    expect(shell.notify).toHaveBeenCalledTimes(1);
    const next = fakeShell();
    new BackgroundStore(next.shell);
    next.hide(true);
    expect(next.shell.notify).not.toHaveBeenCalled();
  });
});
