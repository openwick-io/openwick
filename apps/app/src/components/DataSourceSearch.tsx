import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  SOURCES,
  SOURCE_IDS,
  completeSymbolInput,
  deleteCsv,
  displaySymbol,
  importedSymbols,
  isSourceId,
  listSourceSymbols,
  parseSymbolId,
  sourceOf,
  subscribeCsv,
  type SourceId,
  type SourceSymbol,
} from '../data';
import { CsvImportDialog } from './CsvImportDialog';
import { Icon } from './icons';
import { useDismiss } from './ui';
import './datasource.css';

type Filter = 'all' | SourceId;
type ListState =
  | { status: 'loading' }
  | { status: 'ready'; list: SourceSymbol[] }
  | { status: 'error'; message: string };

const MAX_ROWS = 200;

/** Small badge naming the source of a symbol id (`Bybit`, `Imported`, ...). */
export function SourceTag({ id }: { id: string }) {
  const s = sourceOf(id);
  return (
    <span className={`source-tag source-tag-${s}`} data-testid="source-tag">
      {SOURCES[s].short}
    </span>
  );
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
}: {
  symbol: string;
  onSelect: (id: string) => void;
  watchlist?: string[];
  onToggleWatch?: (id: string) => void;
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
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);

  useEffect(() => subscribeCsv(() => setCsvTick((t) => t + 1)), []);

  // `bybit:eth` in the box selects the Bybit chip and searches for `eth`.
  const { text, forced } = useMemo(() => {
    const m = /^([a-z]+):(.*)$/i.exec(q.trim());
    if (m && isSourceId(m[1]!.toLowerCase()))
      return { text: m[2]!, forced: m[1]!.toLowerCase() as SourceId };
    return { text: q.trim(), forced: null };
  }, [q]);
  const active: Filter = forced ?? filter;

  // Load the lists that are needed: binance + imported are instant, others on demand.
  useEffect(() => {
    if (!open) return;
    const want: SourceId[] = (active === 'all' ? (['binance'] as SourceId[]) : [active]).filter(
      (s) => s !== 'csv',
    );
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
  }, [open, active, retryKey]);

  // Imported datasets come from the synchronous local index, so they are always fresh.
  const stateOf = (s: SourceId): ListState | undefined =>
    s === 'csv' ? { status: 'ready', list: importedSymbols() } : lists[s];
  const shown: SourceId[] =
    active === 'all'
      ? [
          'binance',
          'csv',
          ...SOURCE_IDS.filter(
            (s) => s !== 'binance' && s !== 'csv' && lists[s]?.status === 'ready',
          ),
        ]
      : [active];

  const items = (() => {
    const query = text.toUpperCase();
    const out: (SourceSymbol & { custom?: boolean })[] = [];
    let total = 0;
    for (const s of shown) {
      const st = stateOf(s);
      if (st?.status !== 'ready') continue;
      for (const it of st.list) {
        if (
          !query ||
          it.symbol.toUpperCase().includes(query) ||
          it.name.toUpperCase().includes(query) ||
          it.base.toUpperCase().startsWith(query)
        ) {
          total++;
          if (out.length < MAX_ROWS) out.push(it);
        }
      }
    }
    // Free-typed symbol (`PEPEUSDT`, `bybit:ETHUSDT`) when it is not in a list, e.g. any Binance pair.
    if (text && active !== 'csv') {
      const id = completeSymbolInput(
        forced ? `${forced}:${text}` : text,
        active === 'all' ? 'binance' : active,
      );
      if (id && !out.some((o) => o.id === id)) {
        const p = parseSymbolId(id);
        out.unshift({
          id,
          source: p.source,
          symbol: p.symbol,
          base: p.symbol,
          quote: '',
          name: `Open this ${SOURCES[p.source].short} symbol`,
          custom: true,
        });
      }
    }
    return { rows: out, total };
  })();

  const rows = items.rows;
  const choose = (id: string) => {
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
  const chips: Filter[] = ['all', ...SOURCE_IDS];

  return (
    <>
      <div className="popover-anchor" ref={ref}>
        <button
          type="button"
          className="symbol-btn"
          onClick={() => {
            setOpen((o) => !o);
            setHi(0);
          }}
          aria-haspopup="listbox"
          aria-expanded={open}
          data-tip="Symbol search"
        >
          <Icon name="search" size={16} />
          <span className="symbol-name">{displaySymbol(symbol)}</span>
          {sourceOf(symbol) !== 'binance' && <SourceTag id={symbol} />}
        </button>
        {open && (
          <div
            className={`popover symbol-pop source-pop${dragOver ? ' source-dragover' : ''}`}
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
                placeholder="Search symbol, e.g. SOL, bybit:ETHUSDT"
                value={q}
                spellCheck={false}
                onChange={(e) => {
                  setQ(e.target.value);
                  setHi(0);
                }}
                onKeyDown={onKey}
                aria-label="Search symbol"
              />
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
                    <span className="coin-badge">
                      {(it.base || it.symbol).replace(/USDT$/, '').slice(0, 4)}
                    </span>
                    <span className="symbol-row-main">
                      <b>{it.symbol}</b>
                      <small>{it.name}</small>
                    </span>
                    <span className="symbol-row-ex">
                      {it.custom ? 'custom' : SOURCES[it.source as SourceId].short}
                    </span>
                    {onToggleWatch && !(it.source === 'csv') && (
                      <button
                        type="button"
                        className={`source-watch${watching ? ' on' : ''}`}
                        aria-pressed={watching}
                        aria-label={`${watching ? 'Remove' : 'Add'} ${it.symbol} ${watching ? 'from' : 'to'} watchlist`}
                        data-testid={`symbol-watch-${it.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatch(it.id);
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
              {rows.length === 0 && state?.status !== 'loading' && state?.status !== 'error' && (
                <p className="empty">
                  {active === 'csv'
                    ? 'No imported datasets yet. Use "Import CSV / JSON".'
                    : 'No matching symbol'}
                </p>
              )}
              {active === 'all' && !text && (
                <p className="empty source-hint">
                  Pick an exchange chip to browse its full symbol list.
                </p>
              )}
            </div>
          </div>
        )}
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
