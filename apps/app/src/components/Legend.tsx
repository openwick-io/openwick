import type { MutableRefObject } from 'react';
import {
  formatCompact,
  formatValue,
  type Candle,
  type ChartLayout,
  type Precision,
} from '@openwick/chart';
import { useCrosshairIndex } from '../state/crosshair';
import type { ComputedStudy } from '../studies/build';
import { displaySymbol, sourceOf, SOURCES } from '../data';
import { useNicknameOf } from '../state/nicknames';
import { Icon } from './icons';
import { SymbolLogo } from './SymbolLogo';

export function fmt(v: number | undefined, precision: Precision, pricePrec: number): string {
  if (v === undefined || !Number.isFinite(v)) return '—';
  if (precision === 'volume') return formatCompact(v);
  return formatValue(v, precision === 'price' ? pricePrec : precision);
}

function StudyRow({
  s,
  index,
  pricePrec,
  onToggle,
  onSettings,
  onRemove,
}: {
  s: ComputedStudy;
  index: number;
  pricePrec: number;
  onToggle(id: string): void;
  onSettings(id: string): void;
  onRemove(id: string): void;
}) {
  return (
    <div className={`legend-row study${s.visible ? '' : ' hidden'}`}>
      <span className="legend-title">{s.title}</span>
      {s.visible &&
        s.outputs.map((o) => (
          <span key={o.key} className="legend-val" style={{ color: o.color }}>
            {fmt(o.values[index], s.precision, pricePrec)}
          </span>
        ))}
      <span className="legend-actions">
        <button
          type="button"
          aria-label={s.visible ? 'Hide' : 'Show'}
          data-tip={s.visible ? 'Hide' : 'Show'}
          data-tip-desc={
            s.visible ? 'Hide from the chart, keep the settings.' : 'Show on the chart again.'
          }
          onClick={() => onToggle(s.id)}
        >
          <Icon name={s.visible ? 'eye' : 'eyeOff'} size={15} />
        </button>
        {(s.config || s.scriptId) && (
          <button
            type="button"
            aria-label="Settings"
            data-tip="Settings"
            data-tip-desc="Change inputs and colors."
            onClick={() => onSettings(s.id)}
          >
            <Icon name="settings" size={15} />
          </button>
        )}
        <button
          type="button"
          aria-label="Remove"
          data-tip="Remove"
          data-tip-desc="Take it off the chart. Undo with Ctrl+Z."
          onClick={() => onRemove(s.id)}
        >
          <Icon name="close" size={15} />
        </button>
      </span>
    </div>
  );
}

/** DOM legends positioned over each chart pane (values follow the crosshair). */
export function Legend(p: {
  layout: ChartLayout | null;
  studies: ComputedStudy[];
  candlesRef: MutableRefObject<Candle[]>;
  version: number;
  symbol: string;
  tfLabel: string;
  source: string;
  synthetic: boolean;
  pricePrec: number;
  showVolume: boolean;
  /** Layout cell whose crosshair to follow (default 0). */
  cell?: number;
  onToggle(id: string): void;
  onSettings(id: string): void;
  onRemove(id: string): void;
}) {
  const hoverIndex = useCrosshairIndex(p.cell ?? 0);
  const nicknameOf = useNicknameOf();
  const candles = p.candlesRef.current;
  if (!p.layout || candles.length === 0) return null;
  const index = hoverIndex ?? candles.length - 1;
  const c = candles[index];
  const prev = candles[index - 1];
  const change = c ? c.close - (prev ? prev.close : c.open) : 0;
  const pct = c && prev ? (change / prev.close) * 100 : 0;
  const dirCls = change >= 0 ? 'up' : 'down';
  const main = p.layout.panes[0];
  const nick = nicknameOf(p.symbol);
  return (
    <>
      {main && (
        <div className="legend" style={{ top: main.top + 6, maxWidth: p.layout.plotWidth - 16 }}>
          <div className="legend-row head">
            <SymbolLogo id={p.symbol} size={18} />
            {nick && <span className="legend-symbol-name">{nick.name || nick.ticker}</span>}
            <span className="legend-symbol">{displaySymbol(p.symbol)}</span>
            <span className="source-tag">{SOURCES[sourceOf(p.symbol)].short}</span>
            <span className="legend-dot">·</span>
            <span className="legend-meta">{p.tfLabel}</span>
            {p.synthetic && (
              <span
                className="badge warn"
                data-tip="Demo data"
                data-tip-desc="Synthetic prices for offline use. Not real market data."
              >
                Demo data
              </span>
            )}
            {c && (
              <span className={`legend-ohlc ${dirCls}`}>
                <i>O</i>
                {formatValue(c.open, p.pricePrec)} <i>H</i>
                {formatValue(c.high, p.pricePrec)} <i>L</i>
                {formatValue(c.low, p.pricePrec)} <i>C</i>
                {formatValue(c.close, p.pricePrec)}{' '}
                <span>
                  {change >= 0 ? '+' : ''}
                  {formatValue(change, p.pricePrec)} ({pct >= 0 ? '+' : ''}
                  {pct.toFixed(2)}%)
                </span>
              </span>
            )}
          </div>
          {p.showVolume && c && (
            <div className="legend-row">
              <span className="legend-title">Vol</span>
              <span className={`legend-val ${dirCls}`}>{formatCompact(c.volume)}</span>
            </div>
          )}
          {p.studies
            .filter((s) => s.pane === 'price')
            .map((s) => (
              <StudyRow
                key={s.id}
                s={s}
                index={index}
                pricePrec={p.pricePrec}
                onToggle={p.onToggle}
                onSettings={p.onSettings}
                onRemove={p.onRemove}
              />
            ))}
        </div>
      )}
      {p.layout.panes.slice(1).map((pane) => {
        const s = p.studies.find((x) => x.id === pane.id);
        if (!s) return null;
        return (
          <div
            key={pane.id}
            className="legend"
            style={{ top: pane.top + 4, maxWidth: p.layout!.plotWidth - 16 }}
          >
            <StudyRow
              s={s}
              index={index}
              pricePrec={p.pricePrec}
              onToggle={p.onToggle}
              onSettings={p.onSettings}
              onRemove={p.onRemove}
            />
          </div>
        );
      })}
    </>
  );
}
