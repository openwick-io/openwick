import { ema, getIndicator, sma } from '@openwick/indicators';
import type { Anchor } from '@openwick/chart';
import type { Alert, AlertCondition, CrossDir } from './types';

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

/** Edge-triggered evaluation: fires when the condition becomes true, never while it stays true. */
export function evaluate(alert: Alert, ctx: EvalCtx, mem: number | null): EvalResult {
  const c = alert.condition;
  const p = ctx.price;
  if (!Number.isFinite(p)) return { mem, fire: null };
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
      const on = (v: number) => (c.op === 'above' ? v > c.level : v < c.level);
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
      const closes = bars.map((b) => b.close);
      const f = (c.ma === 'ema' ? ema : sma)(closes, c.fast);
      const s = (c.ma === 'ema' ? ema : sma)(closes, c.slow);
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
export function overlayLevels(a: Alert): number[] {
  const c = a.condition;
  if (c.kind === 'cross') return [c.level];
  if (c.kind === 'range') return [c.low, c.high];
  return [];
}

/** Short human description of the condition, for lists. */
export function describeCondition(a: Alert): string {
  const c = a.condition;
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
      return `${c.indicator.toUpperCase()} ${c.op} ${fmtN(c.level)} · ${a.timeframe}`;
    case 'ma-cross':
      return `${c.ma.toUpperCase()} ${c.fast}/${c.slow} cross ${c.dir === 'either' ? '' : c.dir} · ${a.timeframe}`;
  }
}
