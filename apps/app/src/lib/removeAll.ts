/** Deletes everything Openwick stored in this browser, for shared computers. All open tabs start again empty. */
const CHANNEL = 'openwick-remove-all';
const PREFIX = 'openwick';
const DATABASES = ['openwick-sync', 'openwick-datasets'];

/** From now on this tab saves nothing: what it has in memory must not come back. */
function freeze(): void {
  Storage.prototype.setItem = () => undefined;
}
const again = () => window.location.replace(window.location.pathname);

/** This tab does it. It hears its own messages as well. */
let mine = false;

/** In every tab. */
export function listenForRemoval(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  new BroadcastChannel(CHANNEL).onmessage = (e) => {
    if (mine) return;
    if (e.data !== 'stop') return again();
    freeze();
    // The other tab was closed before it was done. This one must not go on without saving.
    setTimeout(again, 20_000);
  };
}

const removeDatabase = (name: string): Promise<void> =>
  new Promise((resolve) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = r.onerror = () => resolve();
    setTimeout(resolve, 3_000); // still in use: it is deleted when that ends
  });

export async function removeAll(signOut: () => Promise<unknown>): Promise<void> {
  const others = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  mine = true;
  others?.postMessage('stop');
  // The session also ends at Openwick, if it can be reached.
  await Promise.race([signOut().catch(() => undefined), new Promise((r) => setTimeout(r, 4_000))]);
  freeze();
  const work = async () => {
    for (const s of [window.localStorage, window.sessionStorage])
      for (const k of Array.from({ length: s.length }, (_, i) => s.key(i)))
        if (k?.startsWith(PREFIX)) s.removeItem(k);
    await Promise.all(DATABASES.map(removeDatabase));
  };
  // Not while a tab is syncing.
  const { locks } = navigator as Navigator & { locks?: LockManager };
  await (locks ? locks.request('openwick-sync', work) : work());
  others?.postMessage('gone');
  again();
}
