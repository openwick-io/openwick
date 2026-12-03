import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ChartType } from '@openwick/chart';
import { CURATED_SYMBOLS, TIMEFRAMES, type Timeframe } from '../data';
import { SYMBOL_RE } from '../state/workspace';
import type { MarketState } from '../state/useMarketplace';
import { Icon, type IconName } from './icons';
import { Logo } from './Logo';
import { IconButton, useDismiss } from './ui';

export const CHART_TYPE_META: Record<ChartType, { label: string; icon: IconName }> = {
  candles: { label: 'Candles', icon: 'candles' },
  hollow: { label: 'Hollow candles', icon: 'hollow' },
  bars: { label: 'Bars (OHLC)', icon: 'bars' },
  line: { label: 'Line', icon: 'line' },
  area: { label: 'Area', icon: 'area' },
  'heikin-ashi': { label: 'Heikin-Ashi', icon: 'heikin' },
};

export const TF_LABEL: Record<Timeframe, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1D',
};

const TF_LONG: Record<Timeframe, string> = {
  '1m': '1 minute',
  '5m': '5 minutes',
  '15m': '15 minutes',
  '1h': '1 hour',
  '4h': '4 hours',
  '1d': '1 day',
};

function SymbolSearch({ symbol, onSelect }: { symbol: string; onSelect: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);

  const items = useMemo(() => {
    const query = q.trim().toUpperCase();
    const list = CURATED_SYMBOLS.filter(
      (s) =>
        !query ||
        s.symbol.includes(query) ||
        s.name.toUpperCase().includes(query) ||
        s.base.startsWith(query),
    ).map((s) => ({ symbol: s.symbol, name: s.name, custom: false }));
    const free = query.endsWith('USDT') || query.length > 6 ? query : `${query}USDT`;
    if (query && SYMBOL_RE.test(free) && !list.some((s) => s.symbol === free))
      list.unshift({ symbol: free, name: 'Open this Binance symbol', custom: true });
    return list;
  }, [q]);

  const choose = (s: string) => {
    onSelect(s);
    setOpen(false);
    setQ('');
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHi((h) => Math.min(items.length - 1, h + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHi((h) => Math.max(0, h - 1));
    } else if (e.key === 'Enter') {
      const it = items[hi];
      if (it) choose(it.symbol);
    }
  };

  return (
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
        <span className="symbol-name">{symbol}</span>
      </button>
      {open && (
        <div className="popover symbol-pop">
          <div className="search-field">
            <Icon name="search" size={16} />
            <input
              autoFocus
              placeholder="Search symbol, e.g. SOL or PEPEUSDT"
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
          <div className="symbol-list" role="listbox">
            {items.map((it, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === hi}
                key={it.symbol}
                className={`symbol-row${i === hi ? ' hi' : ''}${it.symbol === symbol ? ' current' : ''}`}
                onMouseEnter={() => setHi(i)}
                onClick={() => choose(it.symbol)}
              >
                <span className="coin-badge">{it.symbol.replace(/USDT$/, '').slice(0, 4)}</span>
                <span className="symbol-row-main">
                  <b>{it.symbol}</b>
                  <small>{it.name}</small>
                </span>
                <span className="symbol-row-ex">{it.custom ? 'custom' : 'Binance spot'}</span>
              </button>
            ))}
            {items.length === 0 && <p className="empty">No matching symbol</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function IntervalPicker({
  value,
  onChange,
}: {
  value: Timeframe;
  onChange: (t: Timeframe) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  return (
    <div className="tf-group" role="group" aria-label="Interval">
      {TIMEFRAMES.map((tf) => (
        <button
          type="button"
          key={tf}
          className={`tf-btn${tf === value ? ' active' : ''}`}
          aria-pressed={tf === value}
          onClick={() => onChange(tf)}
          data-tip={TF_LONG[tf]}
        >
          {TF_LABEL[tf]}
        </button>
      ))}
      <div className="popover-anchor" ref={ref}>
        <button
          type="button"
          className="tf-more icon-btn"
          aria-label="All intervals"
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name="chevronDown" size={16} />
        </button>
        {open && (
          <div className="popover menu">
            <div className="menu-title">Minutes</div>
            {(['1m', '5m', '15m'] as Timeframe[]).map((tf) => (
              <MenuItem
                key={tf}
                active={tf === value}
                onClick={() => (onChange(tf), setOpen(false))}
              >
                {TF_LONG[tf]}
              </MenuItem>
            ))}
            <div className="menu-title">Hours</div>
            {(['1h', '4h'] as Timeframe[]).map((tf) => (
              <MenuItem
                key={tf}
                active={tf === value}
                onClick={() => (onChange(tf), setOpen(false))}
              >
                {TF_LONG[tf]}
              </MenuItem>
            ))}
            <div className="menu-title">Days</div>
            <MenuItem active={value === '1d'} onClick={() => (onChange('1d'), setOpen(false))}>
              {TF_LONG['1d']}
            </MenuItem>
          </div>
        )}
      </div>
    </div>
  );
}

export function MenuItem({
  children,
  active,
  icon,
  onClick,
  danger,
}: {
  children: ReactNode;
  active?: boolean;
  icon?: IconName;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className={`menu-item${active ? ' active' : ''}${danger ? ' danger' : ''}`}
      onClick={onClick}
    >
      {icon && <Icon name={icon} size={18} />}
      <span>{children}</span>
      {active && <Icon name="check" size={16} className="menu-check" />}
    </button>
  );
}

function ChartTypeMenu({
  value,
  onChange,
}: {
  value: ChartType;
  onChange: (t: ChartType) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  return (
    <div className="popover-anchor" ref={ref}>
      <IconButton
        icon={CHART_TYPE_META[value].icon}
        label={`Chart type: ${CHART_TYPE_META[value].label}`}
        onClick={() => setOpen((o) => !o)}
        active={open}
      />
      {open && (
        <div className="popover menu">
          {(Object.keys(CHART_TYPE_META) as ChartType[]).map((t) => (
            <MenuItem
              key={t}
              icon={CHART_TYPE_META[t].icon}
              active={t === value}
              onClick={() => {
                onChange(t);
                setOpen(false);
              }}
            >
              {CHART_TYPE_META[t].label}
            </MenuItem>
          ))}
        </div>
      )}
    </div>
  );
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  );
}

function Account({
  market,
  mode,
  loginUrl,
  siteUrl,
  onConnect,
  onDisconnect,
}: {
  market: MarketState;
  mode: 'web' | 'token' | 'mock' | null;
  loginUrl: string | null;
  siteUrl: string;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  if (market.status === 'ready') {
    const u = market.user;
    return (
      <div className="popover-anchor" ref={ref}>
        <button type="button" className="account-btn" onClick={() => setOpen((o) => !o)}>
          <span className="avatar">{initials(u.display_name)}</span>
          <span className="account-name">{u.display_name}</span>
          <Icon name="chevronDown" size={14} />
        </button>
        {open && (
          <div className="popover menu right">
            <div className="menu-head">
              <b>{u.display_name}</b>
              <small>
                @{u.username}
                {mode === 'mock' ? ' · mock marketplace' : mode === 'token' ? ' · API token' : ''}
              </small>
            </div>
            <a className="menu-item" href={`${siteUrl}/library`} target="_blank" rel="noreferrer">
              <Icon name="layers" size={18} />
              <span>My library</span>
            </a>
            <a
              className="menu-item"
              href={`${siteUrl}/strategies`}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name="external" size={18} />
              <span>Browse marketplace</span>
            </a>
            {mode === 'token' && (
              <MenuItem icon="logout" danger onClick={onDisconnect}>
                Disconnect
              </MenuItem>
            )}
          </div>
        )}
      </div>
    );
  }
  if (market.status === 'signed-out' && loginUrl)
    return (
      <a className="btn primary small" href={loginUrl}>
        Sign in
      </a>
    );
  if (market.status === 'loading')
    return <span className="account-loading" aria-label="Loading account" />;
  return (
    <button
      type="button"
      className="btn small"
      onClick={onConnect}
      data-tip="Connect the Openwick marketplace (optional)"
    >
      <Icon name="user" size={16} />
      Connect
    </button>
  );
}

export interface TopBarProps {
  symbol: string;
  timeframe: Timeframe;
  chartType: ChartType;
  canUndo: boolean;
  canRedo: boolean;
  fullscreen: boolean;
  market: MarketState;
  marketMode: 'web' | 'token' | 'mock' | null;
  loginUrl: string | null;
  siteUrl: string;
  live: string;
  onSymbol(s: string): void;
  onTimeframe(t: Timeframe): void;
  onChartType(t: ChartType): void;
  onIndicators(): void;
  onUndo(): void;
  onRedo(): void;
  onScreenshot(): void;
  onFullscreen(): void;
  onSettings(): void;
  onConnect(): void;
  onDisconnect(): void;
}

export function TopBar(p: TopBarProps) {
  return (
    <header className="topbar">
      <Logo withText size={20} />
      <SymbolSearch symbol={p.symbol} onSelect={p.onSymbol} />
      <span className="sep" />
      <IntervalPicker value={p.timeframe} onChange={p.onTimeframe} />
      <span className="sep" />
      <ChartTypeMenu value={p.chartType} onChange={p.onChartType} />
      <button type="button" className="text-btn" onClick={p.onIndicators} data-tip="Indicators (/)">
        <Icon name="indicators" />
        <span>Indicators</span>
      </button>
      <span className="sep" />
      <IconButton icon="undo" label="Undo (Ctrl+Z)" onClick={p.onUndo} disabled={!p.canUndo} />
      <IconButton icon="redo" label="Redo (Ctrl+Y)" onClick={p.onRedo} disabled={!p.canRedo} />
      <span className="spacer" />
      <span className={`live-pill ${p.live}`} data-tip={`Stream: ${p.live}`}>
        <span className="live-dot" />
        {p.live === 'live'
          ? 'Live'
          : p.live === 'connecting'
            ? 'Connecting'
            : p.live === 'reconnecting'
              ? 'Reconnecting'
              : 'Offline'}
      </span>
      <IconButton icon="camera" label="Take a snapshot (PNG)" onClick={p.onScreenshot} />
      <IconButton
        icon={p.fullscreen ? 'exitFullscreen' : 'fullscreen'}
        label={p.fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        onClick={p.onFullscreen}
      />
      <IconButton icon="settings" label="Settings" onClick={p.onSettings} />
      <span className="sep" />
      <Account
        market={p.market}
        mode={p.marketMode}
        loginUrl={p.loginUrl}
        siteUrl={p.siteUrl}
        onConnect={p.onConnect}
        onDisconnect={p.onDisconnect}
      />
    </header>
  );
}
