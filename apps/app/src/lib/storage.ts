import { useSyncExternalStore } from 'react';

/**
 * What the app keeps on this device (localStorage). Nothing here throws, and nothing gets lost quietly:
 * - Data that cannot be read is set aside under `openwick.broken.<key>` before anything can be saved over it.
 * - What does not fit is kept in memory, read back from there and saved as soon as there is room again.
 * `useStorageState` tells the user about both (state/useStorageNotice.ts).
 */
export interface StorageState {
  /** `full`: changes wait in memory. `blocked`: the browser does not let this page save anything. */
  saving: 'ok' | 'full' | 'blocked';
  /** Keys whose data could not be read in this session. */
  broken: readonly string[];
}

const BROKEN_PREFIX = 'openwick.broken.';
/** Lists the app downloads again when they are missing: they make room for the user's own data. */
const CACHE_PREFIX = 'openwick.symbols.';

let state: StorageState = { saving: 'ok', broken: [] };
/** Latest value of every key that could not be saved, as JSON. */
const waiting = new Map<string, string>();
/** Unreadable data that could not be set aside: it must not be overwritten. */
const held = new Set<string>();
const listeners = new Set<() => void>();

function setState(next: Partial<StorageState>): void {
  const s = { ...state, ...next };
  if (s.saving === state.saving && s.broken === state.broken) return;
  state = s;
  // Not at once: data is also read while React renders.
  queueMicrotask(() => listeners.forEach((l) => l()));
}

/** Removes the downloaded lists. False when there were none. */
function dropCaches(ls: Storage): boolean {
  const keys = Array.from({ length: ls.length }, (_, i) => ls.key(i)).filter(
    (k): k is string => !!k?.startsWith(CACHE_PREFIX),
  );
  keys.forEach((k) => ls.removeItem(k));
  return keys.length > 0;
}

function trySave(key: string, text: string): 'ok' | 'full' | 'blocked' {
  if (held.has(key)) return 'full';
  let ls: Storage;
  try {
    ls = window.localStorage;
  } catch {
    return 'blocked';
  }
  try {
    ls.setItem(key, text);
    return 'ok';
  } catch {
    try {
      if (dropCaches(ls)) {
        ls.setItem(key, text);
        return 'ok';
      }
    } catch {
      /* still no room */
    }
    return 'full';
  }
}

function setAside(key: string, text: string): void {
  const ls = window.localStorage;
  try {
    // Removed first, so that it also works when the storage is full.
    ls.removeItem(key);
    ls.setItem(BROKEN_PREFIX + key, text);
  } catch {
    held.add(key);
    try {
      ls.setItem(key, text);
    } catch {
      /* it did fit a moment ago */
    }
  }
  console.warn(`[storage] ${key} could not be read; a copy was kept`);
  setState({ broken: [...state.broken.filter((k) => k !== key), key] });
}

/** The saved value; null when there is none or it cannot be read. */
export function readJson<T>(key: string): T | null {
  let raw = waiting.get(key) ?? null;
  try {
    raw ??= window.localStorage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (!held.has(key)) setAside(key, raw);
    return null;
  }
}

/** False when it could not be saved. It then waits in memory for room, or with `orNothing` nothing changes at all. */
export function writeJson(key: string, value: unknown, orNothing = false): boolean {
  const text = JSON.stringify(value);
  const result = trySave(key, text);
  if (result === 'ok') {
    waiting.delete(key);
    saveWaiting();
    return true;
  }
  if (orNothing) return false;
  waiting.set(key, text);
  setState({ saving: result });
  return false;
}

/** Keys of saved values that start with `prefix`, also of those that wait for room. */
export function keysWith(prefix: string): string[] {
  const keys = new Set([...waiting.keys()].filter((k) => k.startsWith(prefix)));
  try {
    const ls = window.localStorage;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k?.startsWith(prefix)) keys.add(k);
    }
  } catch {
    /* blocked */
  }
  return [...keys];
}

export function removeKey(key: string): void {
  waiting.delete(key);
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  saveWaiting();
}

function saveWaiting(): void {
  for (const [key, text] of waiting) if (trySave(key, text) === 'ok') waiting.delete(key);
  if (!waiting.size) setState({ saving: 'ok' });
}

export const storageState = (): StorageState => state;

export function useStorageState(): StorageState {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, storageState);
}

/** Test helper: a fresh start of the app. */
export function resetStorageState(): void {
  waiting.clear();
  held.clear();
  state = { saving: 'ok', broken: [] };
}
