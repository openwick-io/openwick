import type { PlanInfo } from '../cloud/plan';
import type { CloudStatus } from '../cloud/status';
import { CloudButton, PlanBadge } from './Cloud';
import { useRef, useState, type ReactNode } from 'react';
import type { ChartType } from '@openwick/chart';
import {
  tfLabel,
  tfLong,
  TIMEFRAME_GROUPS,
  isUsual,
  parseTimeframe,
  sanitizeFavourites,
  hasTimeframe,
  unsupportedReason,
  type Timeframe,
} from '../data';
import { SymbolSearch } from './DataSourceSearch';
import type { MarketState } from '../state/useMarketplace';
import { Avatar } from './Avatar';
import { Icon, type IconName } from './icons';
import { Logo } from './Logo';
import { IconButton, useDismiss } from './ui';

export const CHART_TYPE_META: Record<ChartType, { label: string; icon: IconName }> = {
  candles: { label: 'Candles', icon: 'candles' },
  hollow: { label: 'Hollow candles', icon: 'hollow' },
  'volume-candles': { label: 'Volume candles', icon: 'volumeCandles' },
  bars: { label: 'Bars (OHLC)', icon: 'bars' },
  'high-low': { label: 'High-low', icon: 'highLow' },
  line: { label: 'Line', icon: 'line' },
  'step-line': { label: 'Step line', icon: 'stepLine' },
  area: { label: 'Area', icon: 'area' },
  baseline: { label: 'Baseline', icon: 'baseline' },
  columns: { label: 'Columns', icon: 'columns' },
  'heikin-ashi': { label: 'Heikin-Ashi', icon: 'heikin' },
};

function IntervalPicker({
  value,
  favourites,
  onChange,
  onFavourites,
  symbol,
}: {
  value: Timeframe;
  favourites: Timeframe[];
  onChange: (t: Timeframe) => void;
  onFavourites: (f: Timeframe[]) => void;
  /** Bar sizes its exchange has no data for are greyed out. */
  symbol: string;
}) {
  const off = (tf: Timeframe) => !hasTimeframe(symbol, tf);
  const why = (tf: Timeframe) => unsupportedReason(symbol, tf);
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
          data-tip={off(tf) ? `${tfLong(tf)}: ${why(tf)}` : tfLong(tf)}
          data-testid={`tf-${tf}`}
        >
          {tfLabel(tf)}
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
            {[...TIMEFRAME_GROUPS, ...ownGroup(favourites, value)].map((g) => (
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
                        <span>{tfLong(tf)}</span>
                        {tf === value && <Icon name="check" size={16} className="menu-check" />}
                      </button>
                      <button
                        type="button"
                        className={`tf-star${starred ? ' on' : ''}`}
                        aria-pressed={starred}
                        aria-label={`${starred ? 'Remove' : 'Add'} ${tfLong(tf)} ${starred ? 'from' : 'to'} favourites`}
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
            <OwnInterval
              symbol={symbol}
              onAdd={(tf) => {
                onFavourites(sanitizeFavourites([...favourites, tf]));
                onChange(tf);
                setOpen(false);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** The bar sizes the user typed, for the list of all. */
export function ownGroup(
  favourites: readonly Timeframe[],
  value: Timeframe,
): { title: string; items: readonly Timeframe[] }[] {
  const items = sanitizeFavourites([...favourites, value]).filter((t) => !isUsual(t));
  return items.length ? [{ title: 'Custom', items }] : [];
}

/** Takes any bar size (`45m`, `10h`). A pinned one stays in the toolbar. */
export function OwnInterval(p: { symbol: string; onAdd(t: Timeframe): void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const add = () => {
    const tf = parseTimeframe(text);
    if (!tf) return setError('Use minutes, hours or days: 45m, 10h, 2d');
    if (!hasTimeframe(p.symbol, tf)) return setError(unsupportedReason(p.symbol, tf));
    p.onAdd(tf);
  };
  return (
    <form
      className="tf-own"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <input
        type="text"
        value={text}
        maxLength={8}
        placeholder="Custom, e.g. 45m"
        aria-label="Custom interval"
        aria-invalid={error !== '' || undefined}
        autoCapitalize="off"
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          setError('');
        }}
        data-testid="tf-own"
      />
      <button type="submit" className="btn" disabled={!text.trim()} data-testid="tf-own-add">
        Add
      </button>
      {error && (
        <p className="tf-own-error" role="alert">
          {error}
        </p>
      )}
    </form>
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
          <Avatar name={u.display_name} picture={market.picture} />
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
              <Icon name="user" size={18} />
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
  watchlist?: string[];
  onToggleWatch?(id: string): void;
  /** Download the visible bars as CSV. */
  onExportCsv?(): void;
  onSymbol(s: string): void;
  onTimeframe(t: Timeframe): void;
  onFavourites(f: Timeframe[]): void;
  onChartType(t: ChartType): void;
  onIndicators(): void;
  compareButton: ReactNode;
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
      />
      <span className="sep" />
      <ChartTypeMenu value={p.chartType} onChange={p.onChartType} />
      {p.compareButton}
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
