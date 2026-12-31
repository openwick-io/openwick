import { useSyncExternalStore } from 'react';
import { readJson, writeJson } from '../lib/storage';
import { notes } from '../sync/notes';
import { MAX_SOURCE } from './files';
import { detectKind, parseHeader } from './header';
import type { CatalogueEntry, InstalledScript, MyScript, ScriptKind } from './types';

export const SCRIPTS_KEY = 'openwick.scripts.v1';

export interface ScriptsState {
  installed: Record<string, InstalledScript>;
  mine: MyScript[];
}

export interface KeyValue {
  load(): unknown;
  /** `orNothing`: when it does not fit, what was stored stays and the answer is false. */
  save(v: unknown, orNothing?: boolean): boolean | void;
}

export const localKeyValue: KeyValue = {
  load: () => readJson<unknown>(SCRIPTS_KEY),
  save: (v, orNothing) => writeJson(SCRIPTS_KEY, v, orNothing),
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function sanitizeState(raw: unknown): ScriptsState {
  const out: ScriptsState = { installed: {}, mine: [] };
  if (!isObj(raw)) return out;
  if (isObj(raw.installed))
    for (const [id, v] of Object.entries(raw.installed)) {
      if (!isObj(v) || typeof v.source !== 'string' || typeof v.version !== 'string') continue;
      if (v.source.length > MAX_SOURCE) continue;
      out.installed[id] = {
        id,
        name: String(v.name ?? id).slice(0, 120),
        kind: v.kind === 'strategy' ? 'strategy' : 'indicator',
        category: String(v.category ?? 'other').slice(0, 40),
        version: v.version.slice(0, 24),
        author: String(v.author ?? '').slice(0, 80),
        license: String(v.license ?? '').slice(0, 40),
        description: String(v.description ?? '').slice(0, 400),
        sha256: String(v.sha256 ?? '').slice(0, 64),
        source: v.source,
        params: Array.isArray(v.params) ? (v.params as InstalledScript['params']) : [],
        installedAt: typeof v.installedAt === 'number' ? v.installedAt : 0,
      };
    }
  if (Array.isArray(raw.mine))
    for (const v of raw.mine) {
      if (!isObj(v) || typeof v.id !== 'string' || typeof v.source !== 'string') continue;
      if (v.source.length > MAX_SOURCE) continue;
      out.mine.push({
        id: v.id.slice(0, 64),
        name: String(v.name ?? 'Untitled').slice(0, 120),
        kind: v.kind === 'strategy' ? 'strategy' : 'indicator',
        source: v.source,
        updatedAt: typeof v.updatedAt === 'number' ? v.updatedAt : 0,
      });
    }
  return out;
}

let idCounter = 0;
export function newScriptId(): string {
  idCounter = (idCounter + 1) % 1e6;
  return `${Date.now().toString(36)}${idCounter.toString(36)}`;
}

/** Local script storage: installed library scripts + "My scripts". Synchronous, observable. */
export class ScriptStore {
  private state: ScriptsState;
  private listeners = new Set<() => void>();

  constructor(private readonly kv: KeyValue) {
    this.state = sanitizeState(kv.load());
  }

  get = (): ScriptsState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private show(next: ScriptsState) {
    this.state = next;
    this.listeners.forEach((l) => l());
  }
  /** What is stored now: another window of the app may have changed it. */
  fresh(): ScriptsState {
    const next = sanitizeState(this.kv.load());
    if (JSON.stringify(next) !== JSON.stringify(this.state)) this.show(next);
    return this.state;
  }
  /** An edit of the user. */
  private set(change: (s: ScriptsState) => ScriptsState) {
    const before = this.fresh();
    const next = change(before);
    notes.workspace('script', before.mine, next.mine);
    notes.workspace('installed', Object.values(before.installed), Object.values(next.installed));
    this.kv.save(next);
    this.show(next);
  }
  /** Sync changed something. False when there is no room; then nothing changes. */
  apply(patch: Partial<ScriptsState>): boolean {
    const next = { ...this.fresh(), ...patch };
    if (this.kv.save(next, true) === false) return false;
    this.show(next);
    return true;
  }

  install(entry: CatalogueEntry, source: string): InstalledScript {
    const rec: InstalledScript = {
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      category: entry.category,
      version: entry.version,
      author: entry.author,
      license: entry.license,
      description: entry.description,
      sha256: entry.sha256,
      source,
      params: entry.params,
      installedAt: this.state.installed[entry.id]?.installedAt ?? Date.now(),
    };
    this.set((s) => ({ ...s, installed: { ...s.installed, [entry.id]: rec } }));
    return rec;
  }

  /** Keep an offline copy of a marketplace listing (same record as an installed library script). */
  installRemote(rec: Omit<InstalledScript, 'installedAt'>): InstalledScript {
    const full: InstalledScript = {
      ...rec,
      installedAt: this.state.installed[rec.id]?.installedAt ?? Date.now(),
    };
    this.set((s) => ({ ...s, installed: { ...s.installed, [rec.id]: full } }));
    return full;
  }

  uninstall(id: string) {
    if (!this.state.installed[id]) return;
    this.set((s) => {
      const installed = { ...s.installed };
      delete installed[id];
      return { ...s, installed };
    });
  }

  /** Create or update a "My scripts" entry. Name/kind fall back to the source header. */
  saveMine(input: { id?: string; name?: string; kind?: ScriptKind; source: string }): MyScript {
    const header = parseHeader(input.source);
    const id = input.id ?? newScriptId();
    const rec: MyScript = {
      id,
      name: (input.name?.trim() || header.name || 'Untitled script').slice(0, 120),
      kind: input.kind ?? detectKind(input.source),
      source: input.source.slice(0, MAX_SOURCE),
      updatedAt: Date.now(),
    };
    this.set((s) => ({
      ...s,
      mine: s.mine.some((m) => m.id === id)
        ? s.mine.map((m) => (m.id === id ? rec : m))
        : [rec, ...s.mine],
    }));
    return rec;
  }

  deleteMine(id: string) {
    this.set((s) => ({ ...s, mine: s.mine.filter((m) => m.id !== id) }));
  }
}

let singleton: ScriptStore | null = null;
export function scriptStore(): ScriptStore {
  return (singleton ??= new ScriptStore(localKeyValue));
}

export function useScriptStore(): { state: ScriptsState; store: ScriptStore } {
  const store = scriptStore();
  const state = useSyncExternalStore(store.subscribe, store.get);
  return { state, store };
}
