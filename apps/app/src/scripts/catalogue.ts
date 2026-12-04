import type {
  CatalogueEntry,
  CatalogueIndex,
  LibrarySnapshot,
  ParamDef,
  ParamType,
  ScriptKind,
} from './types';
import { normalizeBase } from './library-url';

export * from './library-url';

const MAX_SCRIPT_BYTES = 256 * 1024;
export const LIVE_TIMEOUT_MS = 5000;

export type CatalogueSource = 'live' | 'snapshot';

export interface Catalogue {
  source: CatalogueSource;
  baseUrl: string;
  index: CatalogueIndex;
  snapshot: LibrarySnapshot | null;
  /** Why the live catalogue was not used (snapshot only). */
  reason?: string;
}

export interface CatalogueDeps {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  loadSnapshot(): Promise<LibrarySnapshot>;
}

const KINDS: readonly string[] = ['indicator', 'strategy'];
const PARAM_TYPES: readonly string[] = ['int', 'float', 'bool', 'string'];
const SHA_RE = /^[0-9a-f]{64}$/;
const PATH_RE = /^scripts\/[A-Za-z0-9._/-]+\.star$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : '');

function parseParams(v: unknown): ParamDef[] {
  if (!Array.isArray(v)) return [];
  const out: ParamDef[] = [];
  for (const p of v) {
    if (!isObj(p) || typeof p.name !== 'string') continue;
    const type = (PARAM_TYPES.includes(String(p.type)) ? p.type : 'float') as ParamType;
    const d = p.default;
    if (typeof d !== 'number' && typeof d !== 'boolean' && typeof d !== 'string') continue;
    out.push({ name: p.name.slice(0, 64), default: d, type });
  }
  return out;
}

/** Validate an untrusted `index.json`: unknown/invalid entries are dropped, never trusted. */
export function parseIndex(raw: unknown): CatalogueIndex {
  if (!isObj(raw) || raw.format !== 1 || !Array.isArray(raw.scripts))
    throw new Error('Unsupported library index (expected format 1)');
  const scripts: CatalogueEntry[] = [];
  const ids = new Set<string>();
  for (const s of raw.scripts) {
    if (!isObj(s)) continue;
    const id = str(s.id, 80);
    const path = str(s.path, 200);
    const sha = str(s.sha256, 64).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || ids.has(id)) continue;
    if (!KINDS.includes(String(s.kind)) || !PATH_RE.test(path) || path.includes('..')) continue;
    if (!SHA_RE.test(sha)) continue;
    ids.add(id);
    scripts.push({
      id,
      name: str(s.name, 120) || id,
      kind: s.kind as ScriptKind,
      category: str(s.category, 40).toLowerCase() || 'other',
      tags: Array.isArray(s.tags)
        ? s.tags.filter((t): t is string => typeof t === 'string').slice(0, 12)
        : [],
      version: str(s.version, 24) || '0.0.0',
      author: str(s.author, 80) || 'unknown',
      license: str(s.license, 40) || 'unknown',
      description: str(s.description, 400),
      path,
      sha256: sha,
      bytes: typeof s.bytes === 'number' ? s.bytes : 0,
      params: parseParams(s.params),
    });
  }
  return { format: 1, scripts };
}

async function fetchJson(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Live catalogue first (5 s timeout), the bundled snapshot otherwise. */
export async function loadCatalogue(deps: CatalogueDeps): Promise<Catalogue> {
  const fetchImpl = deps.fetchImpl ?? fetch.bind(globalThis);
  const baseUrl = normalizeBase(deps.baseUrl);
  let reason = '';
  try {
    const index = parseIndex(
      await fetchJson(`${baseUrl}/index.json`, fetchImpl, deps.timeoutMs ?? LIVE_TIMEOUT_MS),
    );
    return { source: 'live', baseUrl, index, snapshot: null };
  } catch (e) {
    reason =
      e instanceof Error && e.name === 'AbortError'
        ? 'timed out'
        : e instanceof Error
          ? e.message
          : 'failed';
  }
  const snapshot = await deps.loadSnapshot();
  return { source: 'snapshot', baseUrl, index: parseIndex(snapshot.index), snapshot, reason };
}

export async function sha256Hex(bytes: BufferSource): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Script verification needs a secure context (https or localhost).');
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class ChecksumError extends Error {
  constructor(id: string) {
    super(
      `Checksum mismatch for “${id}”: the download does not match the catalogue, so it was rejected.`,
    );
    this.name = 'ChecksumError';
  }
}

/** Fetch a script and verify its SHA-256 against the index before it can run. */
export async function fetchScriptSource(
  cat: Catalogue,
  entry: CatalogueEntry,
  fetchImpl: typeof fetch = fetch.bind(globalThis),
  timeoutMs = 15000,
): Promise<string> {
  const decode = (b: ArrayBuffer) => new TextDecoder('utf-8').decode(b);
  const fromSnapshot = async (): Promise<string | null> => {
    const src = cat.snapshot?.sources[entry.id];
    if (src === undefined) return null;
    const bytes = new TextEncoder().encode(src);
    return (await sha256Hex(bytes)) === entry.sha256 ? src : null;
  };
  if (cat.source === 'snapshot') {
    const src = await fromSnapshot();
    if (src === null) throw new ChecksumError(entry.id);
    return src;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${cat.baseUrl}/${entry.path}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Could not download “${entry.name}” (HTTP ${res.status}).`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_SCRIPT_BYTES) throw new Error('Script is too large.');
    if ((await sha256Hex(buf)) !== entry.sha256) throw new ChecksumError(entry.id);
    return decode(buf);
  } finally {
    clearTimeout(timer);
  }
}

/** `1.2.0` > `1.1.9`; non-numeric parts compare as 0. */
export function isNewerVersion(candidate: string, current: string): boolean {
  const parts = (v: string) => v.split('.').map((p) => parseInt(p, 10) || 0);
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}
