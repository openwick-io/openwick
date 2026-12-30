import { useEffect, useState, type ReactNode } from 'react';
import { SOURCES, displaySymbol, marketMissing, sourceOf, symbolParts } from '../data';
import { useChartView } from '../state/useChartView';
import { MAX_BARS } from '../state/older';
import { useSyncedCrosshairTime } from '../state/crosshair';
import type { Cell } from '../state/useCell';
import type { ComputedStudy } from '../studies/build';
import { ChartView } from './ChartView';
import { openSymbolSearch } from './DataSourceSearch';
import { Legend } from './Legend';
import { ReplayOverlay } from './Replay';

/** Vertical line mirroring the crosshair of another cell. */
function SyncedLine({ cell }: { cell: Cell }) {
  const t = useSyncedCrosshairTime(cell.index);
  const view = useChartView(cell.chart);
  const { layout } = cell;
  if (t === null || !layout || !view || view.to <= view.from) return null;
  const x = ((t - view.from) / (view.to - view.from)) * layout.plotWidth;
  if (x < 0 || x > layout.plotWidth) return null;
  return (
    <div
      className="layout-synced-cross"
      data-testid="layout-synced-cross"
      style={{ left: x, height: layout.height - layout.timeAxisHeight }}
    />
  );
}

/** Says why there is nothing on the left yet, only while that is in view. */
function OlderNote({ cell }: { cell: Cell }) {
  const view = useChartView(cell.chart);
  const first = cell.data.candlesRef.current[0];
  const { loading, end } = cell.data.older;
  if (!view || !first || view.from >= first.time || cell.replay.active) return null;
  const text = loading
    ? 'Loading older candles…'
    : end === 'full'
      ? `${MAX_BARS.toLocaleString('en-US')} candles. Use a larger interval to see more.`
      : null;
  return text ? (
    <div className="older-note" role="status">
      {text}
    </div>
  ) : null;
}

/** One chart of the layout: the Chart, its legend, loading / error states and the replay overlay. */
export function ChartCell(p: {
  cell: Cell;
  symbol: string;
  tfLabel: string;
  showVolume: boolean;
  focused: boolean;
  multi: boolean;
  legendStudies: ComputedStudy[];
  onFocus(): void;
  onToggle(id: string): void;
  onSettings(id: string): void;
  onRemove(id: string): void;
  onUseDemo(): void;
  syncCrosshair: boolean;
  tools: ReactNode;
  children?: ReactNode;
}) {
  const { cell } = p;
  const { data } = cell;
  // Exchanges word this differently, so their list decides whether the market exists.
  const [missing, setMissing] = useState<string | null>(null);
  const failed = data.state.status === 'error';
  useEffect(() => {
    if (!failed) return setMissing(null);
    let on = true;
    void marketMissing(p.symbol).then((m) => on && setMissing(m ? p.symbol : null));
    return () => {
      on = false;
    };
  }, [failed, p.symbol]);
  return (
    <div
      className={`layout-cell${p.focused && p.multi ? ' focused' : ''}`}
      data-testid={`cell-${cell.index + 1}`}
      data-focused={p.focused}
      data-symbol={p.symbol}
      onPointerDownCapture={p.onFocus}
    >
      <ChartView onReady={cell.setChart}>
        {cell.ready && (
          <Legend
            cell={cell.index}
            layout={cell.layout}
            studies={p.legendStudies}
            candlesRef={cell.candlesRef}
            version={cell.version}
            symbol={p.symbol}
            tfLabel={p.tfLabel}
            source={data.state.status === 'ready' ? data.state.source : ''}
            synthetic={data.state.status === 'ready' && data.state.synthetic}
            pricePrec={cell.pricePrec}
            showVolume={p.showVolume}
            onToggle={p.onToggle}
            onSettings={p.onSettings}
            onRemove={p.onRemove}
          />
        )}
        {(cell.replay.active || cell.replay.picking) && <ReplayOverlay cell={cell} />}
        {data.state.status === 'ready' && <OlderNote cell={cell} />}
        {p.tools}
        {p.syncCrosshair && <SyncedLine cell={cell} />}
        {data.state.status === 'loading' && (
          <div className="overlay">
            <span className="spinner" />
            Loading {displaySymbol(p.symbol)}…
          </div>
        )}
        {data.state.status === 'error' && missing === p.symbol && (
          <div className="overlay error" role="alert">
            <p className="err-title">
              {SOURCES[sourceOf(p.symbol)].short} has no market called {displaySymbol(p.symbol)}
            </p>
            <div className="err-actions">
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  p.onFocus();
                  openSymbolSearch(symbolParts(p.symbol).base);
                }}
              >
                Search
              </button>
            </div>
          </div>
        )}
        {data.state.status === 'error' && missing !== p.symbol && (
          <div className="overlay error" role="alert">
            <p className="err-title">Could not load {displaySymbol(p.symbol)}</p>
            <p className="err-msg">{data.state.message}</p>
            <div className="err-actions">
              <button type="button" className="btn" onClick={data.reload}>
                Retry
              </button>
              <button type="button" className="btn primary" onClick={p.onUseDemo}>
                Use demo data
              </button>
            </div>
            <p className="hint">Demo data is synthetic and deterministic. It is not market data.</p>
          </div>
        )}
        {p.children}
      </ChartView>
    </div>
  );
}
