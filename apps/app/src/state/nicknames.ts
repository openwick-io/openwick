import { useSyncExternalStore } from 'react';
import {
  SOURCES,
  availableSources,
  isPerp,
  isSourceId,
  normalizeSymbolId,
  parseSymbolId,
  type SourceId,
} from '../data';
import { NICKNAMES, bare, type Nickname } from '../data/nicknames';
import type { SearchOptions } from '../data/search';
import { isTauri } from '../data/tauri';
import { readJson, writeJson } from '../lib/storage';

export const NICKNAMES_KEY = 'openwick.nicknames';
const MAX_OWN = 100;

/** What the user changed: a nickname of their own, or with `of` one that comes with the app. */
export interface NickChange {
  ticker: string;
  /** The market it opens. Only with `of` it can be missing: still the usual one. */
  id?: string;
  /** The ticker that comes with the app. */
  of?: string;
  off?: true;
}

export interface SearchPrefs {
  /** Nicknames in the search. */
  search: boolean;
  /** Nicknames instead of the exchange's symbol in the top bar, chart and watchlist. */
  show: boolean;
  /** Where nicknames look first. null: the exchange with the most trading. */
  prefer: SourceId | null;
  /** Exchanges the search leaves out. */
  hidden: SourceId[];
  changes: NickChange[];
}

const DEFAULTS: SearchPrefs = { search: true, show: true, prefer: null, hidden: [], changes: [] };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** As it is saved: capitals, one space at most. null when it cannot be a nickname. */
export function cleanTicker(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().replace(/\s+/g, ' ').toUpperCase();
  return t.length <= 16 && bare(t) && /^[A-Z0-9][A-Z0-9 &.+/-]*$/.test(t) ? t : null;
}

export function sanitizeSearchPrefs(raw: unknown): SearchPrefs {
  if (!isObj(raw)) return DEFAULTS;
  const changes: NickChange[] = [];
  const used = new Set<string>();
  const changed = new Set<string>();
  for (const c of Array.isArray(raw.changes) ? raw.changes : []) {
    if (!isObj(c) || changes.length >= MAX_OWN + NICKNAMES.length) continue;
    const ticker = cleanTicker(c.ticker);
    const id = normalizeSymbolId(c.id) ?? undefined;
    const of = NICKNAMES.find((n) => n.ticker === c.of)?.ticker;
    if (!ticker || used.has(ticker) || (of ? changed.has(of) : !id || c.of !== undefined)) continue;
    used.add(ticker);
    if (of) changed.add(of);
    changes.push({
      ticker,
      ...(id ? { id } : {}),
      ...(of ? { of } : {}),
      ...(of && c.off === true ? { off: true as const } : {}),
    });
  }
  const hidden = (Array.isArray(raw.hidden) ? raw.hidden : []).filter(
    (s): s is SourceId => isSourceId(s) && s !== 'csv',
  );
  return {
    search: raw.search !== false,
    show: raw.show !== false,
    prefer: isSourceId(raw.prefer) && raw.prefer !== 'csv' ? raw.prefer : null,
    hidden: [...new Set(hidden)],
    changes,
  };
}

/** A nickname with the user's changes. */
export interface Nick extends Nickname {
  /** Made by the user. */
  own?: true;
  /** The one of the app it changes. */
  of?: string;
  off?: true;
}

/** All nicknames, those of the user first: who calls something `NASDAQ` means that. */
export function nicknamesWith(p: Pick<SearchPrefs, 'changes'>): Nick[] {
  const own = p.changes
    .filter((c) => !c.of && c.id)
    .map((c): Nick => ({
      ticker: c.ticker,
      name: '',
      words: [],
      ids: [c.id as string],
      related: [],
      own: true,
    }));
  const rest = NICKNAMES.map((n): Nick => {
    const c = p.changes.find((x) => x.of === n.ticker);
    if (!c) return n;
    return {
      ...n,
      ticker: c.ticker,
      words: [...n.words, n.ticker],
      // A market that was picked is not replaced by another one when it is missing.
      ...(c.id ? { ids: [c.id], others: n.ids.filter((id) => id !== c.id) } : {}),
      of: n.ticker,
      ...(c.off ? { off: true as const } : {}),
    };
  });
  return [...own, ...rest.filter((n) => n.of), ...rest.filter((n) => !n.of)];
}

/** What the search needs to know. */
export const searchOptions = (p: SearchPrefs): SearchOptions => ({
  nicknames: p.search ? nicknamesWith(p).filter((n) => !n.off) : [],
  stocks: p.search,
  prefer: p.prefer,
});

/** The market a nickname opens here, as far as that is known without the lists of the exchanges. */
export function usualMarket(n: Nickname, prefer: SourceId | null): string {
  const here = n.ids.filter((id) => {
    const { source, symbol } = parseSymbolId(id);
    const only = SOURCES[source].appOnly;
    return isTauri() || !(only === 'all' || (only === 'perps' && isPerp(symbol)));
  });
  return here.find((id) => parseSymbolId(id).source === prefer) ?? here[0] ?? (n.ids[0] as string);
}

// ------------------------------------------------------------------ saved on this device

let saved: SearchPrefs | null = null;
let shown: { from: SearchPrefs; byId: Map<string, Nick> } | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export const searchPrefs = (): SearchPrefs =>
  (saved ??= sanitizeSearchPrefs(readJson(NICKNAMES_KEY)));

export function setSearchPrefs(patch: Partial<SearchPrefs>): void {
  saved = sanitizeSearchPrefs({ ...searchPrefs(), ...patch });
  writeJson(NICKNAMES_KEY, saved);
  tell();
}

// Another tab changed it.
if (typeof window !== 'undefined')
  window.addEventListener?.('storage', (e) => {
    if (e.key !== NICKNAMES_KEY && e.key !== null) return;
    saved = null;
    tell();
  });

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useSearchPrefs = (): SearchPrefs =>
  useSyncExternalStore(subscribe, searchPrefs, searchPrefs);

/** Exchanges the search asks. Never none. */
export function searchSources(p: SearchPrefs): SourceId[] {
  const all = availableSources();
  const some = all.filter((s) => !p.hidden.includes(s));
  return some.some((s) => s !== 'csv') ? some : all;
}

/** Markets that are shown by their nickname. Coins are not, unless the user gave the name: BTC/USDT says it all. */
function shownNames(p: SearchPrefs): Map<string, Nick> {
  if (shown?.from !== p) {
    const byId = new Map<string, Nick>();
    for (const n of p.show ? nicknamesWith(p) : []) {
      const mine = n.own || (n.of && n.of !== n.ticker);
      if (n.off || (n.coin && !mine)) continue;
      // A coin that was renamed: only the market it opens, not BTC everywhere.
      const ids = n.coin ? [usualMarket(n, p.prefer)] : n.ids;
      for (const id of ids) if (!byId.has(id)) byId.set(id, n);
    }
    shown = { from: p, byId };
  }
  return shown.byId;
}
export const useNicknameOf = (): ((id: string) => Nick | undefined) => {
  const names = shownNames(useSearchPrefs());
  return (id) => names.get(id);
};
export const nicknameOf = (p: SearchPrefs, id: string): Nick | undefined => shownNames(p).get(id);
