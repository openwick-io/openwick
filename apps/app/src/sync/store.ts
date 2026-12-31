import type { Store } from './engine';

/** The sync state in IndexedDB: it can be larger than localStorage allows. */
const DB = 'openwick-sync';
const TABLE = 'state';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(TABLE);
    r.onsuccess = () => {
      r.result.onversionchange = () => r.result.close();
      resolve(r.result);
    };
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('The database is in use.'));
  });
}
async function run(mode: IDBTransactionMode, work: (t: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TABLE, mode);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Could not save.'));
      try {
        work(tx.objectStore(TABLE));
      } catch (e) {
        tx.abort(); // all or nothing
        throw e;
      }
    });
  } finally {
    db.close();
  }
}

export const idbStore: Store = {
  async load() {
    const out = new Map<string, unknown>();
    await run('readonly', (t) => {
      t.openCursor().onsuccess = (e) => {
        const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!c) return;
        out.set(String(c.key), c.value);
        c.continue();
      };
    });
    return out;
  },
  save: (changes) =>
    run('readwrite', (t) => {
      for (const [k, v] of changes) {
        if (v === undefined) t.delete(k);
        else t.put(v, k);
      }
    }),
};
