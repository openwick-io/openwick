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
import { useScriptStore } from '../scripts/store';
import type { AddScriptSpec } from './Library';
import { Icon } from './icons';
import '@openwick/studio/editor.css';
import './marketplace.css';

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

/** Paid or closed-source listings cannot be opened here: they are bought and used on openwick.io. */
export const isPaidListing = (l: ListingSummary): boolean =>
  (l.from_price_cents ?? 0) > 0 || l.source_mode === 'closed';

export const priceLabel = (l: ListingSummary): string =>
  (l.from_price_cents ?? 0) > 0
    ? `${(l.currency ?? 'USD') === 'USD' ? '$' : `${l.currency} `}${((l.from_price_cents ?? 0) / 100).toFixed(2).replace(/\.00$/, '')}`
    : '';

/** Installed (offline) copy of a listing: the id the script store uses. */
export const installedId = (slug: string) => `market:${slug}`;
/** A newer version of the listing than the installed copy. */
export const hasUpdate = (installedVersion: string | undefined, version: number): boolean =>
  installedVersion !== undefined && Number(installedVersion) < version;

const PAGE = 24;

/**
 * The listings of openwick.io, asked page by page: the server does the search, kind filter and sort.
 * Only fetched when `enabled` (signed in and the Marketplace section is open).
 */
export function useMarketBrowse(
  siteUrl: string,
  enabled: boolean,
  query: { q: string; kind?: ListingKind; sort: ListingSort },
) {
  const [items, setItems] = useState<ListingSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [tick, setTick] = useState(0);
  const more = useRef<AbortController | null>(null);
  const { q, kind, sort } = query;

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      setNext(null);
      setStatus('idle');
      return;
    }
    const ctl = new AbortController();
    more.current?.abort();
    setStatus('loading');
    fetchListings(siteUrl, { q, kind, sort, limit: PAGE }, ctl.signal)
      .then((r) => {
        setItems(r.items);
        setNext(r.next_cursor);
        setTotal(r.total);
        setStatus('ready');
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setMessage(errText(e));
        setStatus('error');
      });
    return () => ctl.abort();
  }, [siteUrl, enabled, q, kind, sort, tick]);

  const loadMore = () => {
    if (!next || status === 'loading') return;
    const ctl = new AbortController();
    more.current = ctl;
    setStatus('loading');
    fetchListings(siteUrl, { q, kind, sort, cursor: next, limit: PAGE }, ctl.signal)
      .then((r) => {
        setItems((x) => [...x, ...r.items]);
        setNext(r.next_cursor);
        setStatus('ready');
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setMessage(errText(e));
        setStatus('error');
      });
  };
  return { items, next, total, status, message, loadMore, retry: () => setTick((t) => t + 1) };
}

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

export function ListingView(p: {
  slug: string;
  paid: boolean;
  siteUrl: string;
  onAddScript(spec: AddScriptSpec): void;
  /** Leave out where there is no Studio (phones). */
  onOpenInStudio?(listing: { title: string; files: Record<string, string> }): void;
}) {
  const [l, setL] = useState<ListingDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const { store, state: local } = useScriptStore();
  const inst = local.installed[installedId(p.slug)];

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
      <div className="mk-detail">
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
      <div className="mk-detail">
        <p className="lib-msg">Loading…</p>
      </div>
    );

  const files = p.paid ? null : listingFiles(l);
  const single = files && Object.keys(files).length === 1 ? files['main.star'] : undefined;
  const eq = normalise((l.sample?.equity ?? []).map((x) => x[1]));
  const st = l.sample?.stats;
  const link = `${p.siteUrl}/s/${encodeURIComponent(l.slug)}`;
  return (
    <div className="mk-detail" data-testid="market-detail">
      <div className="mk-by">
        by {l.creator.display_name || l.creator.username} · v{l.version}
        {l.license && <span className="lib-badge">{l.license}</span>}
        {!!l.creator.founder && (
          <span className="lib-badge founder" data-testid="founder-badge">
            Founding creator No. {l.creator.founder}
          </span>
        )}
      </div>
      <div className="mk-actions">
        {p.paid && (
          <a
            className="btn primary"
            href={link}
            target="_blank"
            rel="noreferrer"
            data-testid="market-open-web"
          >
            Open on openwick.io <Icon name="external" size={13} />
          </a>
        )}
        {single !== undefined && (
          <button
            type="button"
            className="btn primary"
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
        {files && p.onOpenInStudio && (
          <button
            type="button"
            className={single === undefined ? 'btn primary' : 'btn'}
            data-testid="market-open-studio"
            onClick={() => p.onOpenInStudio?.({ title: l.title, files })}
          >
            Open in Studio
          </button>
        )}
        {single !== undefined &&
          (inst && !hasUpdate(inst.version, l.version) ? (
            <button type="button" className="btn installed" disabled>
              Installed ✓
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              data-testid="market-install"
              onClick={() =>
                store.installRemote({
                  id: installedId(l.slug),
                  name: l.title,
                  kind: l.kind,
                  category: l.tags?.[0] ?? 'marketplace',
                  version: String(l.version),
                  author: l.creator.display_name || l.creator.username,
                  license: l.license ?? '',
                  description: l.summary,
                  sha256: '',
                  source: single,
                  params: extractParams(single),
                })
              }
            >
              {inst ? `Update to v${l.version}` : 'Install'}
            </button>
          ))}
        {inst && (
          <button type="button" className="btn danger" onClick={() => store.uninstall(inst.id)}>
            Uninstall
          </button>
        )}
        {!p.paid && (
          <a href={link} target="_blank" rel="noreferrer" className="mk-link">
            View on openwick.io <Icon name="external" size={12} />
          </a>
        )}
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
        <p className="mk-note">
          {p.paid
            ? 'This is a paid or closed-source listing. Get it on openwick.io; it opens in your browser.'
            : 'The author has not shared the code of this listing.'}
        </p>
      )}
    </div>
  );
}
