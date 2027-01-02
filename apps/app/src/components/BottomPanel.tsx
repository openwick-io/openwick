import { useEffect, useState } from 'react';
import { formatValue, pricePrecision, type ScaleMode } from '@openwick/chart';
import type { ReactNode } from 'react';
import type { SignalEvent } from '../market';
import type { BottomTab } from '../state/workspace';
import { Icon } from './icons';
import { PanelResizer } from './PanelResizer';
import { sideClass } from './Sidebar';

function UtcClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    <span
      className="clock num"
      data-tip="All times are UTC"
      data-tip-desc="Chart and clock use UTC, not your local time zone."
    >
      {p(d.getUTCHours())}:{p(d.getUTCMinutes())}:{p(d.getUTCSeconds())} UTC
    </span>
  );
}

function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export function BottomPanel(p: {
  open: boolean;
  tab: BottomTab;
  tradeView: ReactNode;
  strategyView: ReactNode;
  editorView: ReactNode;
  strategyCount: number;
  signals: SignalEvent[];
  connected: boolean;
  scaleMode: ScaleMode;
  autoScale: boolean;
  onTab(t: BottomTab): void;
  onToggle(): void;
  onScaleMode(m: ScaleMode): void;
  onAuto(): void;
  onSymbol(s: string): void;
}) {
  const tabBtn = (id: BottomTab, label: string) => (
    <button
      type="button"
      data-testid={`bottom-tab-${id}`}
      className={`bp-tab${p.open && p.tab === id ? ' active' : ''}`}
      onClick={() => {
        if (!p.open) p.onToggle();
        p.onTab(id);
      }}
    >
      {label}
      {id === 'signals' && p.signals.length > 0 && (
        <span className="count" aria-hidden="true">
          {p.signals.length}
        </span>
      )}
      {id === 'strategy' && p.strategyCount > 0 && (
        <span className="count" aria-hidden="true">
          {p.strategyCount}
        </span>
      )}
    </button>
  );
  return (
    <section className={`bottom${p.open ? ' open' : ''}${p.tab === 'editor' ? ' tall' : ''}`}>
      {p.open && <PanelResizer name={p.tab === 'editor' ? 'editor' : 'bottom'} />}
      <div className="bp-bar">
        {tabBtn('trade', 'Trade')}
        {tabBtn('signals', 'Signals log')}
        {tabBtn('strategy', 'Strategy')}
        {tabBtn('editor', 'Editor')}
        <span className="spacer" />
        <UtcClock />
        <span className="sep" />
        <button
          type="button"
          className={`scale-btn${p.scaleMode === 'percent' ? ' active' : ''}`}
          onClick={() => p.onScaleMode(p.scaleMode === 'percent' ? 'linear' : 'percent')}
          data-tip="Percent scale"
          data-tip-desc="Show price as % change from the first visible bar."
          data-tip-side="top"
        >
          %
        </button>
        <button
          type="button"
          className={`scale-btn${p.scaleMode === 'log' ? ' active' : ''}`}
          onClick={() => p.onScaleMode(p.scaleMode === 'log' ? 'linear' : 'log')}
          data-tip="Logarithmic scale"
          data-tip-desc="Equal percentage moves take equal height."
          data-tip-side="top"
        >
          log
        </button>
        <button
          type="button"
          className={`scale-btn${p.autoScale ? ' active' : ''}`}
          onClick={p.onAuto}
          data-tip="Auto-fit price scale"
          data-tip-desc="Rescale to the visible bars. Double-click the axis does the same."
          data-tip-side="top"
        >
          auto
        </button>
        <span className="sep" />
        <button
          type="button"
          className="icon-btn"
          onClick={p.onToggle}
          aria-label={p.open ? 'Collapse panel' : 'Expand panel'}
          data-tip={p.open ? 'Collapse panel' : 'Expand panel'}
          data-tip-side="top"
        >
          <Icon name={p.open ? 'chevronDown' : 'chevronUp'} size={16} />
        </button>
      </div>
      {p.open && (
        <div className="bp-body">
          {p.tab === 'trade' ? (
            p.tradeView
          ) : p.tab === 'signals' ? (
            <SignalsLog signals={p.signals} connected={p.connected} onSymbol={p.onSymbol} />
          ) : p.tab === 'strategy' ? (
            p.strategyView
          ) : (
            p.editorView
          )}
        </div>
      )}
    </section>
  );
}

/** Live strategy signals from the marketplace, newest first. */
export function SignalsLog(p: {
  signals: SignalEvent[];
  connected: boolean;
  onSymbol(s: string): void;
}) {
  return p.signals.length ? (
    <table className="log">
      <thead>
        <tr>
          <th>Bar time (UTC)</th>
          <th>Strategy</th>
          <th>Symbol</th>
          <th>TF</th>
          <th>Side</th>
          <th className="num">Price</th>
          <th className="num">Stop</th>
          <th className="num">Target</th>
          <th>Note</th>
        </tr>
      </thead>
      <tbody>
        {p.signals.map((s) => {
          const prec = pricePrecision(s.price);
          return (
            <tr key={s.id} onClick={() => p.onSymbol(s.symbol)}>
              <td className="num">{fmtTime(s.bar_time)}</td>
              <td>{s.listing_title}</td>
              <td>
                <b>{s.symbol}</b>
              </td>
              <td>{s.interval}</td>
              <td>
                <span className={`side-chip ${sideClass(s.side)}`}>{s.side}</span>
              </td>
              <td className="num">{formatValue(s.price, prec)}</td>
              <td className="num">{s.stop_loss != null ? formatValue(s.stop_loss, prec) : '—'}</td>
              <td className="num">
                {s.take_profit != null ? formatValue(s.take_profit, prec) : '—'}
              </td>
              <td className="muted">{s.note}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  ) : (
    <div className="bp-empty">
      <Icon name="bell" size={22} />
      <p>
        {p.connected
          ? 'No signals yet. New signals from your subscribed strategies appear here live.'
          : 'Sign in to see signals from your subscribed strategies here.'}
      </p>
    </div>
  );
}
