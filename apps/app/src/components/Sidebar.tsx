import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import {
  formatCompact,
  formatCrosshairTime,
  formatValue,
  pricePrecision,
  toolDef,
  type Candle,
  type Drawing,
} from '@openwick/chart';
import {
  SOURCES,
  completeSymbolInput,
  createStreamingProvider,
  displaySymbol,
  normalizeSymbolId,
  sourceOf,
  symbolParts,
  type Ticker,
} from '../data';
import { useCrosshairIndex } from '../state/crosshair';
import type { SidebarTab } from '../state/workspace';
import type { MarketState } from '../state/useMarketplace';
import type { FeedItem, SignalEvent, SignalStreamStatus } from '../market';
import type { ComputedStudy } from '../studies/build';
import { ToolIcon } from './ToolIcon';
import { Icon, type IconName } from './icons';
import { fmt } from './Legend';
import { IconButton, Switch } from './ui';

const TABS: { id: SidebarTab; icon: IconName; label: string }[] = [
  { id: 'watchlist', icon: 'watchlist', label: 'Watchlist' },
  { id: 'order', icon: 'trade', label: 'Order' },
  { id: 'signals', icon: 'signal', label: 'Signals' },
  { id: 'objects', icon: 'layers', label: 'Object tree' },
  { id: 'data', icon: 'data', label: 'Data window' },
  { id: 'alerts', icon: 'bell', label: 'Alerts' },
];

export function SidebarTabs(p: {
  tab: SidebarTab | null;
  onTab(t: SidebarTab | null): void;
  signalBadge: number;
  alertBadge?: number;
}) {
  return (
    <nav className="tabstrip" aria-label="Panels">
      {TABS.map((t) => (
        <IconButton
          key={t.id}
          icon={t.icon}
          label={t.label}
          active={p.tab === t.id}
          onClick={() => p.onTab(p.tab === t.id ? null : t.id)}
          size={20}
          tipSide="left"
          testId={t.id === 'alerts' ? 'alerts-tab' : t.id === 'order' ? 'order-tab' : undefined}
        >
          {t.id === 'alerts' && (p.alertBadge ?? 0) > 0 && (
            <span className="tab-badge" data-testid="alerts-badge">
              {(p.alertBadge ?? 0) > 99 ? '99+' : p.alertBadge}
            </span>
          )}
          {t.id === 'signals' && p.signalBadge > 0 && (
            <span className="tab-badge">{p.signalBadge > 99 ? '99+' : p.signalBadge}</span>
          )}
        </IconButton>
      ))}
    </nav>
  );
}

export function Panel({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <header className="panel-head">
        <h3>{title}</h3>
        <span className="panel-actions">{actions}</span>
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

// ------------------------------------------------------------------ watchlist

export function Watchlist(p: {
  symbols: string[];
  current: string;
  demo: boolean;
  onSelect(s: string): void;
  onAdd(s: string): void;
  onRemove(s: string): void;
}) {
  const [ticks, setTicks] = useState<Record<string, Ticker>>({});
  const [flash, setFlash] = useState<Record<string, 'up' | 'down'>>({});
  const prev = useRef<Record<string, number>>({});
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const key = p.symbols.join(',');

  useEffect(() => {
    if (!key) return;
    const stream = createStreamingProvider(p.demo);
    let pending: Record<string, Ticker> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = {};
      const fl: Record<string, 'up' | 'down'> = {};
      for (const t of Object.values(batch)) {
        const before = prev.current[t.symbol];
        if (before !== undefined && t.last !== before)
          fl[t.symbol] = t.last > before ? 'up' : 'down';
        prev.current[t.symbol] = t.last;
      }
      setTicks((s) => ({ ...s, ...batch }));
      if (Object.keys(fl).length) setFlash((f) => ({ ...f, ...fl }));
    };
    const stop = stream.subscribeTickers(key.split(','), (t) => {
      pending[t.symbol] = t;
      timer ??= setTimeout(flush, 300);
    });
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [key, p.demo]);

  useEffect(() => {
    if (!Object.keys(flash).length) return;
    const t = setTimeout(() => setFlash({}), 600);
    return () => clearTimeout(t);
  }, [flash]);

  const add = () => {
    // `SOL` completes with the quote of the chart's source; `bybit:ETHUSDT` picks the source.
    const s = completeSymbolInput(draft, sourceOf(p.current));
    if (s) p.onAdd(s);
    setDraft('');
    setAdding(false);
  };

  return (
    <Panel
      title="Watchlist"
      actions={
        <IconButton
          icon="plus"
          label="Add symbol"
          onClick={() => setAdding((a) => !a)}
          size={16}
          tipSide="left"
        />
      }
    >
      {adding && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            autoFocus
            placeholder="Symbol, e.g. SOL"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => !draft && setAdding(false)}
            aria-label="Add symbol"
          />
        </form>
      )}
      <table className="wl">
        <thead>
          <tr>
            <th>Symbol</th>
            <th>Last</th>
            <th>Chg%</th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {p.symbols.map((s) => {
            const t = ticks[s];
            const dir = t ? (t.changePct >= 0 ? 'up' : 'down') : '';
            return (
              <tr
                key={s}
                className={`${s === p.current ? 'current' : ''} ${flash[s] ? `flash-${flash[s]}` : ''}`}
                onClick={() => p.onSelect(s)}
                data-testid={`watch-row-${s}`}
              >
                <td>
                  <span className="coin-dot" style={{ background: `hsl(${hue(s)} 65% 55%)` }} />
                  {symbolParts(s).base}
                  {symbolParts(s).quote && <small>/{symbolParts(s).quote}</small>}
                  {sourceOf(s) !== 'binance' && (
                    <small className="source-tag" title={SOURCES[sourceOf(s)].label}>
                      {SOURCES[sourceOf(s)].short}
                    </small>
                  )}
                </td>
                <td className="num">{t ? formatValue(t.last, pricePrecision(t.last)) : '—'}</td>
                <td className={`num ${dir}`}>
                  {t ? `${t.changePct >= 0 ? '+' : ''}${t.changePct.toFixed(2)}%` : '—'}
                </td>
                <td className="rm">
                  <button
                    type="button"
                    className="row-remove"
                    aria-label={`Remove ${s}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      p.onRemove(s);
                    }}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {p.symbols.length === 0 && <p className="empty">Your watchlist is empty.</p>}
    </Panel>
  );
}

function hue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

// ------------------------------------------------------------------ signals

export function sideClass(side: string): string {
  return side === 'buy' ? 'up' : side === 'sell' ? 'down' : 'neutral';
}

export function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function SignalsPanel(p: {
  market: MarketState;
  mode: 'web' | 'token' | 'mock' | null;
  feed: FeedItem[];
  log: SignalEvent[];
  enabled: Record<string, boolean>;
  stream: SignalStreamStatus;
  browseUrl: string;
  loginUrl: string | null;
  symbol: string;
  onToggle(id: string, on: boolean): void;
  onConnect(): void;
  onRetry(): void;
  onSymbol(s: string): void;
}) {
  const browse = (
    <a className="btn small block" href={p.browseUrl} target="_blank" rel="noreferrer">
      <Icon name="external" size={15} /> Browse marketplace
    </a>
  );
  if (p.market.status !== 'ready') {
    return (
      <Panel title="Signals">
        <div className="promo">
          <div className="promo-icon">
            <Icon name="signal" size={26} />
          </div>
          <h4>Strategy signals on your chart</h4>
          <p>
            Optional: connect an Openwick account to see signals from strategies you subscribe to
            and indicators computed on our servers. Charting works fully without an account.
          </p>
          {p.market.status === 'loading' && <p className="muted">Checking your account…</p>}
          {p.market.status === 'error' && (
            <p className="error-text">
              Marketplace unavailable: {p.market.message}{' '}
              <button type="button" className="link" onClick={p.onRetry}>
                Retry
              </button>
            </p>
          )}
          {p.market.status === 'signed-out' && p.loginUrl ? (
            <a className="btn primary small block" href={p.loginUrl}>
              Sign in
            </a>
          ) : (
            p.market.status !== 'loading' && (
              <button type="button" className="btn primary small block" onClick={p.onConnect}>
                Connect marketplace
              </button>
            )
          )}
          {browse}
        </div>
      </Panel>
    );
  }
  const strategies = p.feed.filter((f) => f.kind === 'strategy');
  const indicators = p.feed.filter((f) => f.kind === 'indicator');
  const isOn = (f: FeedItem) =>
    f.kind === 'strategy' ? p.enabled[f.listing.id] !== false : p.enabled[f.listing.id] === true;
  const row = (f: FeedItem) => (
    <li key={f.listing.id} className="sub-row">
      <div className="sub-main">
        <b>{f.listing.title}</b>
        <small>
          {f.listing.creator.display_name} ·{' '}
          {f.symbols.includes('*') ? 'any symbol' : f.symbols.join(', ')} · {f.timeframe}
        </small>
        <span className={`status-chip ${f.status === 'active' ? 'ok' : 'warn'}`}>
          {f.status.replace('_', ' ')}
        </span>
      </div>
      <Switch
        checked={isOn(f)}
        onChange={(v) => p.onToggle(f.listing.id, v)}
        label={`Show ${f.listing.title} on chart`}
      />
    </li>
  );
  return (
    <Panel
      title="Signals"
      actions={
        <span
          className={`stream-dot ${p.stream}`}
          data-tip={`Signal stream: ${p.stream}`}
          data-tip-side="left"
        />
      }
    >
      <h4 className="sub-head">Strategies</h4>
      {strategies.length ? (
        <ul className="sub-list">{strategies.map(row)}</ul>
      ) : (
        <p className="empty">No strategy subscriptions.</p>
      )}
      <h4 className="sub-head">Indicators</h4>
      {indicators.length ? (
        <ul className="sub-list">{indicators.map(row)}</ul>
      ) : (
        <p className="empty">No indicator subscriptions.</p>
      )}
      <h4 className="sub-head">Latest signals</h4>
      <ul className="sig-list">
        {p.log.slice(0, 30).map((s) => (
          <li
            key={s.id}
            className={normalizeSymbolId(s.symbol) === p.symbol ? 'current' : ''}
            onClick={() => p.onSymbol(s.symbol)}
          >
            <span className={`side-chip ${sideClass(s.side)}`}>{s.side}</span>
            <span className="sig-main">
              <b>{s.symbol}</b>{' '}
              <span className="num">{formatValue(s.price, pricePrecision(s.price))}</span>
              <small>{s.listing_title}</small>
            </span>
            <small className="muted">{timeAgo(s.created_at)}</small>
          </li>
        ))}
        {p.log.length === 0 && <p className="empty">Waiting for live signals…</p>}
      </ul>
      {browse}
    </Panel>
  );
}

// ------------------------------------------------------------------ object tree

function drawingMeta(type: Drawing['type']): { label: string } {
  return { label: toolDef(type).label };
}

export function ObjectTree(p: {
  drawings: Drawing[];
  studies: ComputedStudy[];
  selected: string | null;
  onSelectDrawing(id: string): void;
  onToggleDrawing(id: string): void;
  onRemoveDrawing(id: string): void;
  onToggleStudy(id: string): void;
  onStudySettings(id: string): void;
  onRemoveStudy(id: string): void;
}) {
  return (
    <Panel title="Object tree">
      <h4 className="sub-head">Indicators</h4>
      <ul className="obj-list">
        {p.studies.map((s) => (
          <li key={s.id} className={s.visible ? '' : 'dim'}>
            <Icon name={s.listingId ? 'signal' : 'indicators'} size={16} />
            <span className="obj-name">{s.title}</span>
            <span className="obj-actions">
              <button
                type="button"
                aria-label="Toggle visibility"
                data-tip={s.visible ? 'Hide' : 'Show'}
                onClick={() => p.onToggleStudy(s.id)}
              >
                <Icon name={s.visible ? 'eye' : 'eyeOff'} size={15} />
              </button>
              {(s.config || s.scriptId) && (
                <button
                  type="button"
                  aria-label="Settings"
                  data-tip="Settings"
                  onClick={() => p.onStudySettings(s.id)}
                >
                  <Icon name="settings" size={15} />
                </button>
              )}
              <button
                type="button"
                aria-label="Remove"
                data-tip="Remove"
                onClick={() => p.onRemoveStudy(s.id)}
              >
                <Icon name="trash" size={15} />
              </button>
            </span>
          </li>
        ))}
        {p.studies.length === 0 && <p className="empty">No indicators.</p>}
      </ul>
      <h4 className="sub-head">Drawings</h4>
      <ul className="obj-list">
        {p.drawings.map((d) => {
          const m = drawingMeta(d.type);
          return (
            <li
              key={d.id}
              className={`${d.hidden ? 'dim' : ''} ${p.selected === d.id ? 'selected' : ''}`}
              onClick={() => p.onSelectDrawing(d.id)}
            >
              <span style={{ color: d.color, display: 'inline-flex' }}>
                <ToolIcon type={d.type} size={16} />
              </span>
              <span className="obj-name">
                {d.type === 'text' && d.text ? `“${d.text}”` : m.label}
              </span>
              <span className="obj-actions">
                <button
                  type="button"
                  aria-label="Toggle visibility"
                  data-tip={d.hidden ? 'Show' : 'Hide'}
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onToggleDrawing(d.id);
                  }}
                >
                  <Icon name={d.hidden ? 'eyeOff' : 'eye'} size={15} />
                </button>
                <button
                  type="button"
                  aria-label="Remove"
                  data-tip="Remove"
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onRemoveDrawing(d.id);
                  }}
                >
                  <Icon name="trash" size={15} />
                </button>
              </span>
            </li>
          );
        })}
        {p.drawings.length === 0 && <p className="empty">No drawings on this symbol.</p>}
      </ul>
    </Panel>
  );
}

// ------------------------------------------------------------------ data window

export function DataWindow(p: {
  candlesRef: MutableRefObject<Candle[]>;
  version: number;
  interval: number;
  studies: ComputedStudy[];
  pricePrec: number;
  symbol: string;
  /** Layout cell whose crosshair to follow (default 0). */
  cell?: number;
}) {
  const hoverIndex = useCrosshairIndex(p.cell ?? 0);
  const candles = p.candlesRef.current;
  const index = hoverIndex ?? candles.length - 1;
  const c = candles[index];
  const prev = candles[index - 1];
  const row = (k: string, v: string, cls = '') => (
    <div className="dw-row" key={k}>
      <span>{k}</span>
      <span className={`num ${cls}`}>{v}</span>
    </div>
  );
  const chg = c && prev ? c.close - prev.close : 0;
  return (
    <Panel title="Data window">
      <div className="dw-group">
        <div className="dw-title">{displaySymbol(p.symbol)}</div>
        {c ? (
          <>
            {row('Date', formatCrosshairTime(c.time, p.interval))}
            {row('Open', formatValue(c.open, p.pricePrec))}
            {row('High', formatValue(c.high, p.pricePrec))}
            {row('Low', formatValue(c.low, p.pricePrec))}
            {row('Close', formatValue(c.close, p.pricePrec), c.close >= c.open ? 'up' : 'down')}
            {row(
              'Change',
              prev
                ? `${chg >= 0 ? '+' : ''}${formatValue(chg, p.pricePrec)} (${((chg / prev.close) * 100).toFixed(2)}%)`
                : '—',
              chg >= 0 ? 'up' : 'down',
            )}
            {row('Volume', formatCompact(c.volume))}
          </>
        ) : (
          <p className="empty">No data</p>
        )}
      </div>
      {p.studies.map((s) => (
        <div className="dw-group" key={s.id}>
          <div className="dw-title">{s.title}</div>
          {s.outputs.map((o) => (
            <div className="dw-row" key={o.key}>
              <span>
                <i className="swatch" style={{ background: o.color }} />
                {o.label}
              </span>
              <span className="num">{fmt(o.values[index], s.precision, p.pricePrec)}</span>
            </div>
          ))}
        </div>
      ))}
    </Panel>
  );
}
