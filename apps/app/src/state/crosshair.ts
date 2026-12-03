import { useSyncExternalStore } from 'react';
import type { CrosshairInfo } from '@openwick/chart';

/** Tiny external store so only the legend/data window re-render on pointer moves. */
let current: CrosshairInfo = { index: null, time: null, value: null, paneId: null };
const subs = new Set<() => void>();

export function setCrosshair(info: CrosshairInfo): void {
  current = info;
  for (const fn of subs) fn();
}

function subscribe(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function useCrosshair(): CrosshairInfo {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  );
}

/**
 * The hovered bar index only. Pointer moves within the same bar don't re-render: React bails out because the
 * snapshot (a number) is unchanged. Use this instead of `useCrosshair` when only the bar matters.
 */
export function useCrosshairIndex(): number | null {
  return useSyncExternalStore(
    subscribe,
    () => current.index,
    () => current.index,
  );
}
