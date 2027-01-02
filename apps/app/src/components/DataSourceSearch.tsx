import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  SOURCES,
  completeSymbolInput,
  curatedBinanceSymbols,
  deleteCsv,
  displaySymbol,
  importedSymbols,
  isSourceId,
  listSettles,
  listSourceSymbols,
  parseSymbolId,
  sourceLabel,
  sourceOf,
  symbolParts,
  subscribeCsv,
  type SourceId,
  type SourceSymbol,
} from '../data';
import { searchMarkets, type Found } from '../data/search';
import { searchOptions, searchSources, useNicknameOf, useSearchPrefs } from '../state/nicknames';
import { createPortal } from 'react-dom';
import { CsvImportDialog } from './CsvImportDialog';
import { Icon } from './icons';
import { SymbolLogo } from './SymbolLogo';
import { useDismiss } from './ui';
import './datasource.css';

type Filter = 'all' | SourceId;
type ListState =
  | { status: 'loading' }
  | { status: 'ready'; list: SourceSymbol[] }
  | { status: 'error'; message: string };

const MAX_ROWS = 200;

/** Small badge naming the source of a symbol id (`Bybit`, `Imported`, ...). `perp` where the name itself has no `.P`. */
export function SourceTag({ id, perp }: { id: string; perp?: boolean }) {
  const s = sourceOf(id);
  return (
    <span className={`source-tag source-tag-${s}`} data-testid="source-tag">
      {perp ? sourceLabel(id) : SOURCES[s].short}
    </span>
  );
}

/** Up to four letters for the round badge: `NAS` for NAS100, `EUR` for EURUSD. */
const badge = (it: Found): string => {
  const t = it.nick?.ticker.replace(/\d+$/, '');
  if (t) return t.length > 4 ? t.slice(0, 3) : t;
  return (it.base || it.symbol).replace(/USDT(\.P)?$/, '').slice(0, 4);
};

const SEARCH = 'openwick:search';
/** Opens the symbol search with this text. */
export const openSymbolSearch = (text: string): void => {
  window.dispatchEvent(new CustomEvent(SEARCH, { detail: text }));
};

const SETTINGS = 'openwick:search-settings';
/** The search is in several places; the app opens its settings. */
export function useSearchSettings(open: () => void): void {
  const latest = useRef(open);
  useEffect(() => {
    latest.current = open;
  });
  useEffect(() => {
    const show = () => latest.current();
    window.addEventListener(SETTINGS, show);
    return () => window.removeEventListener(SETTINGS, show);
  }, []);
}

/**
 * Symbol search with a source filter: chips for All / each exchange / Imported, per-source symbol
 * lists (fetched on demand and cached), free-typed symbols, and the CSV import entry point.
 */
export function SymbolSearch({
  symbol,
  onSelect,
  watchlist = [],
  onToggleWatch,
  add = false,
  compare = false,
  into,
}: {
  symbol: string;
  onSelect: (id: string) => void;
  watchlist?: string[];
  onToggleWatch?: (id: string) => void;
  /** The + of the watchlist: a click adds or removes, the search stays open and the chart stays as it is. */
  add?: boolean;
  /** Picks markets to compare the chart with. `watchlist` are those that are on it; a click adds or removes. */
  compare?: boolean;
  /** With `add`: the folder it adds to. `watchlist` is what that one contains. */
  into?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [lists, setLists] = useState<Partial<Record<SourceId, ListState>>>({});
  const [csvOpen, setCsvOpen] = useState<null | { file?: File }>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [, setCsvTick] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [at, setAt] = useState<CSSProperties>();
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open, pop);
  const prefs = useSearchPrefs();
  const sources = useMemo(() => searchSources(prefs), [prefs]);
  const options = useMemo(() => searchOptions(prefs), [prefs]);
  const nicknameOf = useNicknameOf();

  useEffect(() => {
    if (add || compare) return;
    const show = (e: Event) => {
      setQ(String((e as CustomEvent).detail));
      setFilter('all');
      setHi(0);
      setOpen(true);
    };
    window.addEventListener(SEARCH, show);
    return () => window.removeEventListener(SEARCH, show);
  }, [add, compare]);

  useEffect(() => subscribeCsv(() => setCsvTick((t) => t + 1)), []);

  // `bybit:eth` in the box selects the Bybit chip and searches for `eth`.
  const { text, forced } = useMemo(() => {
    const m = /^([a-z]+):(.*)$/i.exec(q.trim());
    if (m && isSourceId(m[1]!.toLowerCase()))
      return { text: m[2]!, forced: m[1]!.toLowerCase() as SourceId };
    return { text: q.trim(), forced: null };
  }, [q]);
  // A chip that was hidden in the settings in the meantime.
  const active: Filter = forced ?? (filter === 'all' || sources.includes(filter) ? filter : 'all');

  // Every exchange is asked as soon as something is typed, before that only the one that is picked.
  const typed = text !== '';
  useEffect(() => {
    if (!open) return;
    const want = (active === 'all' ? (typed ? sources : []) : [active]).filter((s) => s !== 'csv');
    const ctrl = new AbortController();
    for (const s of want) {
      setLists((prev) => (prev[s] ? prev : { ...prev, [s]: { status: 'loading' } }));
      listSourceSymbols(s, ctrl.signal).then(
        (list) => setLists((prev) => ({ ...prev, [s]: { status: 'ready', list } })),
        (e: unknown) => {
          if (ctrl.signal.aborted) return;
          setLists((prev) => ({
            ...prev,
            [s]: { status: 'error', message: e instanceof Error ? e.message : String(e) },
          }));
        },
      );
    }
    return () => ctrl.abort();
  }, [open, active, typed, retryKey, sources]);

  // Imported datasets come from the synchronous local index, so they are always fresh.
  const stateOf = (s: SourceId): ListState | undefined =>
    s === 'csv'
      ? { status: 'ready', list: importedSymbols() }
      : s === 'binance' && lists[s]?.status !== 'ready'
        ? { status: 'ready', list: curatedBinanceSymbols() }
        : lists[s];
  const settled = (s: SourceId) => lists[s]?.status === 'ready' || lists[s]?.status === 'error';
  const loading = (s: SourceId) => lists[s]?.status === 'loading';
  const shown: SourceId[] =
    active === 'all'
      ? [
          ...sources.filter((s) => s === 'binance'),
          ...(compare ? [] : (['csv'] as const)),
          ...sources.filter((s) => s !== 'binance' && s !== 'csv'),
        ]
      : [active];

  const items = (() => {
    const all = shown.flatMap((s) => {
      const st = stateOf(s);
      return st?.status === 'ready' ? st.list : [];
    });
    const out: (Found & { custom?: boolean })[] = searchMarkets(
      all,
      text,
      (s) => shown.includes(s) && s !== 'csv' && !settled(s),
      options,
    );
    const total = out.length;
    // `btc.p` or `sol-usd`: a name that is complete only with what the app adds to it.
    const id =
      text && active !== 'csv'
        ? completeSymbolInput(
            forced ? `${forced}:${text}` : text,
            active === 'all' ? (sources.includes('binance') ? 'binance' : sources[0]!) : active,
          )
        : null;
    if (id && !out.some((o) => o.id === id)) {
      const p = parseSymbolId(id);
      const real = all.find((o) => o.id === id);
      if (real) out.unshift(real);
      // Without the list of the exchange nobody knows, so it can be tried.
      else if (settled(p.source) && !listSettles(id))
        out.push({
          id,
          source: p.source,
          symbol: p.symbol,
          base: symbolParts(id).base,
          quote: '',
          name: `Try this ${SOURCES[p.source].short} symbol`,
          custom: true,
        });
    }
    return { rows: out.slice(0, MAX_ROWS), total };
  })();

  const rows = items.rows;
  const canWatch = (id: string) => onToggleWatch !== undefined && sourceOf(id) !== 'csv';
  const choose = (id: string) => {
    if (add) {
      if (canWatch(id)) onToggleWatch?.(id);
      return;
    }
    onSelect(id);
    setOpen(false);
    setQ('');
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHi((h) => Math.min(rows.length - 1, h + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHi((h) => Math.max(0, h - 1));
    } else if (e.key === 'Enter') {
      const it = rows[hi];
      if (it) choose(it.id);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      setOpen(false);
      setCsvOpen({ file });
    }
  };

  const state = active === 'all' ? undefined : stateOf(active);
  const chips: Filter[] = ['all', ...sources.filter((s) => !(add || compare) || s !== 'csv')];
  const waiting =
    typed && (active === 'all' ? sources.some(loading) : active === 'binance' && loading(active));
  const toggle = () => {
    const b = ref.current?.getBoundingClientRect();
    // The sidebar cuts off what hangs over its edge, so this one is placed on the window.
    if (compare && b) setAt({ top: b.bottom + 6, left: Math.min(b.left, window.innerWidth - 436) });
    else if (add && b)
      setAt({ top: b.bottom + 6, right: Math.max(8, window.innerWidth - b.right), left: 'auto' });
    setOpen((o) => !o);
    setHi(0);
  };

  const popover = () => (
    <div
      ref={pop}
      className={`popover symbol-pop source-pop${add || compare ? ' source-pop-add' : ''}${dragOver ? ' source-dragover' : ''}`}
      style={at}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <div className="search-field">
        {/* phones show the search full screen: a back arrow closes it */}
        <button
          type="button"
          className="symbol-pop-close icon-btn"
          aria-label="Close search"
          onClick={() => setOpen(false)}
        >
          <Icon name="close" size={18} />
        </button>
        <Icon name="search" size={16} />
        <input
          autoFocus
          placeholder={
            into
              ? `Add to ${into}`
              : compare
                ? 'Compare with ETH, gold, nasdaq'
                : add
                  ? 'Add SOL, gold, nasdaq'
                  : 'Search SOL, gold, nasdaq'
          }
          value={q}
          spellCheck={false}
          onChange={(e) => {
            setQ(e.target.value);
            setHi(0);
          }}
          onKeyDown={onKey}
          aria-label="Search symbol"
        />
        <button
          type="button"
          className="icon-btn"
          aria-label="Search settings"
          data-tip="Search settings"
          data-testid="search-settings-open"
          onClick={() => {
            setOpen(false);
            window.dispatchEvent(new CustomEvent(SETTINGS));
          }}
        >
          <Icon name="settings" size={16} />
        </button>
      </div>
      <div className="source-chips" role="group" aria-label="Data source">
        {chips.map((c) => (
          <button
            type="button"
            key={c}
            className={`source-chip${c === active ? ' on' : ''}`}
            aria-pressed={c === active}
            data-testid={`source-chip-${c}`}
            onClick={() => {
              setFilter(c);
              setHi(0);
            }}
          >
            {c === 'all' ? 'All' : SOURCES[c].short}
          </button>
        ))}
      </div>
      {active === 'csv' && (
        <div className="csv-bar">
          <button
            type="button"
            className="btn small"
            data-testid="csv-import-button"
            onClick={() => {
              setOpen(false);
              setCsvOpen({});
            }}
          >
            <Icon name="plus" size={14} />
            Import CSV / JSON
          </button>
          <span className="muted">or drop a file here. Stays in this browser.</span>
        </div>
      )}
      <div className="symbol-list" role="listbox">
        {state?.status === 'loading' && (
          <p className="empty">Loading {SOURCES[active as SourceId].short} symbols…</p>
        )}
        {state?.status === 'error' && (
          <p className="empty source-error" role="alert">
            {state.message}{' '}
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setLists((p) => ({ ...p, [active]: undefined }));
                setRetryKey((k) => k + 1);
              }}
            >
              Retry
            </button>
          </p>
        )}
        {rows.map((it, i) => {
          const watching = watchlist.includes(it.id);
          return (
            <div
              role="option"
              aria-selected={i === hi}
              tabIndex={-1}
              key={it.id}
              className={`symbol-row${i === hi ? ' hi' : ''}${it.id === symbol ? ' current' : ''}`}
              data-testid={`symbol-row-${it.id}`}
              onMouseEnter={() => setHi(i)}
              onClick={() => choose(it.id)}
            >
              <SymbolLogo
                id={it.id}
                size={34}
                title={it.custom ? undefined : (it.title ?? null)}
                letters={badge(it)}
              />
              <span className="symbol-row-main">
                <b>{it.nick?.ticker ?? displaySymbol(it.id)}</b>
                <small>{it.nick ? `${it.nick.name} · ${displaySymbol(it.id)}` : it.name}</small>
              </span>
              <SourceTag id={it.id} perp={!!it.nick} />
              {compare && watching && <Icon name="check" size={16} />}
              {canWatch(it.id) && (
                <button
                  type="button"
                  className={`source-watch${watching ? ' on' : ''}`}
                  aria-pressed={watching}
                  aria-label={`${watching ? 'Remove' : 'Add'} ${displaySymbol(it.id)} ${watching ? 'from' : 'to'} watchlist`}
                  data-testid={`symbol-watch-${it.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleWatch?.(it.id);
                  }}
                >
                  <Icon name="star" size={15} />
                </button>
              )}
              {it.source === 'csv' &&
                (confirmDelete === it.id ? (
                  <button
                    type="button"
                    className="btn small danger"
                    data-testid={`csv-delete-confirm-${it.symbol}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDelete(null);
                      void deleteCsv(it.symbol);
                    }}
                  >
                    Delete?
                  </button>
                ) : (
                  <button
                    type="button"
                    className="source-watch"
                    aria-label={`Delete imported dataset ${it.symbol}`}
                    data-testid={`csv-delete-${it.symbol}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDelete(it.id);
                    }}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                ))}
            </div>
          );
        })}
        {items.total > MAX_ROWS && (
          <p className="empty">
            Showing {MAX_ROWS} of {items.total}. Type to narrow down.
          </p>
        )}
        {rows.length === 0 &&
          !waiting &&
          state?.status !== 'loading' &&
          state?.status !== 'error' && (
            <p className="empty">
              {active === 'csv'
                ? 'No imported datasets yet. Use "Import CSV / JSON".'
                : 'No matching symbol'}
            </p>
          )}
        {waiting && (
          <p className="empty source-hint">
            {rows.length ? 'Searching more exchanges…' : 'Searching…'}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="popover-anchor" ref={ref}>
        {compare ? (
          <button
            type="button"
            className={`text-btn${open || watchlist.length > 0 ? ' active' : ''}`}
            aria-label="Compare markets"
            aria-haspopup="listbox"
            aria-expanded={open}
            data-tip="Compare markets"
            data-testid="compare-open"
            onClick={toggle}
          >
            <Icon name="compare" />
            <span>Compare</span>
          </button>
        ) : add ? (
          <button
            type="button"
            className="icon-btn"
            aria-label={into ? `Add symbol to ${into}` : 'Add symbol'}
            aria-haspopup="listbox"
            aria-expanded={open}
            data-tip={into ? `Add to ${into}` : 'Add symbol'}
            data-tip-side="left"
            data-testid={into ? 'watch-folder-add' : 'watch-add'}
            onClick={toggle}
          >
            <Icon name="plus" size={16} />
          </button>
        ) : (
          <button
            type="button"
            className="symbol-btn"
            onClick={toggle}
            aria-haspopup="listbox"
            aria-expanded={open}
            data-tip="Symbol search"
          >
            <Icon name="search" size={16} />
            <span className="symbol-name">
              {nicknameOf(symbol)?.ticker ?? displaySymbol(symbol)}
            </span>
            <SourceTag id={symbol} />
          </button>
        )}
        {open && (add || compare ? createPortal(popover(), document.body) : popover())}
      </div>
      {csvOpen && (
        <CsvImportDialog
          initialFile={csvOpen.file}
          onClose={() => setCsvOpen(null)}
          onImported={(id) => {
            setCsvOpen(null);
            onSelect(id);
          }}
        />
      )}
    </>
  );
}
