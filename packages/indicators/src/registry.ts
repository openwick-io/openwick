import { atr, bollinger, ema, macd, obv, rsi, sma, stochastic, vwap, wma } from './series';
import { columns, isSourceKey, source, type BarLike, type SourceKey } from './source';

export type ParamValue = number | string;
export type Params = Record<string, ParamValue>;

export type InputDef =
  | {
      key: string;
      label: string;
      type: 'int' | 'float';
      default: number;
      min?: number;
      max?: number;
      step?: number;
    }
  | { key: string; label: string; type: 'source'; default: SourceKey };

export interface OutputDef {
  key: string;
  label: string;
  color: string;
  /** 'volume' = histogram coloured by candle direction (the renderer decides colours). */
  style: 'line' | 'histogram' | 'volume';
  lineWidth?: number;
  /** Histogram colour for negative values. */
  colorNeg?: string;
}

export type IndicatorId =
  | 'sma'
  | 'ema'
  | 'wma'
  | 'bb'
  | 'vwap'
  | 'rsi'
  | 'macd'
  | 'stoch'
  | 'atr'
  | 'obv'
  | 'volma'
  | 'vpvr';

export interface IndicatorDef {
  id: IndicatorId;
  name: string;
  shortName: string;
  description: string;
  category: 'Trend' | 'Momentum' | 'Volatility' | 'Volume';
  pane: 'price' | 'separate';
  inputs: InputDef[];
  outputs: OutputDef[];
  hlines?: { value: number; label: string }[];
  /** Shade between two outputs (e.g. BB upper/lower) or between the first two hlines (RSI 70/30). */
  fill?: { between: 'outputs'; a: string; b: string } | { between: 'hlines' };
  /** Fixed scale range for the pane (RSI/Stoch 0..100); omit for auto. */
  range?: { min: number; max: number };
  /** 'price' = use symbol price precision; 'volume' = compact (K/M); number = fixed decimals. */
  precision: 'price' | 'volume' | number;
  /** Volume by price of what is on screen. The chart counts it, so there are no outputs. */
  profile?: true;
  compute(bars: readonly BarLike[], params: Params): Record<string, Float64Array>;
}

export const PALETTE = {
  blue: '#4f8cff',
  amber: '#f5a524',
  violet: '#c084fc',
  cyan: '#22d3ee',
  pink: '#f472b6',
  lime: '#a3e635',
  green: '#3fb68b',
  red: '#ef5b6b',
  slate: '#94a3b8',
} as const;

const num = (p: Params, k: string): number => Number(p[k]);
const src = (p: Params, k = 'source'): SourceKey => {
  const v = p[k];
  return isSourceKey(v) ? v : 'close';
};

const len = (def: number, max = 500): InputDef => ({
  key: 'length',
  label: 'Length',
  type: 'int',
  default: def,
  min: 1,
  max,
  step: 1,
});
const srcInput: InputDef = { key: 'source', label: 'Source', type: 'source', default: 'close' };

export const INDICATORS: readonly IndicatorDef[] = [
  {
    id: 'sma',
    name: 'Simple Moving Average',
    shortName: 'SMA',
    description: 'Arithmetic mean of the source over the last N bars.',
    category: 'Trend',
    pane: 'price',
    inputs: [len(20), srcInput],
    outputs: [{ key: 'sma', label: 'SMA', color: PALETTE.blue, style: 'line' }],
    precision: 'price',
    compute: (bars, p) => ({ sma: sma(source(bars, src(p)), num(p, 'length')) }),
  },
  {
    id: 'ema',
    name: 'Exponential Moving Average',
    shortName: 'EMA',
    description: 'Moving average that weights recent bars exponentially more.',
    category: 'Trend',
    pane: 'price',
    inputs: [len(21), srcInput],
    outputs: [{ key: 'ema', label: 'EMA', color: PALETTE.amber, style: 'line' }],
    precision: 'price',
    compute: (bars, p) => ({ ema: ema(source(bars, src(p)), num(p, 'length')) }),
  },
  {
    id: 'wma',
    name: 'Weighted Moving Average',
    shortName: 'WMA',
    description: 'Linearly weighted moving average; the newest bar weighs most.',
    category: 'Trend',
    pane: 'price',
    inputs: [len(20), srcInput],
    outputs: [{ key: 'wma', label: 'WMA', color: PALETTE.violet, style: 'line' }],
    precision: 'price',
    compute: (bars, p) => ({ wma: wma(source(bars, src(p)), num(p, 'length')) }),
  },
  {
    id: 'bb',
    name: 'Bollinger Bands',
    shortName: 'BB',
    description: 'SMA with bands at a multiple of the standard deviation.',
    category: 'Volatility',
    pane: 'price',
    inputs: [
      len(20),
      { key: 'mult', label: 'StdDev', type: 'float', default: 2, min: 0.1, max: 10, step: 0.1 },
      srcInput,
    ],
    outputs: [
      { key: 'upper', label: 'Upper', color: PALETTE.cyan, style: 'line' },
      { key: 'middle', label: 'Basis', color: PALETTE.pink, style: 'line' },
      { key: 'lower', label: 'Lower', color: PALETTE.cyan, style: 'line' },
    ],
    fill: { between: 'outputs', a: 'upper', b: 'lower' },
    precision: 'price',
    compute: (bars, p) => {
      const b = bollinger(source(bars, src(p)), num(p, 'length'), num(p, 'mult'));
      return { upper: b.upper, middle: b.middle, lower: b.lower };
    },
  },
  {
    id: 'vwap',
    name: 'Volume Weighted Average Price',
    shortName: 'VWAP',
    description: 'Average price weighted by volume, reset every UTC day.',
    category: 'Volume',
    pane: 'price',
    inputs: [],
    outputs: [{ key: 'vwap', label: 'VWAP', color: PALETTE.lime, style: 'line' }],
    precision: 'price',
    compute: (bars) => {
      const c = columns(bars);
      return { vwap: vwap(c.time, c.high, c.low, c.close, c.volume) };
    },
  },
  {
    id: 'rsi',
    name: 'Relative Strength Index',
    shortName: 'RSI',
    description: 'Momentum oscillator (0-100) comparing average gains to average losses.',
    category: 'Momentum',
    pane: 'separate',
    inputs: [len(14), srcInput],
    outputs: [{ key: 'rsi', label: 'RSI', color: PALETTE.violet, style: 'line' }],
    hlines: [
      { value: 70, label: 'Overbought' },
      { value: 30, label: 'Oversold' },
    ],
    fill: { between: 'hlines' },
    range: { min: 0, max: 100 },
    precision: 2,
    compute: (bars, p) => ({ rsi: rsi(source(bars, src(p)), num(p, 'length')) }),
  },
  {
    id: 'macd',
    name: 'MACD',
    shortName: 'MACD',
    description: 'Difference of a fast and a slow EMA, with a signal line and histogram.',
    category: 'Momentum',
    pane: 'separate',
    inputs: [
      { key: 'fast', label: 'Fast length', type: 'int', default: 12, min: 1, max: 500, step: 1 },
      { key: 'slow', label: 'Slow length', type: 'int', default: 26, min: 1, max: 500, step: 1 },
      { key: 'signal', label: 'Signal length', type: 'int', default: 9, min: 1, max: 500, step: 1 },
      srcInput,
    ],
    outputs: [
      {
        key: 'hist',
        label: 'Histogram',
        color: PALETTE.green,
        colorNeg: PALETTE.red,
        style: 'histogram',
      },
      { key: 'macd', label: 'MACD', color: PALETTE.blue, style: 'line' },
      { key: 'signal', label: 'Signal', color: PALETTE.amber, style: 'line' },
    ],
    hlines: [{ value: 0, label: 'Zero' }],
    precision: 'price',
    compute: (bars, p) => {
      const m = macd(source(bars, src(p)), num(p, 'fast'), num(p, 'slow'), num(p, 'signal'));
      return { hist: m.hist, macd: m.macd, signal: m.signal };
    },
  },
  {
    id: 'stoch',
    name: 'Stochastic',
    shortName: 'Stoch',
    description: 'Position of the close within the recent high-low range (0-100).',
    category: 'Momentum',
    pane: 'separate',
    inputs: [
      { key: 'k', label: '%K length', type: 'int', default: 14, min: 1, max: 500, step: 1 },
      { key: 'smooth', label: '%K smoothing', type: 'int', default: 3, min: 1, max: 100, step: 1 },
      { key: 'd', label: '%D smoothing', type: 'int', default: 3, min: 1, max: 100, step: 1 },
    ],
    outputs: [
      { key: 'k', label: '%K', color: PALETTE.blue, style: 'line' },
      { key: 'd', label: '%D', color: PALETTE.amber, style: 'line' },
    ],
    hlines: [
      { value: 80, label: 'Upper' },
      { value: 20, label: 'Lower' },
    ],
    fill: { between: 'hlines' },
    range: { min: 0, max: 100 },
    precision: 2,
    compute: (bars, p) => {
      const c = columns(bars);
      const s = stochastic(c.high, c.low, c.close, num(p, 'k'), num(p, 'smooth'), num(p, 'd'));
      return { k: s.k, d: s.d };
    },
  },
  {
    id: 'atr',
    name: 'Average True Range',
    shortName: 'ATR',
    description: 'Wilder-smoothed true range, a measure of volatility.',
    category: 'Volatility',
    pane: 'separate',
    inputs: [len(14)],
    outputs: [{ key: 'atr', label: 'ATR', color: PALETTE.pink, style: 'line' }],
    precision: 'price',
    compute: (bars, p) => {
      const c = columns(bars);
      return { atr: atr(c.high, c.low, c.close, num(p, 'length')) };
    },
  },
  {
    id: 'obv',
    name: 'On Balance Volume',
    shortName: 'OBV',
    description: 'Cumulative volume, added on up closes and subtracted on down closes.',
    category: 'Volume',
    pane: 'separate',
    inputs: [],
    outputs: [{ key: 'obv', label: 'OBV', color: PALETTE.cyan, style: 'line' }],
    precision: 'volume',
    compute: (bars) => {
      const c = columns(bars);
      return { obv: obv(c.close, c.volume) };
    },
  },
  {
    id: 'volma',
    name: 'Volume with Moving Average',
    shortName: 'Vol MA',
    description: 'Volume histogram with a simple moving average of volume.',
    category: 'Volume',
    pane: 'separate',
    inputs: [len(20)],
    outputs: [
      { key: 'volume', label: 'Volume', color: PALETTE.slate, style: 'volume' },
      { key: 'ma', label: 'MA', color: PALETTE.amber, style: 'line' },
    ],
    precision: 'volume',
    compute: (bars, p) => {
      const v = source(bars, 'volume');
      return { volume: v, ma: sma(v, num(p, 'length')) };
    },
  },
  {
    id: 'vpvr',
    name: 'Volume Profile',
    shortName: 'Volume Profile',
    description:
      'Volume at each price, for the candles on screen. Marks the price with the most volume.',
    category: 'Volume',
    pane: 'price',
    inputs: [
      { key: 'rows', label: 'Rows', type: 'int', default: 24, min: 5, max: 200, step: 1 },
      { key: 'area', label: 'Value area (%)', type: 'int', default: 70, min: 1, max: 100, step: 1 },
      { key: 'width', label: 'Width (%)', type: 'int', default: 30, min: 5, max: 100, step: 1 },
    ],
    outputs: [],
    precision: 'price',
    profile: true,
    compute: () => ({}),
  },
];

export function getIndicator(id: string): IndicatorDef | undefined {
  return INDICATORS.find((d) => d.id === id);
}

export function defaultParams(def: IndicatorDef): Params {
  const out: Params = {};
  for (const i of def.inputs) out[i.key] = i.default;
  return out;
}

/** Validate user/persisted params: clamp numbers, fall back to defaults, drop unknown keys. */
export function sanitizeParams(def: IndicatorDef, p: Partial<Params> | undefined): Params {
  const out: Params = {};
  for (const i of def.inputs) {
    const v = p?.[i.key];
    if (i.type === 'source') {
      out[i.key] = isSourceKey(v) ? v : i.default;
      continue;
    }
    let n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    if (!Number.isFinite(n)) n = i.default;
    if (i.type === 'int') n = Math.round(n);
    if (i.min !== undefined) n = Math.max(i.min, n);
    if (i.max !== undefined) n = Math.min(i.max, n);
    out[i.key] = n;
  }
  return out;
}

/** Short legend title, e.g. "SMA 20 close" or "MACD 12 26 9 close". */
export function studyTitle(def: IndicatorDef, p: Params): string {
  if (def.profile) return def.shortName;
  const parts: string[] = [def.shortName];
  for (const i of def.inputs) {
    const v = p[i.key] ?? i.default;
    parts.push(String(v));
  }
  return parts.join(' ');
}
