import type { Candle } from '@openwick/chart';
import {
  DataError,
  type DataProvider,
  type KlinesRequest,
  type KlinesResult,
  type Timeframe,
} from './types';
import { TIMEFRAME_MS, isTimeframe } from './types';
import { resample } from './csv-parse';

/**
 * Imported datasets. Candles live in IndexedDB (packed Float64Array, never sent anywhere);
 * a small metadata index lives in localStorage so the symbol search, the timeframe picker and
 * workspace migration can stay synchronous.
 */

export const CSV_INDEX_KEY = 'openwick.csv.index.v1';
/** Per dataset and over all datasets (bars). One bar is 48 bytes, so 3 M bars is about 144 MB. */
export const CSV_MAX_BARS_PER_DATASET = 1_000_000;
export const CSV_MAX_TOTAL_BARS = 3_000_000;
export const CSV_MAX_DATASETS = 50;
export const CSV_MAX_FILE_BYTES = 100 * 1024 * 1024;

export interface CsvMeta {
  name: string;
  /** Spacing of the stored bars. */
  intervalMs: number;
  timeframe: Timeframe;
  bars: number;
  from: number;
  to: number;
  importedAt: number;
  hasVolume: boolean;
}

/** Storage for the candle payload. IndexedDB in the browser, memory in tests. */
export interface CsvBackend {
  put(name: string, data: Float64Array): Promise<void>;
  get(name: string): Promise<Float64Array | null>;
  delete(name: string): Promise<void>;
}

export class MemoryCsvBackend implements CsvBackend {
  readonly map = new Map<string, Float64Array>();
  async put(name: string, data: Float64Array) {
    this.map.set(name, data);
  }
  async get(name: string) {
    return this.map.get(name) ?? null;
  }
  async delete(name: string) {
    this.map.delete(name);
  }
}

const DB_NAME = 'openwick-datasets';
const STORE = 'candles';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class IdbCsvBackend implements CsvBackend {
  private async run<T>(
    mode: IDBTransactionMode,
    f: (s: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await openDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = f(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('aborted'));
      });
    } finally {
      db.close();
    }
  }
  async put(name: string, data: Float64Array) {
    await this.run('readwrite', (s) => s.put(data, name));
  }
  async get(name: string) {
    const r = await this.run<Float64Array | undefined>('readonly', (s) => s.get(name));
    return r ?? null;
  }
  async delete(name: string) {
    await this.run('readwrite', (s) => s.delete(name));
  }
}

let backend: CsvBackend | null = null;
export function setCsvBackend(b: CsvBackend | null): void {
  backend = b;
  cache.clear();
}
function be(): CsvBackend {
  if (!backend) {
    if (typeof indexedDB === 'undefined')
      throw new DataError('This browser has no IndexedDB, so datasets cannot be stored');
    backend = new IdbCsvBackend();
  }
  return backend;
}

// ---------------------------------------------------------------- index (sync)

type Listener = () => void;
const listeners = new Set<Listener>();
export function subscribeCsv(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
const emit = () => listeners.forEach((l) => l());

let memIndex: CsvMeta[] | null = null;

function sanitizeIndex(raw: unknown): CsvMeta[] {
  if (!Array.isArray(raw)) return [];
  const out: CsvMeta[] = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    if (
      typeof r.name !== 'string' ||
      !isTimeframe(r.timeframe) ||
      typeof r.intervalMs !== 'number' ||
      typeof r.bars !== 'number' ||
      typeof r.from !== 'number' ||
      typeof r.to !== 'number'
    )
      continue;
    out.push({
      name: r.name,
      intervalMs: r.intervalMs,
      timeframe: r.timeframe,
      bars: r.bars,
      from: r.from,
      to: r.to,
      importedAt: typeof r.importedAt === 'number' ? r.importedAt : 0,
      hasVolume: r.hasVolume !== false,
    });
  }
  return out;
}

export function listCsvMeta(): CsvMeta[] {
  if (memIndex) return memIndex;
  let raw: unknown = null;
  try {
    if (typeof localStorage !== 'undefined')
      raw = JSON.parse(localStorage.getItem(CSV_INDEX_KEY) ?? 'null');
  } catch {
    /* corrupt index: start empty */
  }
  memIndex = sanitizeIndex(raw);
  return memIndex;
}

function writeIndex(list: CsvMeta[]): void {
  memIndex = list;
  try {
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(CSV_INDEX_KEY, JSON.stringify(list));
  } catch {
    /* quota: the in-memory index still works for this session */
  }
  emit();
}

/** Test helper: forget the cached index so it is re-read from localStorage. */
export function resetCsvIndexCache(): void {
  memIndex = null;
  cache.clear();
}

export const getCsvMeta = (name: string): CsvMeta | undefined =>
  listCsvMeta().find((m) => m.name === name);

// ---------------------------------------------------------------- packing

export function packCandles(c: Candle[]): Float64Array {
  const a = new Float64Array(c.length * 6);
  c.forEach((k, i) => a.set([k.time, k.open, k.high, k.low, k.close, k.volume], i * 6));
  return a;
}

export function unpackCandles(a: Float64Array): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i + 5 < a.length; i += 6)
    out.push({
      time: a[i]!,
      open: a[i + 1]!,
      high: a[i + 2]!,
      low: a[i + 3]!,
      close: a[i + 4]!,
      volume: a[i + 5]!,
    });
  return out;
}

// ---------------------------------------------------------------- operations

const cache = new Map<string, Candle[]>();

export interface SaveOptions {
  name: string;
  candles: Candle[];
  intervalMs: number;
  timeframe: Timeframe;
  hasVolume: boolean;
}

/** Check the size caps. Returns a clear message, or null when the dataset fits. */
export function checkCsvCaps(name: string, bars: number): string | null {
  if (bars > CSV_MAX_BARS_PER_DATASET)
    return `This dataset has ${bars.toLocaleString('en-US')} bars. The limit is ${CSV_MAX_BARS_PER_DATASET.toLocaleString('en-US')} bars per dataset; trim the file or use a coarser timeframe.`;
  const others = listCsvMeta().filter((m) => m.name !== name);
  if (!getCsvMeta(name) && others.length >= CSV_MAX_DATASETS)
    return `You already have ${CSV_MAX_DATASETS} imported datasets. Delete one first.`;
  const used = others.reduce((n, m) => n + m.bars, 0);
  if (used + bars > CSV_MAX_TOTAL_BARS)
    return `Not enough room: imported datasets may hold ${CSV_MAX_TOTAL_BARS.toLocaleString('en-US')} bars in total and ${used.toLocaleString('en-US')} are in use. Delete a dataset to make space.`;
  return null;
}

export async function saveCsv(o: SaveOptions): Promise<CsvMeta> {
  if (o.candles.length === 0) throw new DataError('Nothing to import: no valid rows');
  const cap = checkCsvCaps(o.name, o.candles.length);
  if (cap) throw new DataError(cap);
  try {
    await be().put(o.name, packCandles(o.candles));
  } catch (e) {
    throw new DataError(
      'The browser refused to store the dataset (storage full or disabled). Free some space and try again.',
      e,
    );
  }
  const meta: CsvMeta = {
    name: o.name,
    intervalMs: o.intervalMs,
    timeframe: o.timeframe,
    bars: o.candles.length,
    from: o.candles[0]!.time,
    to: o.candles[o.candles.length - 1]!.time,
    importedAt: Date.now(),
    hasVolume: o.hasVolume,
  };
  cache.set(o.name, o.candles);
  writeIndex(
    [...listCsvMeta().filter((m) => m.name !== o.name), meta].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
  );
  return meta;
}

export async function deleteCsv(name: string): Promise<void> {
  cache.delete(name);
  try {
    await be().delete(name);
  } catch {
    /* index entry is removed anyway */
  }
  writeIndex(listCsvMeta().filter((m) => m.name !== name));
}

export async function loadCsv(name: string): Promise<Candle[]> {
  const hit = cache.get(name);
  if (hit) return hit;
  const raw = await be().get(name);
  if (!raw) return [];
  const c = unpackCandles(raw);
  cache.set(name, c);
  return c;
}

/** Serves imported datasets (resampled to any multiple of the file's bar size). */
export class CsvProvider implements DataProvider {
  readonly id = 'csv';
  readonly label = 'Imported data';

  async getKlines({
    symbol,
    timeframe,
    limit = 1000,
    before,
  }: KlinesRequest): Promise<KlinesResult> {
    const meta = getCsvMeta(symbol);
    if (!meta)
      throw new DataError(
        `Imported dataset "${symbol}" was not found in this browser. Import the file again.`,
      );
    const base = await loadCsv(symbol);
    if (base.length === 0)
      throw new DataError(
        `Imported dataset "${symbol}" is empty or was cleared by the browser. Import the file again.`,
      );
    const ms = TIMEFRAME_MS[timeframe];
    let list = base;
    if (meta.timeframe !== '1M' && ms > meta.intervalMs) list = resample(base, ms);
    if (before !== undefined) list = list.filter((c) => c.time < before);
    return {
      // Copies: the chart mutates the live bar, the cached dataset must stay untouched.
      candles: list
        .slice(-(limit >= 1000 ? Math.max(limit, 50_000) : limit))
        .map((c) => ({ ...c })),
      source: `Imported: ${symbol}`,
      synthetic: false,
    };
  }
}
