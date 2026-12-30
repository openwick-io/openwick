import type { PlanInfo } from '../cloud/plan';
import type { CloudStatus } from '../cloud/status';
import { CloudButton, PlanBadge } from './Cloud';
import { useRef, useState, type ReactNode } from 'react';
import type { ChartType } from '@openwick/chart';
import {
  TF_LABEL,
  TF_LONG,
  TIMEFRAME_GROUPS,
  sanitizeFavourites,
  unsupportedReason,
  type Timeframe,
} from '../data';
import { SymbolSearch } from './DataSourceSearch';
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

function IntervalPicker({
  value,
  favourites,
  onChange,
  onFavourites,
  symbol,
  supported,
}: {
  value: Timeframe;
  favourites: Timeframe[];
  onChange: (t: Timeframe) => void;
  onFavourites: (f: Timeframe[]) => void;
  /** Bar sizes the symbol's data source offers; the others are greyed out. */
  symbol?: string;
  supported?: readonly Timeframe[];
}) {
  const off = (tf: Timeframe) => !!supported && !supported.includes(tf);
  const why = (tf: Timeframe) => (symbol ? unsupportedReason(symbol, tf) : 'Not available');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  const pinned = favourites.includes(value) ? favourites : [...favourites, value];
  const toggleStar = (tf: Timeframe) =>
    onFavourites(
      favourites.includes(tf)
        ? favourites.filter((f) => f !== tf)
        : sanitizeFavourites([...favourites, tf]),
    );
  return (
    <div className="tf-group" role="group" aria-label="Interval">
      {pinned.map((tf) => (
        <button
          type="button"
          key={tf}
          className={`tf-btn${tf === value ? ' active' : ''}${off(tf) ? ' source-disabled' : ''}`}
          aria-pressed={tf === value}
          onClick={() => !off(tf) && onChange(tf)}
          aria-disabled={off(tf) || undefined}
          data-tip={off(tf) ? `${TF_LONG[tf]}: ${why(tf)}` : TF_LONG[tf]}
          data-testid={`tf-${tf}`}
        >
          {TF_LABEL[tf]}
        </button>
      ))}
      <div className="popover-anchor" ref={ref}>
        <button
          type="button"
          className="tf-more icon-btn"
          aria-label="All intervals"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          data-testid="tf-menu-button"
        >
          <Icon name="chevronDown" size={16} />
        </button>
        {open && (
          <div className="popover menu tf-menu" role="menu" aria-label="All intervals">
            {TIMEFRAME_GROUPS.map((g) => (
              <div key={g.title} role="group" aria-label={g.title}>
                <div className="menu-title">{g.title}</div>
                {g.items.map((tf) => {
                  const starred = favourites.includes(tf);
                  return (
                    <div className="tf-row" key={tf}>
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={tf === value}
                        className={`menu-item${tf === value ? ' active' : ''}${off(tf) ? ' source-disabled' : ''}`}
                        onClick={() => !off(tf) && (onChange(tf), setOpen(false))}
                        aria-disabled={off(tf) || undefined}
                        title={off(tf) ? why(tf) : undefined}
                        data-testid={`tf-menu-item-${tf}`}
                      >
                        <span>{TF_LONG[tf]}</span>
                        {tf === value && <Icon name="check" size={16} className="menu-check" />}
                      </button>
                      <button
                        type="button"
                        className={`tf-star${starred ? ' on' : ''}`}
                        aria-pressed={starred}
                        aria-label={`${starred ? 'Remove' : 'Add'} ${TF_LONG[tf]} ${starred ? 'from' : 'to'} favourites`}
                        onClick={() => toggleStar(tf)}
                        data-testid={`tf-star-${tf}`}
                      >
                        <Icon name="star" size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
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
  testId,
}: {
  children: ReactNode;
  active?: boolean;
  icon?: IconName;
  onClick: () => void;
  danger?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className={`menu-item${active ? ' active' : ''}${danger ? ' danger' : ''}`}
      onClick={onClick}
      data-testid={testId}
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

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  );
}

export function Account({
  market,
  mode,
  siteUrl,
  plan,
  onConnect,
  onDisconnect,
}: {
  market: MarketState;
  plan: PlanInfo | null;
  mode: 'web' | 'token' | 'mock' | null;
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
        <button
          type="button"
          className="account-btn"
          onClick={() => setOpen((o) => !o)}
          data-testid="auth-user-menu"
        >
          <span className="avatar">{initials(u.display_name)}</span>
          <span className="account-name">{u.display_name}</span>
          <PlanBadge plan={plan} />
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
            <a
              className="menu-item"
              href={`${siteUrl}/dashboard`}
              target="_blank"
              rel="noreferrer"
              data-testid="auth-manage"
            >
              <Icon name="settings" size={18} />
              <span>Manage account</span>
            </a>
            {mode !== 'mock' && (
              <MenuItem icon="logout" danger onClick={onDisconnect} testId="auth-signout">
                Sign out
              </MenuItem>
            )}
          </div>
        )}
      </div>
    );
  }
  if (market.status === 'loading')
    return <span className="account-loading" aria-label="Loading account" />;
  return (
    <button
      type="button"
      className="btn small"
      onClick={onConnect}
      data-tip="Sign in to Openwick (optional)"
      data-testid="auth-connect"
    >
      <Icon name="user" size={16} />
      Sign in
    </button>
  );
}

export interface TopBarProps {
  cloud: CloudStatus | null;
  plan: PlanInfo | null;
  onCloud(): void;
  /** Extra buttons after undo/redo (layout picker, replay). */
  tools?: ReactNode;
  symbol: string;
  timeframe: Timeframe;
  favourites: Timeframe[];
  chartType: ChartType;
  canUndo: boolean;
  canRedo: boolean;
  fullscreen: boolean;
  market: MarketState;
  marketMode: 'web' | 'token' | 'mock' | null;
  loginUrl: string | null;
  siteUrl: string;
  live: string;
  /** Bar sizes the current symbol's data source offers (others are greyed out). */
  supportedTimeframes?: readonly Timeframe[];
  watchlist?: string[];
  onToggleWatch?(id: string): void;
  /** Download the visible bars as CSV. */
  onExportCsv?(): void;
  onSymbol(s: string): void;
  onTimeframe(t: Timeframe): void;
  onFavourites(f: Timeframe[]): void;
  onChartType(t: ChartType): void;
  onIndicators(): void;
  /** Opens the create-alert dialog. */
  onAlert?(): void;
  onUndo(): void;
  onRedo(): void;
  onScreenshot(): void;
  onFullscreen(): void;
  onSettings(): void;
  /** Studio (local strategy lab) is open. */
  studio?: boolean;
  onStudio?(): void;
  onConnect(): void;
  onDisconnect(): void;
}

export function TopBar(p: TopBarProps) {
  return (
    <header className="topbar">
      <Logo withText size={20} />
      <SymbolSearch
        symbol={p.symbol}
        onSelect={p.onSymbol}
        watchlist={p.watchlist}
        onToggleWatch={p.onToggleWatch}
      />
      <span className="sep" />
      <IntervalPicker
        value={p.timeframe}
        favourites={p.favourites}
        onChange={p.onTimeframe}
        onFavourites={p.onFavourites}
        symbol={p.symbol}
        supported={p.supportedTimeframes}
      />
      <span className="sep" />
      <ChartTypeMenu value={p.chartType} onChange={p.onChartType} />
      <button
        type="button"
        className="text-btn"
        onClick={p.onIndicators}
        data-tip="Marketplace, indicators and strategies (/)"
        data-testid="marketplace-open"
      >
        <Icon name="indicators" />
        <span>Marketplace</span>
      </button>
      {p.onStudio && (
        <button
          type="button"
          className={`text-btn${p.studio ? ' active' : ''}`}
          onClick={p.onStudio}
          data-tip="Studio: backtest and optimise strategies locally (Alt+S)"
          data-testid="studio-open"
          aria-pressed={p.studio}
        >
          <Icon name="strategy" />
          <span>Studio</span>
        </button>
      )}
      {p.onAlert && (
        <button
          type="button"
          className="text-btn"
          onClick={p.onAlert}
          data-tip="Create alert"
          data-testid="alert-bell"
          aria-label="Create alert"
        >
          <Icon name="bell" />
          <span>Alert</span>
        </button>
      )}
      {/* desktop-only extras: hidden on phone-sized screens (styles.css, max-width 560px) */}
      <span className="tb-extra">
        <span className="sep" />
        <IconButton icon="undo" label="Undo (Ctrl+Z)" onClick={p.onUndo} disabled={!p.canUndo} />
        <IconButton icon="redo" label="Redo (Ctrl+Y)" onClick={p.onRedo} disabled={!p.canRedo} />
        {p.tools}
      </span>
      <span className="spacer" />
      <CloudButton status={p.cloud} onClick={p.onCloud} />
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
      <span className="tb-extra">
        <IconButton icon="camera" label="Take a snapshot (PNG)" onClick={p.onScreenshot} />
        {p.onExportCsv && (
          <IconButton
            icon="data"
            label="Export visible bars (CSV)"
            onClick={p.onExportCsv}
            testId="export-csv"
          />
        )}
        <IconButton
          icon={p.fullscreen ? 'exitFullscreen' : 'fullscreen'}
          label={p.fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          onClick={p.onFullscreen}
        />
      </span>
      <IconButton icon="settings" label="Settings" onClick={p.onSettings} />
      <span className="sep" />
      <Account
        plan={p.plan}
        market={p.market}
        mode={p.marketMode}
        siteUrl={p.siteUrl}
        onConnect={p.onConnect}
        onDisconnect={p.onDisconnect}
      />
    </header>
  );
}
