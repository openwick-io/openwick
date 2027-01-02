import { useEffect, useState, type FormEvent } from 'react';
import {
  SOURCES,
  availableSources,
  listSourceSymbols,
  parseSymbolId,
  type SourceId,
  type SourceSymbol,
} from '../data';
import { searchMarkets } from '../data/search';
import {
  cleanTicker,
  nicknamesWith,
  searchOptions,
  setSearchPrefs,
  usualMarket,
  useSearchPrefs,
  type Nick,
  type NickChange,
  type SearchPrefs,
} from '../state/nicknames';
import { SourceTag } from './DataSourceSearch';
import { Icon } from './icons';
import { SymbolLogo } from './SymbolLogo';
import { Switch } from './ui';
import './datasource.css';

/** Settings → Search: which exchanges are searched, and what the nicknames open. */
export function SearchSettings() {
  const prefs = useSearchPrefs();
  const [editing, setEditing] = useState<string | null>(null);
  const exchanges = availableSources().filter((s) => s !== 'csv');
  const all = nicknamesWith(prefs);
  const groups: [string, Nick[]][] = [
    ['Yours', all.filter((n) => n.own)],
    ['Markets', byTable(all.filter((n) => !n.own && !n.coin))],
    ['Coins', byTable(all.filter((n) => !n.own && n.coin))],
  ];
  const keyOf = (n: Nick) => (n.own ? `own:${n.ticker}` : (n.of ?? n.ticker));
  const toggle = (s: SourceId) => {
    const hidden = prefs.hidden.includes(s)
      ? prefs.hidden.filter((x) => x !== s)
      : [...prefs.hidden, s];
    if (exchanges.some((x) => !hidden.includes(x))) setSearchPrefs({ hidden });
  };
  return (
    <section className="search-settings" data-testid="search-settings">
      <h4>Search</h4>
      <div className="field col">
        <span>Exchanges in the search</span>
        <div className="source-chips" role="group" aria-label="Exchanges in the search">
          {exchanges.map((s) => {
            const on = !prefs.hidden.includes(s);
            return (
              <button
                key={s}
                type="button"
                className={`source-chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() => toggle(s)}
              >
                {SOURCES[s].short}
              </button>
            );
          })}
        </div>
      </div>
      <h4>Nicknames</h4>
      <label className="field">
        <span>Use nicknames in the search</span>
        <Switch
          checked={prefs.search}
          onChange={(search) => setSearchPrefs({ search })}
          label="Use nicknames in the search"
        />
      </label>
      <label className="field">
        <span>Show nicknames on the chart and watchlist</span>
        <Switch
          checked={prefs.show}
          onChange={(show) => setSearchPrefs({ show })}
          label="Show nicknames on the chart and watchlist"
        />
      </label>
      <label className="field">
        <span>Preferred exchange</span>
        <select
          value={prefs.prefer ?? ''}
          onChange={(e) => setSearchPrefs({ prefer: (e.target.value || null) as SourceId | null })}
        >
          <option value="">Automatic</option>
          {exchanges.map((s) => (
            <option key={s} value={s}>
              {SOURCES[s].short}
            </option>
          ))}
        </select>
      </label>
      <p className="fine">
        A nickname always opens one real market of one exchange. Prices are never mixed.
      </p>
      {editing === 'new' ? (
        <NickForm prefs={prefs} onDone={() => setEditing(null)} />
      ) : (
        <button
          type="button"
          className="btn small"
          data-testid="nick-add"
          onClick={() => setEditing('new')}
        >
          <Icon name="plus" size={14} />
          Add nickname
        </button>
      )}
      {groups.map(([title, list]) =>
        list.length === 0 ? null : (
          <div key={title} className="nick-group">
            <h4>{title}</h4>
            {list.map((n) => {
              const key = keyOf(n);
              if (editing === key)
                return (
                  <NickForm key={key} nick={n} prefs={prefs} onDone={() => setEditing(null)} />
                );
              const id = usualMarket(n, prefs.prefer);
              return (
                <button
                  key={key}
                  type="button"
                  className={`nick-row${n.off ? ' off' : ''}`}
                  data-testid={`nick-${key}`}
                  aria-label={`Edit ${n.ticker}`}
                  onClick={() => setEditing(key)}
                >
                  <SymbolLogo id={id} size={22} />
                  <b>{n.ticker}</b>
                  <small>{n.off ? 'Off' : n.name}</small>
                  <span className="nick-market">{parseSymbolId(id).symbol}</span>
                  <SourceTag id={id} />
                  <Icon name="pencil" size={14} />
                </button>
              );
            })}
          </div>
        ),
      )}
      {prefs.changes.length > 0 && <ResetAll />}
    </section>
  );
}

/** Changed ones stay where they were. */
const ORDER = new Map(nicknamesWith({ changes: [] }).map((n, i) => [n.ticker, i]));
const byTable = (list: Nick[]) => {
  const at = (n: Nick) => ORDER.get(n.of ?? n.ticker) ?? 0;
  return [...list].sort((a, b) => at(a) - at(b));
};

function ResetAll() {
  const [sure, setSure] = useState(false);
  return (
    <button
      type="button"
      className={`btn small${sure ? ' danger' : ''}`}
      onBlur={() => setSure(false)}
      onClick={() => (sure ? setSearchPrefs({ changes: [] }) : setSure(true))}
    >
      {sure ? 'Delete yours and reset all?' : 'Reset nicknames'}
    </button>
  );
}

function NickForm({ nick, prefs, onDone }: { nick?: Nick; prefs: SearchPrefs; onDone(): void }) {
  const builtIn = nick && !nick.own ? (nick.of ?? nick.ticker) : undefined;
  const [name, setName] = useState(nick?.ticker ?? '');
  const change = prefs.changes.find((c) =>
    builtIn ? c.of === builtIn : !c.of && c.ticker === nick?.ticker,
  );
  // null: the usual market of a nickname that comes with the app.
  const [id, setId] = useState<string | null>(change?.id ?? null);
  const [error, setError] = useState('');
  const others = prefs.changes.filter((c) => c !== change);
  const usual = builtIn
    ? nicknamesWith({ changes: others }).find((n) => !n.own && (n.of ?? n.ticker) === builtIn)
    : undefined;
  const opens = id ?? (usual ? usualMarket(usual, prefs.prefer) : null);

  const put = (c: NickChange | null) => {
    setSearchPrefs({ changes: c ? [...others, c] : others });
    onDone();
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const ticker = cleanTicker(name);
    if (!ticker) return setError('Use up to 16 letters or numbers.');
    if (nicknamesWith({ changes: others }).some((n) => n.ticker === ticker && n !== usual))
      return setError(`${ticker} is already a nickname.`);
    if (builtIn)
      return put(ticker === builtIn && !id ? null : { ticker, of: builtIn, ...(id ? { id } : {}) });
    if (!id) return setError('Pick a market.');
    put({ ticker, id });
  };
  return (
    <form className="nick-form" onSubmit={save} data-testid="nick-form">
      <label className="field col">
        <span>Nickname</span>
        <input
          autoFocus
          value={name}
          maxLength={16}
          placeholder="e.g. NASDAQ"
          spellCheck={false}
          autoCapitalize="characters"
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
        />
      </label>
      <MarketPicker
        prefs={prefs}
        id={opens}
        ids={usual?.ids ?? []}
        onPick={(x) => {
          setId(usual && x === usualMarket(usual, prefs.prefer) ? null : x);
          setError('');
        }}
      />
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="nick-actions">
        <button type="submit" className="btn small primary">
          Save
        </button>
        <button type="button" className="btn small" onClick={onDone}>
          Cancel
        </button>
        <span className="nick-space" />
        {builtIn && change && (
          <button type="button" className="btn small" onClick={() => put(null)}>
            {change.off ? 'Turn on' : 'Reset'}
          </button>
        )}
        {builtIn && !change?.off && (
          <button
            type="button"
            className="btn small"
            onClick={() => put({ ticker: builtIn, of: builtIn, off: true })}
          >
            Turn off
          </button>
        )}
        {nick?.own && (
          <button type="button" className="btn small danger" onClick={() => put(null)}>
            Delete
          </button>
        )}
      </div>
    </form>
  );
}

const MAX_HITS = 8;

/** The market that is chosen, and a search for another one. */
function MarketPicker(p: {
  prefs: SearchPrefs;
  id: string | null;
  /** Offered before anything is typed: the same on other exchanges. */
  ids: string[];
  onPick(id: string): void;
}) {
  const [text, setText] = useState('');
  const [lists, setLists] = useState<Partial<Record<SourceId, SourceSymbol[]>>>({});
  const typed = text.trim() !== '';
  useEffect(() => {
    if (!typed) return;
    const ctrl = new AbortController();
    for (const s of availableSources())
      listSourceSymbols(s, ctrl.signal).then(
        (list) => setLists((l) => ({ ...l, [s]: list })),
        () => !ctrl.signal.aborted && setLists((l) => ({ ...l, [s]: [] })),
      );
    return () => ctrl.abort();
  }, [typed]);
  const sources = availableSources();
  const waiting = sources.some((s) => !lists[s]);
  const hits = typed
    ? searchMarkets(
        sources.flatMap((s) => lists[s] ?? []),
        text,
        (s) => sources.includes(s) && !lists[s],
        searchOptions(p.prefs),
      )
        .slice(0, MAX_HITS)
        .map((m) => ({ id: m.id, name: m.title ?? m.name, title: m.title ?? null }))
    : p.ids
        .filter((id) => sources.includes(parseSymbolId(id).source))
        .map((id) => ({ id, name: '', title: undefined }));
  const pick = (id: string) => {
    p.onPick(id);
    setText('');
  };
  return (
    <div className="nick-picker">
      <label className="field col">
        <span>Opens</span>
        <div className="nick-chosen" data-testid="nick-chosen">
          {p.id ? (
            <>
              <b>{parseSymbolId(p.id).symbol}</b>
              <SourceTag id={p.id} />
            </>
          ) : (
            <span className="muted">No market yet</span>
          )}
        </div>
        <input
          value={text}
          placeholder="Search a market, e.g. QQQ"
          aria-label="Search a market"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !typed) return;
            e.preventDefault();
            if (hits[0]) pick(hits[0].id);
          }}
        />
      </label>
      {hits.map((m) => (
        <button
          key={m.id}
          type="button"
          className={`nick-hit${m.id === p.id ? ' on' : ''}`}
          data-testid={`nick-hit-${m.id}`}
          onClick={() => pick(m.id)}
        >
          <SymbolLogo id={m.id} size={22} title={m.title} />
          <b>{parseSymbolId(m.id).symbol}</b>
          <small>{m.name}</small>
          <SourceTag id={m.id} />
        </button>
      ))}
      {typed && hits.length === 0 && (
        <p className="muted">{waiting ? 'Searching…' : 'No matching symbol'}</p>
      )}
    </div>
  );
}
