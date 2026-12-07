// Test data for local runs: candle CSVs the user uploads. Stored in this browser only (IndexedDB), never sent to Openwick.
import { useSyncExternalStore } from 'react';
import type { Bar } from './engine-types';
import { previewCsv } from './csv';
import type { CsvPreview } from './csv';

export type DatasetMeta = {
  id: string;
  name: string;
  rows: number;
  interval: string | null;
  first: number;
  last: number;
  gaps: number;
  added_at: number;
};
type Stored = DatasetMeta & { bars: Bar[] };

export const DATASET_LIMITS = { count: 20, rows: 200_000, fileBytes: 25 * 1024 * 1024 } as const;

const DB = 'openwick-datasets';
const STORE = 'datasets';

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(null);
  });
}
let dbp: Promise<IDBDatabase | null> | undefined;

async function tx<T>(
  mode: IDBTransactionMode,
  f: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await (dbp ??= open());
  if (!db)
    throw new Error(
      'This browser cannot store test data (IndexedDB is unavailable, for example in private mode).',
    );
  return new Promise((resolve, reject) => {
    const req = f(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(
        new Error('The browser could not save the test data. It may be out of storage space.'),
      );
  });
}

// ---- tiny store of the list (metas only; bars are loaded when a run needs them)
let metas: DatasetMeta[] | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
async function refresh() {
  const all = (await tx<Stored[]>('readonly', (s) => s.getAll()).catch(() => [])) as Stored[];
  metas = all.map(({ bars: _bars, ...m }) => m).sort((a, b) => b.added_at - a.added_at);
  emit();
}

export function useDatasets(): DatasetMeta[] | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      if (metas === null) void refresh();
      return () => subs.delete(f);
    },
    () => metas,
  );
}

export type AddResult =
  | { ok: true; meta: DatasetMeta; preview: CsvPreview }
  | { ok: false; preview: CsvPreview | null; error: string };

export async function addDataset(file: File): Promise<AddResult> {
  if (file.size > DATASET_LIMITS.fileBytes)
    return {
      ok: false,
      preview: null,
      error: 'The file is larger than 25 MB. Use fewer bars or a larger interval.',
    };
  const preview = previewCsv(await file.text());
  if (!preview.ok)
    return {
      ok: false,
      preview,
      error: preview.errors[0]?.message ?? 'The file could not be read.',
    };
  if (preview.rows > DATASET_LIMITS.rows)
    return {
      ok: false,
      preview,
      error: `The file has ${preview.rows.toLocaleString()} bars; the limit is ${DATASET_LIMITS.rows.toLocaleString()}.`,
    };
  if ((metas ?? []).length >= DATASET_LIMITS.count)
    return {
      ok: false,
      preview,
      error: `You can keep up to ${DATASET_LIMITS.count} datasets. Delete one first.`,
    };
  const meta: DatasetMeta = {
    id: crypto.randomUUID(),
    name: file.name.replace(/\.csv$/i, '').slice(0, 80) || 'dataset',
    rows: preview.rows,
    interval: preview.interval,
    first: preview.first!,
    last: preview.last!,
    gaps: preview.gaps.length,
    added_at: Date.now(),
  };
  await tx('readwrite', (s) => s.put({ ...meta, bars: preview.bars } satisfies Stored));
  await refresh();
  return { ok: true, meta, preview };
}

export async function loadBars(id: string): Promise<Bar[]> {
  const d = (await tx<Stored | undefined>('readonly', (s) => s.get(id))) as Stored | undefined;
  if (!d) throw new Error('This dataset is no longer in this browser. Upload it again.');
  return d.bars;
}

export async function deleteDataset(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
  await refresh();
}
