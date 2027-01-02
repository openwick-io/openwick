import { ema, getIndicator, sma } from '@openwick/indicators';
import type { Anchor } from '@openwick/chart';
import {
  conditionsOf,
  isBarCondition,
  type Alert,
  type AlertCondition,
  type CrossDir,
} from './types';

/** Types of drawing a price alert can follow, mapped to how their line is built. */
const LINE_TYPES = ['trend', 'ray', 'info-line', 'extended', 'trend-angle'];
const HORIZONTAL_TYPES = ['hline', 'hray'];
const FIB_TYPES = ['fib'];

export const isAlertableDrawing = (type: string): boolean =>
  LINE_TYPES.includes(type) || HORIZONTAL_TYPES.includes(type) || FIB_TYPES.includes(type);

export const isFibDrawing = (type: string): boolean => FIB_TYPES.includes(type);

/**
 * Price of a drawing's line at `time`, or null when the line does not exist there
 * (finite segments are not projected past their anchors).
 */
export function drawingPriceAt(
  c: Extract<AlertCondition, { kind: 'drawing' }>,
  time: number,
): number | null {
  const [a, b] = c.points as [Anchor | undefined, Anchor | undefined];
  if (!a) return null;
  if (HORIZONTAL_TYPES.includes(c.drawingType)) return a.price;
  if (!b) return null;
  if (FIB_TYPES.includes(c.drawingType)) {
    // Same formula as the chart's fibLevels(): level 0 at the second anchor, 1 at the first.
    return c.level === null ? null : b.price + (a.price - b.price) * c.level;
  }
  if (!LINE_TYPES.includes(c.drawingType)) return null;
  if (a.time === b.time) return null;
  const [p0, p1] = a.time <= b.time ? [a, b] : [b, a];
  const right = c.drawingType === 'ray' || c.drawingType === 'extended' || c.extendRight === true;
  const left = c.drawingType === 'extended' || c.extendLeft === true;
  if (time > p1.time && !right) return null;
  if (time < p0.time && !left) return null;
  return p0.price + ((p1.price - p0.price) * (time - p0.time)) / (p1.time - p0.time);
}

export interface EvalCtx {
  price: number;
  /** Event time (Unix ms): tick time or closed bar open time. */
  time: number;
  /** Price `minutes` ago, or null if unknown (rolling history). */
  priceAgo?(minutes: number): number | null;
  /** Closed candles, oldest first, newest = the bar that just closed (indicator alerts). */
  candles?: readonly {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }[];
}

export interface EvalResult {
  /** Memory carried to the next evaluation of this alert (null = nothing known yet). */
  mem: number | null;
  /** Trigger text when the condition just became true. */
  fire: string | null;
}

const side = (price: number, level: number): number => (price > level ? 1 : price < level ? -1 : 0);

function crossed(mem: number | null, now: number, dir: CrossDir): boolean {
  if (mem === null || now === 0 || mem === now) return false;
  return dir === 'either' || (dir === 'up' ? now === 1 : now === -1);
}

function crossResult(mem: number | null, s: number, dir: CrossDir, text: string): EvalResult {
  const fire = crossed(mem, s, dir) ? text : null;
  // `0` (exactly on the level) keeps the previous side so touching then moving on still counts once.
  return { mem: s === 0 ? mem : s, fire };
}

const fmtN = (n: number): string => {
  const a = Math.abs(n);
  const d = a >= 1000 ? 2 : a >= 1 ? 4 : 8;
  return String(Number(n.toFixed(d)));
};
export { fmtN as formatLevel };

const DIR_WORD: Record<CrossDir, string> = { up: 'up', down: 'down', either: '' };

const isOn = (v: number, op: 'above' | 'below', level: number) =>
  op === 'above' ? v > level : v < level;
type Series = ArrayLike<number>;
function maSeries(
  c: Extract<AlertCondition, { kind: 'ma-cross' }>,
  bars: readonly { close: number }[],
): [fast: Series, slow: Series] {
  const closes = bars.map((b) => b.close);
  const ma = c.ma === 'ema' ? ema : sma;
  return [ma(closes, c.fast), ma(closes, c.slow)];
}

/** Is the condition true now? Null when nobody knows yet. */
export function holds(c: AlertCondition, ctx: EvalCtx): boolean | null {
  const p = ctx.price;
  const beyond = (level: number, dir: CrossDir) =>
    dir === 'either' ? null : dir === 'up' ? p > level : p < level;
  switch (c.kind) {
    case 'cross':
      return beyond(c.level, c.dir);
    case 'range':
      return (p >= c.low && p <= c.high) === (c.mode === 'enter');
    case 'pctmove': {
      const ref = ctx.priceAgo?.(c.minutes);
      if (ref === null || ref === undefined || ref <= 0) return null;
      const chg = ((p - ref) / ref) * 100;
      return (c.dir === 'up' ? chg : c.dir === 'down' ? -chg : Math.abs(chg)) >= c.pct;
    }
    case 'drawing': {
      const lvl = drawingPriceAt(c, ctx.time);
      return lvl === null ? null : beyond(lvl, c.dir);
    }
    case 'indicator': {
      const bars = ctx.candles;
      const v = bars?.length
        ? getIndicator(c.indicator)?.compute(bars, c.params)[c.output]?.[bars.length - 1]
        : undefined;
      return v === undefined || !Number.isFinite(v) ? null : isOn(v, c.op, c.level);
    }
    case 'ma-cross': {
      const bars = ctx.candles;
      if (!bars?.length || c.dir === 'either') return null;
      const [f, s] = maSeries(c, bars).map((x) => x[bars.length - 1]) as [number, number];
      if (!Number.isFinite(f) || !Number.isFinite(s)) return null;
      return c.dir === 'up' ? f > s : f < s;
    }
  }
}

/** Fires when the last of several conditions becomes true while the others are. */
function evaluateAll(alert: Alert, ctx: EvalCtx, mem: number | null): EvalResult {
  let known = true;
  for (const c of conditionsOf(alert)) {
    const on = holds(c, ctx);
    if (on === false) return { mem: 0, fire: null };
    known &&= on !== null;
  }
  if (!known) return { mem, fire: null };
  return { mem: 1, fire: mem === 0 ? describeCondition(alert) : null };
}

/** Edge-triggered evaluation: fires when the condition becomes true, never while it stays true. */
export function evaluate(alert: Alert, ctx: EvalCtx, mem: number | null): EvalResult {
  const c = alert.condition;
  const p = ctx.price;
  if (!Number.isFinite(p)) return { mem, fire: null };
  if (alert.more?.length) return evaluateAll(alert, ctx, mem);
  switch (c.kind) {
    case 'cross':
      return crossResult(
        mem,
        side(p, c.level),
        c.dir,
        `Price crossed ${DIR_WORD[c.dir]} ${fmtN(c.level)}`.replace('  ', ' '),
      );
    case 'range': {
      const inside = p >= c.low && p <= c.high ? 1 : 0;
      const hit =
        mem !== null && mem !== inside && (c.mode === 'enter' ? inside === 1 : inside === 0);
      return {
        mem: inside,
        fire: hit
          ? `Price ${c.mode === 'enter' ? 'entered' : 'left'} ${fmtN(c.low)} – ${fmtN(c.high)}`
          : null,
      };
    }
    case 'pctmove': {
      const ref = ctx.priceAgo?.(c.minutes);
      if (ref === null || ref === undefined || ref <= 0) return { mem, fire: null };
      const chg = ((p - ref) / ref) * 100;
      const on =
        c.dir === 'up' ? chg >= c.pct : c.dir === 'down' ? chg <= -c.pct : Math.abs(chg) >= c.pct;
      return {
        mem: on ? 1 : 0,
        fire:
          on && mem === 0
            ? `Moved ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% in ${c.minutes} min`
            : null,
      };
    }
    case 'drawing': {
      const lvl = drawingPriceAt(c, ctx.time);
      if (lvl === null) return { mem, fire: null };
      const what =
        c.level === null ? 'line' : `${c.drawingType === 'fib' ? 'fib ' : ''}level ${c.level}`;
      return crossResult(
        mem,
        side(p, lvl),
        c.dir,
        `Price crossed ${DIR_WORD[c.dir]} ${what} (${fmtN(lvl)})`.replace('  ', ' '),
      );
    }
    case 'indicator': {
      const bars = ctx.candles;
      const def = getIndicator(c.indicator);
      if (!bars || bars.length < 2 || !def) return { mem, fire: null };
      const series = def.compute(bars, c.params)[c.output];
      if (!series) return { mem, fire: null };
      const cur = series[bars.length - 1] as number;
      const prev = series[bars.length - 2] as number;
      if (!Number.isFinite(cur) || !Number.isFinite(prev)) return { mem, fire: null };
      const on = (v: number) => isOn(v, c.op, c.level);
      return {
        mem: on(cur) ? 1 : 0,
        fire:
          on(cur) && !on(prev)
            ? `${def.shortName} ${c.op === 'above' ? 'above' : 'below'} ${fmtN(c.level)} (${fmtN(cur)})`
            : null,
      };
    }
    case 'ma-cross': {
      const bars = ctx.candles;
      if (!bars || bars.length < 2) return { mem, fire: null };
      const [f, s] = maSeries(c, bars);
      const sideAt = (i: number): number => {
        const a = f[i] as number;
        const b = s[i] as number;
        return Number.isFinite(a) && Number.isFinite(b) ? side(a, b) : 0;
      };
      const now = sideAt(bars.length - 1);
      const before = sideAt(bars.length - 2);
      const hit =
        before !== 0 &&
        now !== 0 &&
        before !== now &&
        (c.dir === 'either' || (c.dir === 'up' ? now === 1 : now === -1));
      const name = c.ma.toUpperCase();
      return {
        mem: now,
        fire: hit
          ? `${name} ${c.fast} crossed ${now === 1 ? 'above' : 'below'} ${name} ${c.slow}`
          : null,
      };
    }
  }
}

/** Levels worth drawing on the chart for an alert (price lines with a bell tag). */
export const overlayLevels = (a: Alert): number[] =>
  conditionsOf(a).flatMap((c) =>
    c.kind === 'cross' ? [c.level] : c.kind === 'range' ? [c.low, c.high] : [],
  );

/** Short human description of the condition, for lists. */
export function describeCondition(a: Alert): string {
  if (!a.more?.length) return describeOne(a.condition, a.timeframe);
  const all = conditionsOf(a);
  const tf = all.some(isBarCondition) ? ` · ${a.timeframe}` : '';
  return all.map(describeState).join(' and ') + tf;
}

/** One of several conditions: what has to be true. */
function describeState(c: AlertCondition): string {
  const way = 'dir' in c && c.dir === 'down' ? 'below' : 'above';
  switch (c.kind) {
    case 'cross':
      return `Price ${way} ${fmtN(c.level)}`;
    case 'range':
      return `Price ${c.mode === 'enter' ? 'inside' : 'outside'} ${fmtN(c.low)} – ${fmtN(c.high)}`;
    case 'pctmove':
      return describeOne(c, '');
    case 'drawing':
      return `Price ${way} ${c.drawingType}${c.level === null ? '' : ' ' + c.level}`;
    case 'indicator':
      return `${c.indicator.toUpperCase()} ${c.op} ${fmtN(c.level)}`;
    case 'ma-cross':
      return `${c.ma.toUpperCase()} ${c.fast} ${way} ${c.slow}`;
  }
}

function describeOne(c: AlertCondition, timeframe: string): string {
  switch (c.kind) {
    case 'cross':
      return `Crosses ${c.dir === 'either' ? '' : c.dir + ' '}${fmtN(c.level)}`;
    case 'range':
      return `${c.mode === 'enter' ? 'Enters' : 'Exits'} ${fmtN(c.low)} – ${fmtN(c.high)}`;
    case 'pctmove':
      return `${c.dir === 'either' ? '±' : c.dir === 'up' ? '+' : '−'}${c.pct}% in ${c.minutes} min`;
    case 'drawing':
      return `Crosses ${c.dir === 'either' ? '' : c.dir + ' '}${c.drawingType}${c.level === null ? '' : ' ' + c.level}`;
    case 'indicator':
      return `${c.indicator.toUpperCase()} ${c.op} ${fmtN(c.level)} · ${timeframe}`;
    case 'ma-cross':
      return `${c.ma.toUpperCase()} ${c.fast}/${c.slow} cross ${c.dir === 'either' ? '' : c.dir} · ${timeframe}`;
  }
}
