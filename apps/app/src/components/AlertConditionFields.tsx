import { toolDef, type Drawing } from '@openwick/chart';
import { isAlertableDrawing, isFibDrawing } from '../alerts/evaluate';
import type { AlertCondition, CrossDir } from '../alerts/types';

type Type = 'cross' | 'range' | 'pctmove' | 'drawing' | 'rsi' | 'ma-cross';

/** What the fields of one condition contain, as typed. */
export interface Draft {
  type: Type;
  price: string;
  dir: CrossDir;
  low: string;
  high: string;
  mode: 'enter' | 'exit';
  pct: string;
  minutes: string;
  drawingId: string;
  fibLevel: string;
  rsiLen: string;
  rsiOp: 'above' | 'below';
  rsiLevel: string;
  ma: 'ema' | 'sma';
  fast: string;
  slow: string;
}

const num = (s: string): number => (s.trim() === '' ? NaN : Number(s));
function round(n: number): number {
  const a = Math.abs(n);
  return Number(n.toFixed(a >= 1000 ? 2 : a >= 1 ? 4 : 8));
}

export function draftOf(
  c: AlertCondition | undefined,
  o: { last: number | null; drawings: Drawing[]; price?: number; drawingId?: string },
): Draft {
  const { last, drawings } = o;
  const drawing = drawings.find(
    (d) => d.id === (c?.kind === 'drawing' ? c.drawingId : o.drawingId),
  );
  const price = c?.kind === 'cross' ? c.level : (o.price ?? last ?? undefined);
  const near = (f: number) => (last ? String(round(last * f)) : '');
  return {
    type: c ? (c.kind === 'indicator' ? 'rsi' : c.kind) : drawing ? 'drawing' : 'cross',
    price: price === undefined ? '' : String(round(price)),
    dir:
      c && 'dir' in c
        ? c.dir
        : o.price !== undefined && last !== null
          ? o.price >= last
            ? 'up'
            : 'down'
          : 'either',
    low: c?.kind === 'range' ? String(c.low) : near(0.99),
    high: c?.kind === 'range' ? String(c.high) : near(1.01),
    mode: c?.kind === 'range' ? c.mode : 'enter',
    pct: c?.kind === 'pctmove' ? String(c.pct) : '2',
    minutes: c?.kind === 'pctmove' ? String(c.minutes) : '60',
    drawingId: drawing?.id ?? drawings[0]?.id ?? '',
    fibLevel: c?.kind === 'drawing' && c.level !== null ? String(c.level) : 'line',
    rsiLen: c?.kind === 'indicator' ? String(c.params.length ?? 14) : '14',
    rsiOp: c?.kind === 'indicator' ? c.op : 'above',
    rsiLevel: c?.kind === 'indicator' ? String(c.level) : '70',
    ma: c?.kind === 'ma-cross' ? c.ma : 'ema',
    fast: c?.kind === 'ma-cross' ? String(c.fast) : '9',
    slow: c?.kind === 'ma-cross' ? String(c.slow) : '21',
  };
}

export const needsBars = (d: Draft): boolean => d.type === 'rsi' || d.type === 'ma-cross';
export const alertableDrawings = (all: Drawing[]): Drawing[] =>
  all.filter((d) => isAlertableDrawing(d.type));

/** With others a condition is a state ("price above"), which has no "either way". */
const dirOf = (d: Draft, several: boolean): CrossDir =>
  several && d.type !== 'pctmove' && d.dir === 'either' ? 'up' : d.dir;

/** The condition, or what is wrong with the input. */
export function conditionOf(
  d: Draft,
  drawings: Drawing[],
  several: boolean,
): AlertCondition | string {
  const dir = dirOf(d, several);
  switch (d.type) {
    case 'cross': {
      const level = num(d.price);
      return Number.isFinite(level) && level > 0
        ? { kind: 'cross', level, dir }
        : 'Enter a price above 0.';
    }
    case 'range': {
      const l = num(d.low);
      const h = num(d.high);
      return Number.isFinite(l) && Number.isFinite(h) && l < h
        ? { kind: 'range', low: l, high: h, mode: d.mode }
        : 'Enter a range with low below high.';
    }
    case 'pctmove': {
      const pct = num(d.pct);
      const m = num(d.minutes);
      return pct > 0 && m >= 1 && m <= 1000
        ? { kind: 'pctmove', pct, minutes: Math.round(m), dir }
        : 'Enter a percent above 0 and 1 to 1000 minutes.';
    }
    case 'drawing': {
      const drawing = drawings.find((x) => x.id === d.drawingId);
      if (!drawing) return 'Draw a trend line, ray, horizontal line or fib first.';
      const level = d.fibLevel === 'line' ? null : Number(d.fibLevel);
      const fib = isFibDrawing(drawing.type);
      if (fib && level === null) return 'Pick a fib level.';
      return {
        kind: 'drawing',
        drawingId: drawing.id,
        drawingType: drawing.type,
        points: drawing.points,
        extendLeft: drawing.extendLeft === true,
        extendRight: drawing.extendRight === true,
        level: fib ? level : null,
        dir,
      };
    }
    case 'rsi': {
      const len = num(d.rsiLen);
      const level = num(d.rsiLevel);
      return len >= 1 && len <= 500 && level >= 0 && level <= 100
        ? {
            kind: 'indicator',
            indicator: 'rsi',
            params: { length: Math.round(len), source: 'close' },
            output: 'rsi',
            op: d.rsiOp,
            level,
          }
        : 'RSI length 1-500 and level 0-100.';
    }
    case 'ma-cross': {
      const f = num(d.fast);
      const s = num(d.slow);
      return f >= 1 && s > f && s <= 500
        ? { kind: 'ma-cross', ma: d.ma, fast: Math.round(f), slow: Math.round(s), dir }
        : 'Fast length must be below slow length (max 500).';
    }
  }
}

/** The fields of one condition. `several`: the alert has more than this one. */
export function AlertConditionFields(p: {
  draft: Draft;
  onChange(patch: Partial<Draft>): void;
  drawings: Drawing[];
  symbol: string;
  several: boolean;
  /** Added to the test ids of all but the first condition. */
  suffix: string;
}) {
  const { draft: d, several } = p;
  const id = (name: string) => `alert-${name}${p.suffix}`;
  const drawing = p.drawings.find((x) => x.id === d.drawingId);
  const fibLevels =
    drawing && isFibDrawing(drawing.type) ? (toolDef(drawing.type).levels?.all ?? []) : [];
  const text = (label: string, key: keyof Draft, testId: string, any = true) => (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        step={any ? 'any' : undefined}
        data-testid={id(testId)}
        value={d[key]}
        onChange={(e) => p.onChange({ [key]: e.target.value })}
      />
    </label>
  );
  const pick = (
    label: string,
    key: keyof Draft,
    testId: string,
    options: readonly (readonly [value: string, label: string])[],
    value: string = d[key],
  ) => (
    <label className="field">
      <span>{label}</span>
      <select
        data-testid={id(testId)}
        value={value}
        onChange={(e) => p.onChange({ [key]: e.target.value })}
      >
        {options.map(([v, l]) => (
          <option key={v} value={v} disabled={v === 'line'}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
  const showDir =
    d.type === 'cross' || d.type === 'pctmove' || d.type === 'drawing' || d.type === 'ma-cross';
  return (
    <>
      {pick('Condition', 'type', 'type', [
        ['cross', several ? 'Price' : 'Price crossing'],
        ['range', 'Price range'],
        ['pctmove', '% move'],
        ['drawing', 'Drawing (line / fib)'],
        ['rsi', 'RSI'],
        ['ma-cross', several ? 'Moving averages' : 'Moving average cross'],
      ])}
      {d.type === 'cross' && text('Price', 'price', 'price')}
      {d.type === 'range' && (
        <>
          {text('Low', 'low', 'low')}
          {text('High', 'high', 'high')}
          {pick(several ? 'Price is' : 'Trigger when price', 'mode', 'mode', [
            ['enter', several ? 'Inside the range' : 'Enters the range'],
            ['exit', several ? 'Outside the range' : 'Exits the range'],
          ])}
        </>
      )}
      {d.type === 'pctmove' && (
        <>
          {text('Move (%)', 'pct', 'pct')}
          {text('Within (minutes)', 'minutes', 'minutes', false)}
        </>
      )}
      {d.type === 'drawing' &&
        (p.drawings.length === 0 ? (
          <p className="muted">
            No trend line, ray, horizontal line or fib on {p.symbol}. Draw one, select it, then use
            the bell in its settings bar.
          </p>
        ) : (
          <>
            {pick(
              'Drawing',
              'drawingId',
              'drawing',
              p.drawings.map((x, i) => [x.id, `${toolDef(x.type).label} #${i + 1}`] as const),
            )}
            {fibLevels.length > 0 &&
              pick('Level', 'fibLevel', 'fib-level', [
                ['line', 'Select…'],
                ...fibLevels.map((l) => [String(l), String(l)] as const),
              ])}
          </>
        ))}
      {d.type === 'rsi' && (
        <>
          {text('RSI length', 'rsiLen', 'rsi-length', false)}
          {pick(several ? 'RSI is' : 'Trigger when RSI goes', 'rsiOp', 'rsi-op', [
            ['above', 'Above'],
            ['below', 'Below'],
          ])}
          {text('Level', 'rsiLevel', 'rsi-level')}
        </>
      )}
      {d.type === 'ma-cross' && (
        <>
          {pick('Average', 'ma', 'ma', [
            ['ema', 'EMA'],
            ['sma', 'SMA'],
          ])}
          {text('Fast length', 'fast', 'fast', false)}
          {text('Slow length', 'slow', 'slow', false)}
        </>
      )}
      {showDir &&
        (several && d.type !== 'pctmove'
          ? pick(
              d.type === 'ma-cross' ? 'Fast average is' : 'Price is',
              'dir',
              'dir',
              [
                ['up', 'Above'],
                ['down', 'Below'],
              ],
              dirOf(d, several),
            )
          : pick('Direction', 'dir', 'dir', [
              ['either', 'Either way'],
              ['up', d.type === 'pctmove' ? 'Up' : 'Up (crossing above)'],
              ['down', d.type === 'pctmove' ? 'Down' : 'Down (crossing below)'],
            ]))}
    </>
  );
}
