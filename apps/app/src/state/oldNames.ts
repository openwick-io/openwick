import type { Drawing } from '@openwick/chart';
import { normalizeSymbolId } from '../data';
import { NOTES_KEY, type Notes } from '../sync/notes';
import { DRAWINGS_PREFIX } from './workspace';

/** Before 0.9 the drawings of Binance markets were saved as `BTCUSDT`. Now every market has its exchange: `binance:BTCUSDT`. */
export function newMarketName(old: string): string | null {
  return old.includes(':') ? null : normalizeSymbolId(old);
}
/** The name as it is today, whatever it was saved as. */
export const marketName = (name: string): string => newMarketName(name) ?? name;

const read = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null') as unknown;
  } catch {
    return undefined;
  }
};

/** Runs once at the start, before anything reads the drawings. Does nothing when there is nothing old. */
export function renameOldDrawings(ls: Storage): void {
  const old = Array.from({ length: ls.length }, (_, i) => ls.key(i) ?? '')
    .filter((k) => k.startsWith(DRAWINGS_PREFIX))
    .flatMap((key) => {
      const name = newMarketName(key.slice(DRAWINGS_PREFIX.length));
      return name ? [{ key, to: DRAWINGS_PREFIX + name }] : [];
    });
  if (!renameNotes(ls)) return; // no room: everything stays as it is until the next start
  for (const { key, to } of old) {
    const text = ls.getItem(key) as string;
    let next = text;
    const now = ls.getItem(to);
    if (now !== null) {
      // An older version of the app was used again meanwhile: what it added comes along.
      const [here, more] = [read(now), read(text)];
      if (!Array.isArray(here) || !Array.isArray(more)) continue;
      const ids = new Set((here as Drawing[]).map((d) => d?.id));
      next = JSON.stringify([...here, ...(more as Drawing[]).filter((d) => !ids.has(d?.id))]);
    }
    // Removed first, so that it also works when the storage is full.
    ls.removeItem(key);
    try {
      ls.setItem(to, next);
    } catch {
      ls.setItem(key, text);
    }
  }
}

/** When which drawing was changed or deleted here (sync). */
function renameNotes(ls: Storage): boolean {
  const n = read(ls.getItem(NOTES_KEY)) as Notes | null | undefined;
  if (!n) return true;
  const rec = (k: string) =>
    k.startsWith('drawings/') ? `drawings/${marketName(k.slice('drawings/'.length))}` : k;
  const renamed = (all: Record<string, Record<string, number>> = {}) => {
    const out: typeof all = {};
    for (const [k, times] of Object.entries(all)) {
      const to = (out[rec(k)] ??= {});
      for (const [id, t] of Object.entries(times)) to[id] = Math.max(t, to[id] ?? 0);
    }
    return out;
  };
  const far = (n.far ?? []).map((x) => {
    const i = x.indexOf('/');
    return i < 0 ? x : marketName(x.slice(0, i)) + x.slice(i);
  });
  const next = JSON.stringify({ ...n, t: renamed(n.t), gone: renamed(n.gone), far });
  if (next === JSON.stringify(n)) return true;
  try {
    ls.setItem(NOTES_KEY, next);
    return true;
  } catch {
    return false;
  }
}
