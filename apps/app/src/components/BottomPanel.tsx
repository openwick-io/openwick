import { useEffect, useState } from 'react';
import { formatValue, pricePrecision, type ScaleMode } from '@openwick/chart';
import type { SignalEvent } from '../market';
import { Icon } from './icons';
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
    <span className="clock num" data-tip="All times are UTC">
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
  tab: 'signals' | 'strategy';
  signals: SignalEvent[];
  connected: boolean;
  scaleMode: ScaleMode;
  autoScale: boolean;
  onTab(t: 'signals' | 'strategy'): void;
  onToggle(): void;
  onScaleMode(m: ScaleMode): void;
  onAuto(): void;
  onSymbol(s: string): void;
}) {
  const tabBtn = (id: 'signals' | 'strategy', label: string) => (
    <button
      type="button"
      className={`bp-tab${p.open && p.tab === id ? ' active' : ''}`}
      onClick={() => {
        if (!p.open) p.onToggle();
        p.onTab(id);
      }}
    >
      {label}
      {id === 'signals' && p.signals.length > 0 && (
        <span className="count">{p.signals.length}</span>
      )}
    </button>
  );
  return (
    <section className={`bottom${p.open ? ' open' : ''}`}>
      <div className="bp-bar">
        {tabBtn('signals', 'Signals log')}
        {tabBtn('strategy', 'Strategy')}
        <span className="spacer" />
        <UtcClock />
        <span className="sep" />
        <button
          type="button"
          className={`scale-btn${p.scaleMode === 'percent' ? ' active' : ''}`}
          onClick={() => p.onScaleMode(p.scaleMode === 'percent' ? 'linear' : 'percent')}
          data-tip="Percent scale"
          data-tip-side="top"
        >
          %
        </button>
        <button
          type="button"
          className={`scale-btn${p.scaleMode === 'log' ? ' active' : ''}`}
          onClick={() => p.onScaleMode(p.scaleMode === 'log' ? 'linear' : 'log')}
          data-tip="Logarithmic scale"
          data-tip-side="top"
        >
          log
        </button>
        <button
          type="button"
          className={`scale-btn${p.autoScale ? ' active' : ''}`}
          onClick={p.onAuto}
          data-tip="Auto-fit price scale"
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
        >
          <Icon name={p.open ? 'chevronDown' : 'chevronUp'} size={16} />
        </button>
      </div>
      {p.open && (
        <div className="bp-body">
          {p.tab === 'signals' ? (
            p.signals.length ? (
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
                        <td className="num">
                          {s.stop_loss != null ? formatValue(s.stop_loss, prec) : '—'}
                        </td>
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
                    : 'Connect the marketplace to log live strategy signals here. Optional — charting works without it.'}
                </p>
              </div>
            )
          ) : (
            <div className="bp-empty">
              <Icon name="strategy" size={22} />
              <p>
                <b>Backtesting coming soon.</b> Run strategies over history, inspect trades and
                equity curves, all in the browser.
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
