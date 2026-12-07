import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkline, highlightLine, lineModes } from '@openwick/studio';
import {
  fetchListing,
  fetchListings,
  listingFiles,
  normalise,
  type ListingDetail,
  type ListingKind,
  type ListingSort,
  type ListingSummary,
} from '../market/listings';
import { extractParams } from '../scripts/header';
import type { AddScriptSpec } from './Library';
import { Icon } from './icons';
import { Modal } from './ui';
import '@openwick/studio/editor.css';
import './marketplace.css';

const SORTS: { id: ListingSort; label: string }[] = [
  { id: 'newest', label: 'Newest' },
  { id: 'forks', label: 'Most forked' },
  { id: 'name', label: 'Name' },
];

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

/** Read-only code with the Studio's highlighting; a tab per file when the listing has several. */
function Files({ files }: { files: Record<string, string> }) {
  const paths = useMemo(
    () =>
      Object.keys(files).sort((a, b) =>
        a === 'main.star' ? -1 : b === 'main.star' ? 1 : a.localeCompare(b),
      ),
    [files],
  );
  const [cur, setCur] = useState(paths[0] ?? 'main.star');
  const path = files[cur] !== undefined ? cur : (paths[0] ?? 'main.star');
  const lines = (files[path] ?? '').replace(/\n$/, '').split('\n').slice(0, 1500);
  const modes = useMemo(() => lineModes(lines), [path, files]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="mk-files">
      {paths.length > 1 && (
        <div className="mk-tabs" role="tablist" aria-label="Files">
          {paths.map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={p === path}
              className={p === path ? 'on' : ''}
              onClick={() => setCur(p)}
            >
              {p}
            </button>
          ))}
        </div>
      )}
      <div className="lib-src" role="region" aria-label={`Source of ${path} (read-only)`}>
        {lines.map((l, i) => (
          <div key={i} className="lib-src-line">
            <span className="ln">{i + 1}</span>
            <span className="code">{highlightLine(l, modes[i] ?? '') || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Detail(p: {
  slug: string;
  siteUrl: string;
  onAddScript(spec: AddScriptSpec): void;
  onOpenInStudio(listing: { title: string; files: Record<string, string> }): void;
}) {
  const [l, setL] = useState<ListingDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setL(null);
    setErr(null);
    fetchListing(p.siteUrl, p.slug, ctl.signal)
      .then(setL)
      .catch((e) => !ctl.signal.aborted && setErr(errText(e)));
    return () => ctl.abort();
  }, [p.slug, p.siteUrl, tick]);

  if (err)
    return (
      <div className="lib-detail">
        <p className="mk-error" role="alert">
          {err}
        </p>
        <button type="button" className="btn small" onClick={() => setTick((t) => t + 1)}>
          Try again
        </button>
      </div>
    );
  if (!l)
    return (
      <div className="lib-detail">
        <p className="lib-msg">Loading…</p>
      </div>
    );

  const files = listingFiles(l);
  const single = files && Object.keys(files).length === 1 ? files['main.star'] : undefined;
  const eq = normalise((l.sample?.equity ?? []).map((x) => x[1]));
  const st = l.sample?.stats;
  const link = `${p.siteUrl}/s/${encodeURIComponent(l.slug)}`;
  return (
    <div className="lib-detail" data-testid="market-detail">
      <div className="lib-detail-head">
        <div>
          <h3>{l.title}</h3>
          <div className="mk-by">
            by {l.creator.display_name || l.creator.username} · v{l.version} ·{' '}
            <span className={`lib-kind ${l.kind}`}>{l.kind}</span>
            {l.license && <span className="lib-badge">{l.license}</span>}
          </div>
        </div>
      </div>
      {l.summary && <p className="mk-summary">{l.summary}</p>}
      <div className="mk-actions">
        {files && (
          <button
            type="button"
            className="btn primary"
            data-testid="market-open-studio"
            onClick={() => p.onOpenInStudio({ title: l.title, files })}
          >
            Open in Studio
          </button>
        )}
        {single !== undefined && (
          <button
            type="button"
            className="btn"
            data-testid="market-add-chart"
            onClick={() =>
              p.onAddScript({
                scriptId: `market:${l.slug}`,
                name: l.title,
                kind: l.kind,
                version: String(l.version),
                source: single,
                schema: extractParams(single),
              })
            }
          >
            Add to chart
          </button>
        )}
        <a href={link} target="_blank" rel="noreferrer" className="mk-link">
          View on openwick.io <Icon name="external" size={12} />
        </a>
      </div>
      {files && !single && (
        <p className="mk-note">
          This listing has several files, so it opens in the Studio. Press Run there and use “Show
          on chart” to see its signals.
        </p>
      )}
      {st && (
        <div className="mk-sample" aria-label="Author's test result">
          <span className="mk-sample-t">
            Author's test · {l.sample?.symbol} {l.sample?.interval} ·{' '}
            {l.sample?.bars.toLocaleString()} bars
          </span>
          <div className="mk-stats">
            <span>
              <small>Trades</small>
              <b>{st.trades}</b>
            </span>
            <span>
              <small>Win rate</small>
              <b>{st.win_rate === null ? '–' : `${st.win_rate.toFixed(0)}%`}</b>
            </span>
            <span>
              <small>Net return</small>
              <b className={st.net_return_pct >= 0 ? 'up' : 'down'}>
                {st.net_return_pct >= 0 ? '+' : ''}
                {st.net_return_pct.toFixed(2)}%
              </b>
            </span>
            <span>
              <small>Max drawdown</small>
              <b className="down">-{Math.abs(st.max_drawdown_pct).toFixed(2)}%</b>
            </span>
            {eq.length > 1 && <Sparkline points={eq} width={160} height={34} />}
          </div>
        </div>
      )}
      {l.params.length > 0 && (
        <p className="mk-params">
          Inputs: {l.params.map((x) => `${x.name} (${String(x.def)})`).join(', ')}
        </p>
      )}
      {files ? (
        <Files files={files} />
      ) : (
        <p className="mk-note">The author has not shared the code of this listing.</p>
      )}
    </div>
  );
}

/**
 * Browse the open-source indicators and strategies published on openwick.io. No account is needed to look: open one in
 * the Studio (a local copy you can change) or put a single-file one on the chart.
 */
export function MarketplaceDialog(p: {
  siteUrl: string;
  onClose(): void;
  onAddScript(spec: AddScriptSpec): void;
  onOpenInStudio(listing: { title: string; files: Record<string, string> }): void;
}) {
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [kind, setKind] = useState<'all' | ListingKind>('all');
  const [sort, setSort] = useState<ListingSort>('newest');
  const [items, setItems] = useState<ListingSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const more = useRef<AbortController | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDq(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const ctl = new AbortController();
    more.current?.abort();
    setLoading(true);
    setErr(null);
    fetchListings(p.siteUrl, { q: dq, kind: kind === 'all' ? undefined : kind, sort }, ctl.signal)
      .then((r) => {
        setItems(r.items);
        setNext(r.next_cursor);
        setTotal(r.total);
        setSel((s) => (s && r.items.some((x) => x.slug === s) ? s : (r.items[0]?.slug ?? null)));
        setLoading(false);
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setErr(errText(e));
        setLoading(false);
      });
    return () => ctl.abort();
  }, [p.siteUrl, dq, kind, sort, tick]);

  const loadMore = () => {
    if (!next) return;
    const ctl = new AbortController();
    more.current = ctl;
    setLoading(true);
    fetchListings(
      p.siteUrl,
      { q: dq, kind: kind === 'all' ? undefined : kind, sort, cursor: next },
      ctl.signal,
    )
      .then((r) => {
        setItems((x) => [...x, ...r.items]);
        setNext(r.next_cursor);
        setLoading(false);
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setErr(errText(e));
        setLoading(false);
      });
  };

  return (
    <Modal title="Marketplace" onClose={p.onClose} width={980} testId="market-dialog">
      <p className="lib-tagline">
        Open-source indicators and strategies from the community. Free, and they run on your device.
      </p>
      <div className="search-field big">
        <Icon name="search" size={18} />
        <input
          placeholder="Search by name, tag or author"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          data-testid="market-search"
          aria-label="Search the marketplace"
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
          <select value={sort} onChange={(e) => setSort(e.target.value as ListingSort)}>
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="lib-layout mk">
        <ul className="lib-list" role="listbox" aria-label="Listings" data-testid="market-list">
          {items.map((l) => (
            <li
              key={l.id}
              className={l.slug === sel ? 'sel' : ''}
              role="option"
              aria-selected={l.slug === sel}
            >
              <button
                type="button"
                onClick={() => setSel(l.slug)}
                data-testid={`market-item-${l.slug}`}
              >
                <span className="lib-row-main">
                  <b>{l.title}</b>
                  <small>{l.summary}</small>
                  <span className="lib-row-meta">
                    {l.creator.display_name || l.creator.username}
                    {l.license ? ` · ${l.license}` : ''}
                    {l.forks ? ` · ${l.forks} fork${l.forks === 1 ? '' : 's'}` : ''}
                  </span>
                </span>
                <span className="lib-row-tags">
                  {normalise(l.preview).length > 1 && (
                    <Sparkline points={normalise(l.preview)} width={64} height={22} />
                  )}
                  <span className={`lib-kind ${l.kind}`}>{l.kind}</span>
                </span>
              </button>
            </li>
          ))}
          {loading && <li className="lib-msg">Loading…</li>}
          {!loading && err && (
            <li className="lib-msg" role="alert">
              {err}{' '}
              <button type="button" className="btn small" onClick={() => setTick((t) => t + 1)}>
                Try again
              </button>
            </li>
          )}
          {!loading && !err && items.length === 0 && (
            <li className="lib-msg">
              {dq || kind !== 'all'
                ? 'Nothing matches your search.'
                : 'No listings yet. Be the first: publish one from the Studio.'}
            </li>
          )}
          {!loading && next && (
            <li className="lib-msg">
              <button
                type="button"
                className="btn small"
                onClick={loadMore}
                data-testid="market-more"
              >
                Show more ({total - items.length} left)
              </button>
            </li>
          )}
        </ul>
        {sel ? (
          <Detail
            slug={sel}
            siteUrl={p.siteUrl}
            onAddScript={p.onAddScript}
            onOpenInStudio={p.onOpenInStudio}
          />
        ) : (
          <div className="lib-detail empty-detail">
            <p className="empty">Pick a listing to see its details and code.</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
