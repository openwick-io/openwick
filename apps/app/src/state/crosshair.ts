import { useSyncExternalStore } from 'react';
import type { CrosshairInfo } from '@openwick/chart';

const EMPTY: CrosshairInfo = { index: null, time: null, value: null, paneId: null };

/**
 * Tiny external store so only the legend/data window re-render on pointer moves. One entry per layout cell
 * (cell 0 is the default, so single-chart callers need no argument).
 */
const current = new Map<number, CrosshairInfo>();
const get = (cell: number) => current.get(cell) ?? EMPTY;
const subs = new Set<() => void>();

export function setCrosshair(info: CrosshairInfo, cell = 0): void {
  current.set(cell, info);
  for (const fn of subs) fn();
}

function subscribe(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function useCrosshair(cell = 0): CrosshairInfo {
  return useSyncExternalStore(
    subscribe,
    () => get(cell),
    () => get(cell),
  );
}

/**
 * The hovered bar index only. Pointer moves within the same bar don't re-render: React bails out because the
 * snapshot (a number) is unchanged. Use this instead of `useCrosshair` when only the bar matters.
 */
export function useCrosshairIndex(cell = 0): number | null {
  return useSyncExternalStore(
    subscribe,
    () => get(cell).index,
    () => get(cell).index,
  );
}

/** Crosshair time mirrored from the cell under the pointer (layout "sync crosshair"). */
let synced: { source: number; time: number } | null = null;
export function setSyncedCrosshair(source: number, time: number | null): void {
  if (time === null) {
    if (synced?.source !== source) return;
    synced = null;
  } else synced = { source, time };
  for (const fn of subs) fn();
}
export function clearSyncedCrosshair(): void {
  if (!synced) return;
  synced = null;
  for (const fn of subs) fn();
}
/** The synced time for `cell`, or null when this cell is the source or nothing is hovered. */
export function useSyncedCrosshairTime(cell: number): number | null {
  const snap = () => (synced && synced.source !== cell ? synced.time : null);
  return useSyncExternalStore(subscribe, snap, snap);
}
