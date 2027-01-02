/** The computing parts of a frame: what belongs where. Nothing here keeps or changes any state of the chart. */
import type { TradeLine } from './trade-lines';
import type { AxisTag, MarkerGeom, OverlayLine } from './renderer';
import {
  isCloseOnly,
  type Candle,
  type ChartType,
  type IndexRange,
  type Marker,
  type PriceRange,
  type StudySpec,
  type TimeRange,
} from './types';
import type { LinearScale } from './math/scale';
import { candleExtent, indexAtTime, mergeExtent, seriesExtent } from './math/range';
import { formatPercent, toScaleSpace, type ScaleMode, type YScale } from './math/price-scale';
import { formatCompact, formatValue } from './math/format';
import type { Theme } from './theme';

export function studyFormatter(
  prec: number | 'price' | 'volume',
  pricePrec: number,
): (v: number) => string {
  if (prec === 'volume') return formatCompact;
  const d = prec === 'price' ? pricePrec : prec;
  return (v: number) => formatValue(v, d);
}

/** Bottom and top of a pane that fits itself to what is visible, in scale space. */
export function autoDomain(p: {
  main: boolean;
  candles: readonly Candle[];
  visible: IndexRange;
  chartType: ChartType;
  showVolume: boolean;
  studies: readonly StudySpec[];
  /** The study this pane belongs to. */
  own: StudySpec | undefined;
  mode: ScaleMode;
  base: number;
}): [number, number] {
  const { main, visible, studies, own, mode, base } = p;
  let ext: PriceRange | null = null;
  let pad = 0.1;
  if (main) {
    ext = candleExtent(p.candles, visible, isCloseOnly(p.chartType));
    for (const s of studies)
      for (const l of s.plots)
        if (l.kind === 'line')
          ext = mergeExtent(ext, seriesExtent(l.values, visible.start, visible.end));
  } else if (own?.range) {
    ext = { ...own.range };
    pad = 0.06;
  } else {
    for (const s of studies) {
      for (const l of s.plots) {
        const e = seriesExtent(l.values, visible.start, visible.end);
        ext = mergeExtent(ext, e);
        if (e && l.kind !== 'line') ext = mergeExtent(ext, { min: 0, max: 0 });
      }
      for (const h of s.hlines ?? []) ext = mergeExtent(ext, { min: h.value, max: h.value });
    }
  }
  ext ??= { min: 0, max: 1 };
  let t0 = toScaleSpace(ext.min, mode, base);
  let t1 = toScaleSpace(ext.max, mode, base);
  if (t1 === t0) {
    const d = Math.abs(t0) * 0.01 || 1;
    t0 -= d;
    t1 += d;
  }
  const span = t1 - t0;
  const padBottom = main && p.showVolume ? 0.16 : pad;
  return [t0 - span * padBottom, t1 + span * pad];
}

/** What a compared market is multiplied with, so that it starts where the chart does. Null: nothing of it is on screen. */
export function compareFactor(
  values: ArrayLike<number>,
  candles: readonly Candle[],
  visible: IndexRange,
  base: number,
): number | null {
  const end = Math.min(visible.end, values.length, candles.length);
  for (let i = visible.start; i < end; i++) {
    const v = values[i] as number;
    if (v > 0 && Number.isFinite(v)) return base / v;
  }
  return null;
}

/** The newest value of every line of the studies in a pane. */
export function studyTags(
  studies: readonly StudySpec[],
  yScale: YScale,
  lastIdx: number,
  /** Precision of a study that names none. */
  fallback: number | 'price' | 'volume',
  pricePrec: number,
): AxisTag[] {
  const tags: AxisTag[] = [];
  for (const s of studies) {
    const fmt = studyFormatter(s.precision ?? fallback, pricePrec);
    for (const p of s.plots) {
      if (p.kind !== 'line') continue;
      const v = p.values[lastIdx];
      if (v === undefined || !Number.isFinite(v)) continue;
      tags.push({ y: yScale.toPx(v), text: fmt(v), bg: p.color, fg: '#ffffff' });
    }
  }
  return tags;
}

/** Tags of the price pane: last price, trades, and the lines of the host. */
export function priceTags(p: {
  last: Candle | undefined;
  yScale: YScale;
  mode: ScaleMode;
  base: number;
  precision: number;
  theme: Theme;
  countdown: string | undefined;
  trades: readonly TradeLine[];
  activeTrade: string | null;
  overlayLines: readonly OverlayLine[];
}): AxisTag[] {
  const { last, yScale, mode, base, precision, theme } = p;
  const tags: AxisTag[] = [];
  if (last)
    tags.push({
      y: yScale.toPx(last.close),
      text:
        mode === 'percent'
          ? formatPercent(toScaleSpace(last.close, 'percent', base))
          : formatValue(last.close, precision),
      bg: last.close >= last.open ? theme.up : theme.down,
      fg: '#ffffff',
      sub: p.countdown,
    });
  for (const l of p.trades)
    if (!l.quiet || l.id === p.activeTrade)
      tags.push({
        y: yScale.toPx(l.price),
        text: formatValue(l.price, precision),
        bg: l.color,
        fg: '#ffffff',
        hideOffscreen: true,
      });
  for (const o of p.overlayLines)
    tags.push({
      y: yScale.toPx(o.price),
      text: formatValue(o.price, precision),
      bg: o.color,
      fg: o.icon ? '#1a1205' : '#ffffff',
      icon: o.icon,
      hideOffscreen: true,
    });
  return tags;
}

/** Where the markers of the visible bars go. Several on one bar are stacked. */
export function placeMarkers(p: {
  markers: readonly Marker[];
  view: TimeRange;
  interval: number;
  /** As they came. */
  raw: readonly Candle[];
  /** As they are shown. */
  candles: readonly Candle[];
  xScale: LinearScale;
  yScale: YScale;
  hovered: string | null;
}): MarkerGeom[] {
  const { view, interval, raw, candles, xScale, yScale } = p;
  const out: MarkerGeom[] = [];
  const stack = new Map<string, number>();
  for (const m of p.markers) {
    if (m.time < view.from - interval || m.time > view.to) continue;
    const i = indexAtTime(raw, m.time, interval);
    const bar = i >= 0 ? (candles[i] as Candle) : null;
    const x = xScale.toPx((bar ? bar.time : m.time) + interval / 2);
    const key = `${i}|${m.side}`;
    const k = stack.get(key) ?? 0;
    stack.set(key, k + 1);
    let y: number;
    if (m.side === 'buy') y = yScale.toPx(bar ? bar.low : m.price) + 12 + k * 16;
    else if (m.side === 'sell') y = yScale.toPx(bar ? bar.high : m.price) - 12 - k * 16;
    else y = yScale.toPx(m.price);
    out.push({
      marker: m,
      x,
      y,
      hovered: p.hovered === m.id,
      entryY: yScale.toPx(m.price),
      stopY: m.stop != null ? yScale.toPx(m.stop) : null,
      targetY: m.target != null ? yScale.toPx(m.target) : null,
    });
  }
  return out;
}
