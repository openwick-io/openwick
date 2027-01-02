import type { PlanInfo } from '../../cloud/plan';
import type { CloudStatus } from '../../cloud/status';
import { CloudButton, CloudIcon } from '../Cloud';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  toolGroups,
  type ChartType,
  type DrawingTool,
  type DrawingType,
  type ScaleMode,
} from '@openwick/chart';
import {
  tfLabel,
  tfLong,
  TIMEFRAME_GROUPS,
  sanitizeFavourites,
  hasTimeframe,
  unsupportedReason,
  withoutPerp,
  type Timeframe,
} from '../../data';
import type { DrawingPrefsApi } from '../../state/drawingPrefs';
import type { MarketState } from '../../state/useMarketplace';
import { SymbolSearch } from '../DataSourceSearch';
import { Icon, type IconName } from '../icons';
import { ToolIcon } from '../ToolIcon';
import { Account, CHART_TYPE_META, OwnInterval, ownGroup } from '../TopBar';
import type { SettingsSection } from '../Dialogs';
import { Switch } from '../ui';
import { Row, Sheet, useBackClose } from './Sheet';
import './phone.css';

export type PhoneTab = 'watchlist' | 'chart' | 'alerts' | 'menu';
type MenuPage = 'trade' | 'signals' | 'signalsLog' | 'strategy' | 'editor' | 'objects' | 'data';
type SheetId = null | 'timeframe' | 'chartType' | 'draw';

const GROUPS = toolGroups();
const LABEL = new Map(GROUPS.flatMap((g) => g.tools.map((t) => [t.type, t.label] as const)));
const isDrawing = (t: DrawingTool): t is DrawingType => t !== 'cursor' && t !== 'crosshair';

/** The settings are part of the menu. The account is at its top, and the chart has its own group. */
const SETTINGS: [SettingsSection, IconName][] = [
  ['Appearance', 'palette'],
  ['Search', 'search'],
  ['Alerts', 'bell'],
  ['AI agents', 'agent'],
  ['Advanced', 'settings'],
  ['About', 'info'],
];

const PAGE_TITLE: Record<MenuPage, string> = {
  trade: 'Trade',
  signals: 'Marketplace signals',
  signalsLog: 'Signals log',
  strategy: 'Strategy report',
  editor: 'Script editor',
  objects: 'Objects',
  data: 'Data window',
};

export interface PhoneShellProps {
  symbol: string;
  timeframe: Timeframe;
  favourites: Timeframe[];
  chartType: ChartType;
  live: string;
  watchlist: string[];
  onToggleWatch(id: string): void;
  onSymbol(s: string): void;
  onTimeframe(t: Timeframe): void;
  onFavourites(f: Timeframe[]): void;
  onChartType(t: ChartType): void;
  /** Opens the Marketplace (indicators, strategies, listings). */
  onIndicators(): void;
  /** How many indicators and scripts the chart has. */
  onChart: number;
  onAlert(): void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;

  tool: DrawingTool;
  dp: DrawingPrefsApi;
  stay: boolean;
  locked: boolean;
  hidden: boolean;
  onTool(t: DrawingTool): void;
  onStay(): void;
  onLock(): void;
  onHide(): void;
  onDeleteAll(): void;

  /** The chart grid with its overlays; always mounted. */
  chart: ReactNode;
  /** Floating editor of the selected drawing. */
  drawingSettings: ReactNode;
  replayBar: ReactNode;

  watchlistView: ReactNode;
  alertsView: ReactNode;
  signalsView: ReactNode;
  signalsLogView: ReactNode;
  tradeView: ReactNode;
  strategyView: ReactNode;
  editorView: ReactNode;
  objectsView: ReactNode;
  dataView: ReactNode;
  alertBadge: number;
  signalBadge: number;
  /** A tab or page was shown (clears its badge). */
  onSeen(what: 'alerts' | 'signals' | 'trade'): void;

  scaleMode: ScaleMode;
  autoScale: boolean;
  onScaleMode(m: ScaleMode): void;
  onAuto(): void;
  layoutMenu: ReactNode;
  replayButton: ReactNode;
  compareButton: ReactNode;
  /** How many markets the chart is compared with. */
  compared: number;
  onScreenshot(): void;
  onExportCsv(): void;
  onSettings(section: SettingsSection): void;
  showVolume: boolean;
  onVolume(v: boolean): void;

  market: MarketState;
  marketMode: 'web' | 'token' | 'mock' | null;
  siteUrl: string;
  onConnect(): void;
  cloud: CloudStatus | null;
  plan: PlanInfo | null;
  onCloud(): void;
  onDisconnect(): void;
}

/**
 * The phone layout: a compact header, the chart full screen, a bottom tab bar, sheets instead of popovers and the
 * panels as full-screen pages. It renders the same views and state as the desktop shell (see App.tsx).
 */
export function PhoneShell(p: PhoneShellProps) {
  const [tab, setTab] = useState<PhoneTab>('chart');
  const [page, setPage] = useState<MenuPage | null>(null);
  const [sheet, setSheet] = useState<SheetId>(null);

  // Picking a symbol anywhere (watchlist, alerts, signals) shows its chart.
  const prevSymbol = useRef(p.symbol);
  useEffect(() => {
    const before = prevSymbol.current;
    prevSymbol.current = p.symbol;
    // From spot to futures in the order ticket: still the same market.
    if (withoutPerp(before) === withoutPerp(p.symbol)) return;
    setTab('chart');
    setPage(null);
  }, [p.symbol]);

  // What is added in the Marketplace is on the chart, so that is what closing it shows then.
  const fromMarket = useRef(false);
  const count = useRef(p.onChart);
  useEffect(() => {
    const more = p.onChart > count.current;
    count.current = p.onChart;
    if (!more || !fromMarket.current) return;
    setTab('chart');
    setPage(null);
  }, [p.onChart]);

  // Another market to compare with was picked in the menu: show it.
  const compared = useRef(p.compared);
  useEffect(() => {
    const more = p.compared > compared.current;
    compared.current = p.compared;
    if (more) setTab('chart');
  }, [p.compared]);

  const go = (t: PhoneTab) => {
    fromMarket.current = false;
    setPage(null);
    setTab(t);
    if (t === 'alerts') p.onSeen('alerts');
  };
  useBackClose(tab !== 'chart', () => setTab('chart'));
  useBackClose(page !== null, () => setPage(null));

  const openPage = (pg: MenuPage) => {
    setPage(pg);
    if (pg === 'signals' || pg === 'signalsLog') p.onSeen('signals');
    if (pg === 'trade') p.onSeen('trade');
  };

  return (
    <div className="phone" data-testid="phone-shell">
      <header className="ph-head">
        <SymbolSearch
          symbol={p.symbol}
          onSelect={p.onSymbol}
          watchlist={p.watchlist}
          onToggleWatch={p.onToggleWatch}
        />
        <button
          type="button"
          className="ph-chip"
          onClick={() => setSheet('timeframe')}
          aria-label={`Interval: ${tfLong(p.timeframe)}`}
          data-testid="ph-timeframe"
        >
          {tfLabel(p.timeframe)}
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setSheet('chartType')}
          aria-label={`Chart type: ${CHART_TYPE_META[p.chartType].label}`}
          data-testid="ph-chart-type"
        >
          <Icon name={CHART_TYPE_META[p.chartType].icon} size={20} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={p.onIndicators}
          aria-label="Indicators and Marketplace"
          data-testid="marketplace-open"
        >
          <Icon name="indicators" size={20} />
        </button>
        <span className="spacer" />
        {p.cloud?.kind !== 'off' && <CloudButton status={p.cloud} onClick={p.onCloud} />}
        <span className={`ph-live ${p.live}`} aria-label={`Stream: ${p.live}`} />
        <button
          type="button"
          className="icon-btn"
          onClick={p.onUndo}
          disabled={!p.canUndo}
          aria-label="Undo"
        >
          <Icon name="undo" size={20} />
        </button>
        <button type="button" className="icon-btn" onClick={p.onAlert} aria-label="Create alert">
          <Icon name="bell" size={20} />
        </button>
      </header>

      <main className="ph-main">
        <div className="ph-chart">
          {p.chart}
          {p.replayBar}
          {isDrawing(p.tool) && (
            <div className="ph-tool-pill" data-testid="ph-tool-pill">
              <ToolIcon type={p.tool} size={18} />
              <span>
                {LABEL.get(p.tool) ?? p.tool}
                <small>Tap the chart to place points</small>
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label="Stop drawing"
                onClick={() => p.onTool('crosshair')}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
          )}
          {p.drawingSettings}
          <button
            type="button"
            className={`ph-fab${isDrawing(p.tool) ? ' active' : ''}`}
            onClick={() => setSheet('draw')}
            aria-label="Drawing tools"
            data-testid="ph-draw"
          >
            <Icon name="pencil" size={22} />
          </button>
        </div>

        {tab === 'watchlist' && (
          <Page title="Watchlist" testId="ph-page-watchlist">
            {p.watchlistView}
          </Page>
        )}
        {tab === 'alerts' && (
          <Page title="Alerts" testId="ph-page-alerts">
            {p.alertsView}
          </Page>
        )}
        {tab === 'menu' && !page && (
          <Page title="Menu" testId="ph-page-menu">
            <MenuList {...p} onPage={openPage} />
          </Page>
        )}
        {tab === 'menu' && page && (
          <Page title={PAGE_TITLE[page]} onBack={() => setPage(null)} testId={`ph-page-${page}`}>
            {page === 'trade'
              ? p.tradeView
              : page === 'signals'
                ? p.signalsView
                : page === 'signalsLog'
                  ? p.signalsLogView
                  : page === 'strategy'
                    ? p.strategyView
                    : page === 'editor'
                      ? p.editorView
                      : page === 'objects'
                        ? p.objectsView
                        : p.dataView}
          </Page>
        )}
      </main>

      <nav className="ph-tabs" aria-label="Sections">
        <TabButton id="watchlist" icon="watchlist" label="Watchlist" tab={tab} onTab={go} />
        <TabButton id="chart" icon="candles" label="Chart" tab={tab} onTab={go} />
        <button
          type="button"
          className="ph-tab"
          onClick={() => {
            // It covers the page that is open: going to the chart first would let it flash up.
            fromMarket.current = true;
            p.onIndicators();
          }}
          data-testid="ph-tab-market"
        >
          <Icon name="layers" size={22} />
          <span>Marketplace</span>
        </button>
        <TabButton
          id="alerts"
          icon="bell"
          label="Alerts"
          tab={tab}
          onTab={go}
          badge={p.alertBadge}
        />
        <TabButton id="menu" icon="menu" label="Menu" tab={tab} onTab={go} badge={p.signalBadge} />
      </nav>

      {sheet === 'timeframe' && (
        <TimeframeSheet
          value={p.timeframe}
          favourites={p.favourites}
          symbol={p.symbol}
          onChange={(t) => {
            p.onTimeframe(t);
            setSheet(null);
          }}
          onFavourites={p.onFavourites}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'chartType' && (
        <Sheet title="Chart type" onClose={() => setSheet(null)} testId="ph-sheet-chart-type">
          {(Object.keys(CHART_TYPE_META) as ChartType[]).map((t) => (
            <Row
              key={t}
              icon={<Icon name={CHART_TYPE_META[t].icon} size={20} />}
              active={t === p.chartType}
              onClick={() => {
                p.onChartType(t);
                setSheet(null);
              }}
            >
              {CHART_TYPE_META[t].label}
            </Row>
          ))}
        </Sheet>
      )}
      {sheet === 'draw' && <DrawSheet {...p} onClose={() => setSheet(null)} />}
    </div>
  );
}

function TabButton(p: {
  id: PhoneTab;
  icon: IconName;
  label: string;
  tab: PhoneTab;
  badge?: number;
  onTab(t: PhoneTab): void;
}) {
  const on = p.tab === p.id;
  return (
    <button
      type="button"
      className={`ph-tab${on ? ' active' : ''}`}
      aria-current={on ? 'page' : undefined}
      onClick={() => p.onTab(p.id)}
      data-testid={`ph-tab-${p.id}`}
    >
      <span className="ph-tab-icon">
        <Icon name={p.icon} size={22} />
        {!!p.badge && <span className="ph-badge">{p.badge > 9 ? '9+' : p.badge}</span>}
      </span>
      <span>{p.label}</span>
    </button>
  );
}

function Page(p: { title: string; onBack?: () => void; children: ReactNode; testId?: string }) {
  return (
    <section className="ph-page" data-testid={p.testId}>
      <div className="ph-page-head">
        {p.onBack && (
          <button type="button" className="icon-btn" aria-label="Back" onClick={p.onBack}>
            <Icon name="chevronRight" size={20} className="ph-back" />
          </button>
        )}
        <h1>{p.title}</h1>
      </div>
      <div className="ph-page-body">{p.children}</div>
    </section>
  );
}

function MenuList(p: PhoneShellProps & { onPage(pg: MenuPage): void }) {
  const scale = (m: ScaleMode, label: string) => (
    <button
      type="button"
      className={`ph-seg-btn${p.scaleMode === m ? ' active' : ''}`}
      onClick={() => p.onScaleMode(m)}
      aria-pressed={p.scaleMode === m}
    >
      {label}
    </button>
  );
  return (
    <div className="ph-menu">
      <div className="ph-account">
        <Account
          plan={p.plan}
          market={p.market}
          mode={p.marketMode}
          siteUrl={p.siteUrl}
          onConnect={p.onConnect}
          onDisconnect={p.onDisconnect}
        />
      </div>

      <Row
        icon={
          p.cloud ? <CloudIcon kind={p.cloud.kind} size={20} /> : <Icon name="user" size={20} />
        }
        detail={p.cloud?.text}
        chevron
        onClick={() => p.onSettings('Account')}
        testId="ph-menu-account"
      >
        Account and sync
      </Row>

      <h3 className="ph-section">Chart</h3>
      <div className="ph-seg" role="group" aria-label="Price scale">
        {scale('linear', 'Regular')}
        {scale('percent', 'Percent')}
        {scale('log', 'Log')}
        <button
          type="button"
          className={`ph-seg-btn${p.autoScale ? ' active' : ''}`}
          onClick={p.onAuto}
          aria-pressed={p.autoScale}
        >
          Auto
        </button>
      </div>
      <div className="ph-inline-tools">
        {p.layoutMenu}
        {p.replayButton}
        {p.compareButton}
        <button
          type="button"
          className="icon-btn"
          onClick={p.onRedo}
          disabled={!p.canRedo}
          aria-label="Redo"
        >
          <Icon name="redo" size={20} />
        </button>
      </div>
      <label className="ph-setting">
        <span>Volume</span>
        <Switch checked={p.showVolume} onChange={p.onVolume} label="Show volume" />
      </label>
      <Row icon={<Icon name="camera" size={20} />} onClick={p.onScreenshot}>
        Save a snapshot (PNG)
      </Row>
      <Row icon={<Icon name="data" size={20} />} onClick={p.onExportCsv}>
        Export visible bars (CSV)
      </Row>

      <h3 className="ph-section">Panels</h3>
      <Row
        icon={<Icon name="trade" size={20} />}
        chevron
        onClick={() => p.onPage('trade')}
        testId="ph-menu-trade"
      >
        Trade
      </Row>
      <Row
        icon={<Icon name="signal" size={20} />}
        chevron
        onClick={() => p.onPage('signals')}
        detail={p.signalBadge ? p.signalBadge : undefined}
        testId="ph-menu-signals"
      >
        Marketplace signals
      </Row>
      <Row
        icon={<Icon name="panelBottom" size={20} />}
        chevron
        onClick={() => p.onPage('signalsLog')}
        testId="ph-menu-signalsLog"
      >
        Signals log
      </Row>
      <Row
        icon={<Icon name="strategy" size={20} />}
        chevron
        onClick={() => p.onPage('strategy')}
        testId="ph-menu-strategy"
      >
        Strategy report
      </Row>
      <Row
        icon={<Icon name="pencil" size={20} />}
        chevron
        onClick={() => p.onPage('editor')}
        testId="ph-menu-editor"
      >
        Script editor
      </Row>
      <Row
        icon={<Icon name="layers" size={20} />}
        chevron
        onClick={() => p.onPage('objects')}
        testId="ph-menu-objects"
      >
        Objects
      </Row>
      <Row
        icon={<Icon name="data" size={20} />}
        chevron
        onClick={() => p.onPage('data')}
        testId="ph-menu-data"
      >
        Data window
      </Row>

      <h3 className="ph-section">Settings</h3>
      {SETTINGS.map(([section, icon]) => (
        <Row
          key={section}
          icon={<Icon name={icon} size={20} />}
          chevron
          onClick={() => p.onSettings(section)}
          testId={`ph-menu-settings-${section}`}
        >
          {section}
        </Row>
      ))}
    </div>
  );
}

function TimeframeSheet(p: {
  value: Timeframe;
  favourites: Timeframe[];
  symbol: string;
  onChange(t: Timeframe): void;
  onFavourites(f: Timeframe[]): void;
  onClose(): void;
}) {
  const off = (tf: Timeframe) => !hasTimeframe(p.symbol, tf);
  const toggleStar = (tf: Timeframe) =>
    p.onFavourites(
      p.favourites.includes(tf)
        ? p.favourites.filter((f) => f !== tf)
        : sanitizeFavourites([...p.favourites, tf]),
    );
  return (
    <Sheet title="Interval" onClose={p.onClose} tall testId="ph-sheet-timeframe">
      {p.favourites.length > 0 && (
        <div className="ph-tf-favs">
          {p.favourites.map((tf) => (
            <button
              key={tf}
              type="button"
              className={`ph-chip big${tf === p.value ? ' active' : ''}`}
              onClick={() => !off(tf) && p.onChange(tf)}
              disabled={off(tf)}
            >
              {tfLabel(tf)}
            </button>
          ))}
        </div>
      )}
      {[...TIMEFRAME_GROUPS, ...ownGroup(p.favourites, p.value)].map((g) => (
        <div key={g.title}>
          <h3 className="ph-section">{g.title}</h3>
          {g.items.map((tf) => {
            const starred = p.favourites.includes(tf);
            return (
              <div className="ph-tf-row" key={tf}>
                <Row
                  active={tf === p.value}
                  onClick={() => !off(tf) && p.onChange(tf)}
                  detail={off(tf) ? unsupportedReason(p.symbol, tf) : undefined}
                  testId={`ph-tf-${tf}`}
                >
                  {tfLong(tf)}
                </Row>
                <button
                  type="button"
                  className={`icon-btn ph-star${starred ? ' on' : ''}`}
                  aria-pressed={starred}
                  aria-label={`${starred ? 'Remove' : 'Add'} ${tfLong(tf)} ${starred ? 'from' : 'to'} favourites`}
                  onClick={() => toggleStar(tf)}
                >
                  <Icon name="star" size={18} />
                </button>
              </div>
            );
          })}
        </div>
      ))}
      <OwnInterval
        symbol={p.symbol}
        onAdd={(tf) => {
          p.onFavourites(sanitizeFavourites([...p.favourites, tf]));
          p.onChange(tf);
        }}
      />
    </Sheet>
  );
}

function DrawSheet(p: PhoneShellProps & { onClose(): void }) {
  const favs = p.dp.prefs.favourites;
  const pick = (t: DrawingType) => {
    p.onTool(t);
    p.onClose();
  };
  const toggle = (label: string, on: boolean, icon: IconName, onClick: () => void) => (
    <button
      type="button"
      className={`ph-toggle${on ? ' active' : ''}`}
      aria-pressed={on}
      onClick={onClick}
    >
      <Icon name={icon} size={20} />
      <span>{label}</span>
    </button>
  );
  const magnet = p.dp.prefs.magnetMode;
  return (
    <Sheet title="Drawing tools" onClose={p.onClose} tall testId="ph-sheet-draw">
      <div className="ph-toggles">
        {toggle(
          magnet === 'off' ? 'Magnet' : `Magnet: ${magnet}`,
          magnet !== 'off',
          'magnet',
          p.dp.cycleMagnet,
        )}
        {toggle('Keep drawing', p.stay, 'pencil', p.onStay)}
        {toggle(p.locked ? 'Locked' : 'Lock', p.locked, p.locked ? 'lock' : 'unlock', p.onLock)}
        {toggle(p.hidden ? 'Hidden' : 'Hide', p.hidden, p.hidden ? 'eyeOff' : 'eye', p.onHide)}
        {toggle('Remove all', false, 'trash', () => {
          p.onDeleteAll();
          p.onClose();
        })}
      </div>
      {favs.length > 0 && (
        <>
          <h3 className="ph-section">Favourites</h3>
          <div className="ph-tool-grid">
            {favs.map((t) => (
              <ToolButton key={t} type={t} active={p.tool === t} onPick={pick} />
            ))}
          </div>
        </>
      )}
      {GROUPS.map((g) => (
        <div key={g.id}>
          <h3 className="ph-section">{g.label}</h3>
          <div className="ph-tool-grid">
            {g.tools.map((t) => (
              <ToolButton
                key={t.type}
                type={t.type}
                active={p.tool === t.type}
                onPick={pick}
                fav={favs.includes(t.type)}
                onFav={() => p.dp.toggleFavourite(t.type)}
              />
            ))}
          </div>
        </div>
      ))}
    </Sheet>
  );
}

function ToolButton(p: {
  type: DrawingType;
  active: boolean;
  onPick(t: DrawingType): void;
  fav?: boolean;
  onFav?(): void;
}) {
  // A long press adds or removes the tool from the favourites.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  return (
    <button
      type="button"
      className={`ph-tool${p.active ? ' active' : ''}${p.fav ? ' fav' : ''}`}
      onPointerDown={() => {
        held.current = false;
        if (!p.onFav) return;
        timer.current = setTimeout(() => {
          held.current = true;
          p.onFav?.();
        }, 500);
      }}
      onPointerUp={() => timer.current && clearTimeout(timer.current)}
      onPointerLeave={() => timer.current && clearTimeout(timer.current)}
      onClick={() => !held.current && p.onPick(p.type)}
      data-testid={`ph-tool-${p.type}`}
    >
      <ToolIcon type={p.type} size={24} />
      <span>{LABEL.get(p.type) ?? p.type}</span>
    </button>
  );
}
