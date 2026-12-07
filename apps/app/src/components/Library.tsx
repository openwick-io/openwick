import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { INDICATORS, type IndicatorDef, type IndicatorId } from '@openwick/indicators';
import type { FeedItem } from '../market';
import type { MarketState } from '../state/useMarketplace';
import {
  LIBRARY_README_URL,
  fetchScriptSource,
  isNewerVersion,
  type Catalogue,
} from '../scripts/catalogue';
import { useCatalogue } from '../scripts/session';
import { useScriptStore } from '../scripts/store';
import type {
  CatalogueEntry,
  InstalledScript,
  MyScript,
  ParamDef,
  ScriptKind,
} from '../scripts/types';
import { extractParams } from '../scripts/header';
import type { ListingSummary } from '../market/listings';
import { Icon } from './icons';
import { ListingView, isPaidListing, useMarketListings } from './MarketListing';
import { Modal } from './ui';

export type LibraryTab = 'all' | 'builtin' | 'community' | 'installed' | 'mine' | 'market';

/** What "Add to chart" hands to the app for a script. */
export interface AddScriptSpec {
  scriptId: string;
  name: string;
  kind: ScriptKind;
  version: string;
  source: string;
  schema: ParamDef[];
}

export interface LibraryProps {
  libraryUrl: string;
  feed: FeedItem[];
  market: MarketState;
  marketEnabled: Record<string, boolean>;
  browseUrl: string;
  loginUrl: string | null;
  /** openwick.io, for the public listings shown (signed in only) under Marketplace. */
  siteUrl: string;
  onOpenInStudio(listing: { title: string; files: Record<string, string> }): void;
  initialTab?: LibraryTab;
  onAddBuiltin(id: IndicatorId): void;
  onAddScript(spec: AddScriptSpec): void;
  onToggleMarket(id: string, on: boolean): void;
  onOpenInEditor(script: MyScript): void;
  /** Publish / update a script as a free listing (only offered when signed in). */
  onPublish?(script: MyScript): Promise<{ id: string; slug: string }>;
  onUnpublish?(remoteId: string): Promise<void>;
  /** An installed script was updated: refresh copies already on the chart. */
  onScriptUpdated(spec: AddScriptSpec): void;
  onClose(): void;
}

type Origin = 'builtin' | 'community' | 'installed' | 'mine' | 'market';

interface Row {
  key: string;
  origin: Origin;
  name: string;
  author: string;
  kind: ScriptKind;
  category: string;
  description: string;
  entry?: CatalogueEntry;
  installed?: InstalledScript;
  mine?: MyScript;
  builtin?: IndicatorDef;
  feed?: FeedItem;
  listing?: ListingSummary;
}

const NAV: { id: LibraryTab; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'builtin', label: 'Built-in' },
  { id: 'community', label: 'Community' },
  { id: 'installed', label: 'Installed' },
  { id: 'mine', label: 'My scripts' },
  { id: 'market', label: 'Marketplace' },
];

const catLabel = (c: string) => c.replace(/-/g, ' ').replace(/^./, (m) => m.toUpperCase());

function marketOn(item: FeedItem, enabled: Record<string, boolean>): boolean {
  return item.kind === 'strategy'
    ? enabled[item.listing.id] !== false
    : enabled[item.listing.id] === true;
}

function toAddSpec(
  scriptId: string,
  name: string,
  kind: ScriptKind,
  version: string,
  source: string,
  schema: ParamDef[],
): AddScriptSpec {
  return { scriptId, name, kind, version, source, schema };
}

function SourceView({ source }: { source: string }) {
  const lines = source.split('\n').slice(0, 1500);
  return (
    <div className="lib-src" role="region" aria-label="Script source (read-only)">
      {lines.map((l, i) => (
        <div key={i} className="lib-src-line">
          <span className="ln">{i + 1}</span>
          <span className="code">{l || ' '}</span>
        </div>
      ))}
    </div>
  );
}

function Detail(p: {
  row: Row;
  catalogue: Catalogue | null;
  marketEnabled: Record<string, boolean>;
  browseUrl: string;
  props: LibraryProps;
}) {
  const { row, catalogue } = p;
  const { store } = useScriptStore();
  const [showSource, setShowSource] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // reset when another row is selected
  useEffect(() => {
    setShowSource(false);
    setSource(null);
    setError(null);
    setBusy(null);
  }, [row.key]);

  const localSource = row.installed?.source ?? row.mine?.source ?? null;
  const resolveSource = async (): Promise<string> => {
    if (localSource !== null) return localSource;
    if (source !== null) return source;
    if (!row.entry || !catalogue) throw new Error('This script is not available right now.');
    const s = await fetchScriptSource(catalogue, row.entry);
    setSource(s);
    return s;
  };
  const run = async (label: string, fn: () => Promise<void> | void) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const entry = row.entry;
  const installed = row.installed;
  const updateTo =
    installed && entry && isNewerVersion(entry.version, installed.version) ? entry : null;
  const params: ParamDef[] =
    row.entry?.params ?? row.installed?.params ?? (row.mine ? extractParams(row.mine.source) : []);

  const addScript = () =>
    run('add', async () => {
      const src = await resolveSource();
      if (row.mine)
        p.props.onAddScript(
          toAddSpec(`my:${row.mine.id}`, row.mine.name, row.mine.kind, '', src, extractParams(src)),
        );
      else {
        const meta = installed ?? entry;
        if (!meta) return;
        p.props.onAddScript(
          toAddSpec(
            `lib:${meta.id}`,
            meta.name,
            meta.kind,
            meta.version,
            src,
            installed?.params ?? entry?.params ?? [],
          ),
        );
      }
    });

  const install = () =>
    run('install', async () => {
      if (!entry) return;
      const src = await fetchScriptSource(catalogue as Catalogue, entry);
      store.install(entry, src);
      if (updateTo)
        p.props.onScriptUpdated(
          toAddSpec(`lib:${entry.id}`, entry.name, entry.kind, entry.version, src, entry.params),
        );
    });

  const openInEditor = () =>
    run('editor', async () => {
      if (row.mine) return p.props.onOpenInEditor(row.mine);
      const src = await resolveSource();
      const meta = installed ?? entry;
      const copy = store.saveMine({
        name: `${meta?.name ?? row.name} (copy)`,
        kind: row.kind,
        source: src,
      });
      p.props.onOpenInEditor(copy);
    });

  const toggleSource = () =>
    run('source', async () => {
      if (showSource) return setShowSource(false);
      await resolveSource();
      setShowSource(true);
    });

  const shownSource = localSource ?? source;

  let body: ReactNode;
  if (row.origin === 'builtin' && row.builtin) {
    const def = row.builtin;
    body = (
      <>
        <dl className="lib-meta">
          <dt>Author</dt>
          <dd>Openwick</dd>
          <dt>License</dt>
          <dd>Apache-2.0</dd>
          <dt>Type</dt>
          <dd>Built-in · {def.pane === 'price' ? 'drawn on the price chart' : 'own pane'}</dd>
        </dl>
        <h4>Parameters</h4>
        <ul className="lib-params">
          {def.inputs.map((i) => (
            <li key={i.key}>
              <span>{i.label}</span>
              <code>{String(i.default)}</code>
            </li>
          ))}
        </ul>
        <p className="lib-note">Built into the app, so there is nothing to download.</p>
        <div className="lib-actions">
          <button
            type="button"
            className="btn primary"
            data-testid="library-add"
            onClick={() => p.props.onAddBuiltin(def.id)}
          >
            Add to chart
          </button>
        </div>
      </>
    );
  } else if (row.origin === 'market' && row.listing) {
    body = (
      <ListingView
        slug={row.listing.slug}
        paid={isPaidListing(row.listing)}
        siteUrl={p.props.siteUrl}
        onAddScript={p.props.onAddScript}
        onOpenInStudio={p.props.onOpenInStudio}
      />
    );
  } else if (row.origin === 'market' && row.feed) {
    const f = row.feed;
    const on = marketOn(f, p.marketEnabled);
    body = (
      <>
        <dl className="lib-meta">
          <dt>Creator</dt>
          <dd>{f.listing.creator.display_name}</dd>
          <dt>Timeframe</dt>
          <dd>{f.listing.timeframe || '—'}</dd>
          <dt>Symbols</dt>
          <dd>{f.symbols.join(', ') || f.listing.symbols.join(', ') || '—'}</dd>
        </dl>
        <p className="lib-note">
          Marketplace scripts run on Openwick&apos;s servers, so they are not part of the free,
          local library. This is one of your subscriptions.
        </p>
        <div className="lib-actions">
          <button
            type="button"
            className="btn primary"
            data-testid="library-add"
            onClick={() => p.props.onToggleMarket(f.listing.id, !on)}
          >
            {on ? 'Remove from chart' : 'Add to chart'}
          </button>
          <a className="btn" href={p.browseUrl} target="_blank" rel="noreferrer">
            Browse marketplace <Icon name="external" size={13} />
          </a>
        </div>
      </>
    );
  } else {
    const meta = installed ?? entry;
    body = (
      <>
        <dl className="lib-meta">
          {row.mine ? (
            <>
              <dt>Author</dt>
              <dd>You</dd>
              <dt>Stored</dt>
              <dd>On this device only</dd>
            </>
          ) : (
            <>
              <dt>Author</dt>
              <dd>{meta?.author}</dd>
              <dt>License</dt>
              <dd>{meta?.license}</dd>
              <dt>Version</dt>
              <dd>
                {installed ? installed.version : entry?.version}
                {updateTo && <span className="lib-upd"> → {updateTo.version} available</span>}
              </dd>
              {entry && entry.tags.length > 0 && (
                <>
                  <dt>Tags</dt>
                  <dd>{entry.tags.join(', ')}</dd>
                </>
              )}
            </>
          )}
        </dl>
        <h4>Parameters</h4>
        {params.length ? (
          <ul className="lib-params">
            {params.map((q) => (
              <li key={q.name}>
                <span>{q.name}</span>
                <code>{String(q.default)}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="lib-note">No parameters.</p>
        )}
        <div className="lib-actions">
          <button
            type="button"
            className="btn primary"
            data-testid="library-add"
            disabled={!!busy}
            onClick={addScript}
          >
            {busy === 'add' ? 'Adding…' : 'Add to chart'}
          </button>
          {!row.mine &&
            entry &&
            (updateTo ? (
              <button
                type="button"
                className="btn"
                data-testid="library-install"
                disabled={!!busy}
                onClick={install}
              >
                {busy === 'install' ? 'Updating…' : `Update to v${updateTo.version}`}
              </button>
            ) : installed ? (
              <button type="button" className="btn installed" disabled>
                Installed ✓
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                data-testid="library-install"
                disabled={!!busy}
                onClick={install}
              >
                {busy === 'install' ? 'Installing…' : 'Install'}
              </button>
            ))}
          {installed && (
            <button
              type="button"
              className="btn danger"
              disabled={!!busy}
              onClick={() => store.uninstall(installed.id)}
            >
              Uninstall
            </button>
          )}
          {row.mine && p.props.onPublish && p.props.market.status === 'ready' && (
            <button
              type="button"
              className="btn"
              disabled={!!busy}
              data-testid="lib-publish"
              onClick={async () => {
                const mine = row.mine;
                if (!mine || !p.props.onPublish) return;
                setBusy('publish');
                setError(null);
                try {
                  const r = await p.props.onPublish(mine);
                  store.setRemote(mine.id, { id: r.id, slug: r.slug, published: true });
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Could not publish.');
                } finally {
                  setBusy(null);
                }
              }}
            >
              {row.mine.remote?.published ? 'Update published copy' : 'Publish for free'}
            </button>
          )}
          {row.mine?.remote?.published && p.props.onUnpublish && (
            <button
              type="button"
              className="btn"
              disabled={!!busy}
              data-testid="lib-unpublish"
              onClick={async () => {
                const mine = row.mine;
                if (!mine?.remote || !p.props.onUnpublish) return;
                setBusy('publish');
                setError(null);
                try {
                  await p.props.onUnpublish(mine.remote.id);
                  store.setRemote(mine.id, { ...mine.remote, published: false });
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Could not unpublish.');
                } finally {
                  setBusy(null);
                }
              }}
            >
              Unpublish
            </button>
          )}
          {row.mine && (
            <button
              type="button"
              className="btn danger"
              disabled={!!busy}
              onClick={() => row.mine && store.deleteMine(row.mine.id)}
            >
              Delete
            </button>
          )}
        </div>
        <div className="lib-actions sub">
          <button type="button" className="btn small" disabled={!!busy} onClick={toggleSource}>
            {showSource ? 'Hide source' : 'View source'}
          </button>
          <button type="button" className="btn small" disabled={!!busy} onClick={openInEditor}>
            Open in editor
          </button>
        </div>
        {showSource && shownSource !== null && <SourceView source={shownSource} />}
      </>
    );
  }

  return (
    <div className="lib-detail">
      <div className="lib-detail-head">
        <h3>{row.name}</h3>
        <span className={`lib-kind ${row.kind}`}>{row.kind}</span>
      </div>
      <p className="lib-desc">{row.description || 'No description.'}</p>
      {body}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function LibraryDialog(props: LibraryProps) {
  const { state, reload } = useCatalogue(props.libraryUrl);
  const { state: local } = useScriptStore();
  const [tab, setTab] = useState<LibraryTab>(props.initialTab ?? 'all');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'all' | ScriptKind>('all');
  const [cat, setCat] = useState<string>('all');
  const [sort, setSort] = useState<'name' | 'category'>('name');
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const catalogue = state.status === 'ready' ? state.catalogue : null;
  const listings = useMarketListings(props.siteUrl, props.market.status === 'ready');

  const all = useMemo(() => {
    const builtin: Row[] = INDICATORS.map((d) => ({
      key: `builtin:${d.id}`,
      origin: 'builtin',
      name: d.name,
      author: 'Openwick',
      kind: 'indicator',
      category: d.category.toLowerCase(),
      description: d.description,
      builtin: d,
    }));
    const community: Row[] = (catalogue?.index.scripts ?? []).map((e) => {
      const inst = local.installed[e.id];
      return {
        key: `lib:${e.id}`,
        origin: inst ? 'installed' : 'community',
        name: e.name,
        author: e.author,
        kind: e.kind,
        category: e.category,
        description: e.description,
        entry: e,
        installed: inst,
      };
    });
    const inCatalogue = new Set((catalogue?.index.scripts ?? []).map((e) => e.id));
    const orphans: Row[] = Object.values(local.installed)
      .filter((i) => !inCatalogue.has(i.id))
      .map((i) => ({
        key: `lib:${i.id}`,
        origin: 'installed' as const,
        name: i.name,
        author: i.author,
        kind: i.kind,
        category: i.category,
        description: i.description,
        installed: i,
      }));
    const mine: Row[] = local.mine.map((m) => ({
      key: `my:${m.id}`,
      origin: 'mine',
      name: m.name,
      author: 'You',
      kind: m.kind,
      category: 'mine',
      description: m.source.match(/^#\s*description:\s*(.+)$/m)?.[1] ?? 'Your script.',
      mine: m,
    }));
    const market: Row[] = props.feed.map((f) => ({
      key: `mk:${f.listing.id}`,
      origin: 'market',
      name: f.listing.title,
      author: f.listing.creator.display_name,
      kind: f.kind,
      category: f.listing.category.toLowerCase() || 'other',
      description: f.listing.summary,
      feed: f,
    }));
    const have = new Set(props.feed.map((f) => f.listing.id));
    const published: Row[] = listings.items
      .filter((l) => !have.has(l.id))
      .map((l) => ({
        key: `ml:${l.slug}`,
        origin: 'market' as const,
        name: l.title,
        author: l.creator.display_name || l.creator.username,
        kind: l.kind,
        category: l.tags?.[0]?.toLowerCase() || 'other',
        description: l.summary,
        listing: l,
      }));
    return {
      builtin,
      community: [...community, ...orphans],
      mine,
      market: [...market, ...published],
    };
  }, [catalogue, local, props.feed, listings.items]);

  const scoped = useMemo<Row[]>(() => {
    switch (tab) {
      case 'builtin':
        return all.builtin;
      case 'community':
        return all.community;
      case 'installed':
        return all.community.filter((r) => r.installed);
      case 'mine':
        return all.mine;
      case 'market':
        return all.market;
      default:
        return [...all.builtin, ...all.community, ...all.mine, ...all.market];
    }
  }, [tab, all]);

  const categories = useMemo(
    () => [...new Set(scoped.map((r) => r.category))].sort((a, b) => a.localeCompare(b)),
    [scoped],
  );

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = scoped.filter(
      (r) =>
        (kind === 'all' || r.kind === kind) &&
        (cat === 'all' || r.category === cat) &&
        (!query ||
          r.name.toLowerCase().includes(query) ||
          r.description.toLowerCase().includes(query) ||
          r.author.toLowerCase().includes(query) ||
          r.category.includes(query) ||
          (r.entry?.tags ?? []).some((t) => t.toLowerCase().includes(query))),
    );
    return list.sort((a, b) =>
      sort === 'category'
        ? a.category.localeCompare(b.category) || a.name.localeCompare(b.name)
        : a.name.localeCompare(b.name),
    );
  }, [scoped, q, kind, cat, sort]);

  // keep selection valid; reset when the filters change
  useEffect(() => setSel(0), [tab, q, kind, cat, sort]);
  useEffect(() => {
    listRef.current?.querySelector('li.sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel, rows]);
  useEffect(() => {
    if (cat !== 'all' && !categories.includes(cat)) setCat('all');
  }, [categories, cat]);

  const selected: Row | undefined = rows[Math.min(sel, rows.length - 1)];
  const addSelected = async () => {
    if (!selected) return;
    if (selected.origin === 'builtin' && selected.builtin) props.onAddBuiltin(selected.builtin.id);
    else if (selected.origin === 'market' && selected.listing)
      return; // chosen in its detail pane
    else if (selected.origin === 'market' && selected.feed)
      props.onToggleMarket(selected.feed.listing.id, !marketOn(selected.feed, props.marketEnabled));
    else {
      const spec = await specFor(selected, catalogue).catch(() => null);
      if (spec) props.onAddScript(spec);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const inList = t.closest('.lib-list') !== null;
    const inField =
      !inList && (t.tagName === 'SELECT' || t.tagName === 'BUTTON' || t.tagName === 'A');
    if (inField) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((s) => Math.min(rows.length - 1, s + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void addSelected();
    }
  };

  const counts: Record<LibraryTab, number | null> = {
    all: null,
    builtin: all.builtin.length,
    community: catalogue ? all.community.length : null,
    installed: Object.keys(local.installed).length,
    mine: local.mine.length,
    market: props.market.status === 'ready' ? all.market.length : null,
  };

  const marketEmpty =
    tab === 'market' && rows.length === 0 && !q && kind === 'all' && cat === 'all';

  return (
    <Modal
      title="Indicators & Strategies"
      onClose={props.onClose}
      width={980}
      testId="library-dialog"
    >
      <p className="lib-tagline">
        Free and open source, runs on your device, no account needed. Marketplace listings appear
        when you are signed in.
      </p>
      <div className="search-field big">
        <Icon name="search" size={18} />
        <input
          placeholder="Search indicators and strategies"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          data-testid="library-search"
          aria-label="Search indicators and strategies"
        />
      </div>
      <div className="lib-filters">
        <div className="seg" role="group" aria-label="Kind">
          {(['all', 'indicator', 'strategy'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={kind === k ? 'active' : ''}
              onClick={() => setKind(k)}
            >
              {k === 'all' ? 'All' : k === 'indicator' ? 'Indicators' : 'Strategies'}
            </button>
          ))}
        </div>
        <label className="lib-sort">
          <span>Sort</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as 'name' | 'category')}>
            <option value="name">Name</option>
            <option value="category">Category</option>
          </select>
        </label>
        <div className="lib-chips" role="group" aria-label="Category">
          <button
            type="button"
            className={cat === 'all' ? 'active' : ''}
            onClick={() => setCat('all')}
          >
            All categories
          </button>
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              className={cat === c ? 'active' : ''}
              onClick={() => setCat(c)}
            >
              {catLabel(c)}
            </button>
          ))}
        </div>
      </div>
      <div className="lib-layout" onKeyDown={onKeyDown}>
        <nav className="lib-nav" aria-label="Library sections">
          {NAV.map((n) => (
            <button
              type="button"
              key={n.id}
              data-testid={`library-tab-${n.id}`}
              className={n.id === tab ? 'active' : ''}
              onClick={() => setTab(n.id)}
            >
              <span>{n.label}</span>
              {counts[n.id] !== null && <small>{counts[n.id]}</small>}
            </button>
          ))}
          <a href={props.browseUrl} target="_blank" rel="noreferrer" className="lib-nav-link">
            Browse marketplace <Icon name="external" size={13} />
          </a>
        </nav>
        <ul className="lib-list" ref={listRef} role="listbox" aria-label="Results">
          {tab === 'community' && state.status === 'loading' && (
            <li className="lib-msg">Loading the library…</li>
          )}
          {rows.map((r, i) => {
            const upd =
              r.installed && r.entry && isNewerVersion(r.entry.version, r.installed.version);
            return (
              <li
                key={r.key}
                data-testid={`library-item-${r.key}`}
                className={i === Math.min(sel, rows.length - 1) ? 'sel' : ''}
                role="option"
                aria-selected={i === Math.min(sel, rows.length - 1)}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setSel(i)}
                  onDoubleClick={() => void addSelected()}
                >
                  <span className="lib-row-main">
                    <b>{r.name}</b>
                    <small>{r.description}</small>
                    <span className="lib-row-meta">
                      {r.author} · {catLabel(r.category)}
                    </span>
                  </span>
                  <span className="lib-row-tags">
                    {upd && <span className="lib-badge upd">Update</span>}
                    {r.installed && !upd && <span className="lib-badge">Installed</span>}
                    {r.origin === 'market' && (
                      <span className="lib-badge mk-tag" data-testid="marketplace-tag">
                        Marketplace
                      </span>
                    )}
                    {r.listing && isPaidListing(r.listing) && (
                      <span className="lib-badge mk-paid">
                        {(r.listing.price_cents ?? 0) > 0 ? 'Paid' : 'Closed'}
                      </span>
                    )}
                    {tab === 'all' && (r.origin === 'builtin' || r.origin === 'mine') && (
                      <span className="lib-badge">
                        {r.origin === 'builtin' ? 'Built-in' : 'Mine'}
                      </span>
                    )}
                    <span className={`lib-kind ${r.kind}`}>{r.kind}</span>
                  </span>
                </button>
              </li>
            );
          })}
          {rows.length === 0 && !(tab === 'community' && state.status === 'loading') && (
            <li className="lib-msg">
              {marketEmpty ? (
                <MarketEmpty props={props} listings={listings} />
              ) : tab === 'installed' && !q ? (
                'Nothing installed yet. Install a script from Community and it works offline.'
              ) : tab === 'mine' && !q ? (
                'No scripts of your own yet. Open the Editor tab at the bottom to write one.'
              ) : (
                `Nothing matches${q ? ` “${q}”` : ''}.`
              )}
            </li>
          )}
        </ul>
        {selected ? (
          <Detail
            row={selected}
            catalogue={catalogue}
            marketEnabled={props.marketEnabled}
            browseUrl={props.browseUrl}
            props={props}
          />
        ) : (
          <div className="lib-detail empty-detail">
            <p className="empty">Pick something to see details.</p>
          </div>
        )}
      </div>
      <div className="lib-foot">
        <span className={`lib-src-chip ${catalogue?.source ?? ''}`}>
          {state.status === 'loading'
            ? 'Checking the live library…'
            : state.status === 'error'
              ? `Library unavailable: ${state.message}`
              : catalogue?.source === 'live'
                ? `Live library · ${catalogue.baseUrl.replace(/^https?:\/\//, '')}`
                : `Offline snapshot${catalogue?.snapshot?.commit ? ` (${catalogue.snapshot.commit.slice(0, 7)})` : ''} · live library unreachable${catalogue?.reason ? ` (${catalogue.reason})` : ''}`}
        </span>
        {catalogue?.source === 'snapshot' && (
          <button type="button" className="btn small" onClick={reload}>
            Retry
          </button>
        )}
        <span className="spacer" />
        <a href={LIBRARY_README_URL} target="_blank" rel="noreferrer">
          Share your script with the community <Icon name="external" size={12} />
        </a>
      </div>
    </Modal>
  );
}

function MarketEmpty({
  props,
  listings,
}: {
  props: LibraryProps;
  listings: { status: string; message: string };
}) {
  const s = props.market;
  return (
    <span className="lib-market-empty">
      <b>The Marketplace needs an Openwick account.</b>
      <br />
      {s.status === 'ready'
        ? listings.status === 'error'
          ? `Could not load the listings: ${listings.message}`
          : listings.status === 'loading'
            ? 'Loading the listings…'
            : 'No listings yet.'
        : s.status === 'loading'
          ? 'Checking your account…'
          : s.status === 'error'
            ? `Could not reach the marketplace: ${s.message}`
            : 'Sign in or connect to Openwick to browse the marketplace here. Everything else in this window works without an account and stays on your device.'}
      <br />
      {props.loginUrl && s.status === 'signed-out' && <a href={props.loginUrl}>Sign in</a>}
    </span>
  );
}

async function specFor(row: Row, catalogue: Catalogue | null): Promise<AddScriptSpec> {
  if (row.mine)
    return toAddSpec(
      `my:${row.mine.id}`,
      row.mine.name,
      row.mine.kind,
      '',
      row.mine.source,
      extractParams(row.mine.source),
    );
  if (row.installed)
    return toAddSpec(
      `lib:${row.installed.id}`,
      row.installed.name,
      row.installed.kind,
      row.installed.version,
      row.installed.source,
      row.installed.params,
    );
  if (!row.entry || !catalogue) throw new Error('not available');
  const src = await fetchScriptSource(catalogue, row.entry);
  return toAddSpec(
    `lib:${row.entry.id}`,
    row.entry.name,
    row.entry.kind,
    row.entry.version,
    src,
    row.entry.params,
  );
}
