import type { Tick } from '../types';

/** Round `x` to `d` decimals, killing float noise like 0.30000000000000004. */
function roundTo(x: number, d: number): number {
  const f = 10 ** d;
  return Math.round(x * f) / f + 0; // + 0 turns -0 into 0
}

/** A "nice" step (1, 2, 5 x 10^n) so that roughly `target` ticks fit in `range`. */
export function niceStep(range: number, target: number): number {
  if (!(range > 0) || !(target > 0)) return 1;
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const m = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
  return m * mag;
}

/** Number of decimals needed to display multiples of `step` exactly. */
export function decimalsForStep(step: number): number {
  if (!(step > 0)) return 2;
  return Math.min(10, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
}

/** Tick values within [min,max], multiples of a nice step. */
export function niceTicks(
  min: number,
  max: number,
  target = 6,
): { values: number[]; step: number } {
  if (!(max > min)) return { values: [], step: 1 };
  const step = niceStep(max - min, target);
  const dec = decimalsForStep(step);
  const values: number[] = [];
  const first = Math.ceil(min / step - 1e-9);
  for (let k = first; k * step <= max + step * 1e-9; k++) {
    values.push(roundTo(k * step, dec));
    if (values.length > 1000) break;
  }
  return { values, step };
}

const priceFormats = new Map<number, Intl.NumberFormat>();

/** Grouped fixed-decimal format. Formatters are cached: constructing one per call is very slow. */
export function formatPrice(v: number, decimals: number): string {
  let f = priceFormats.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: true,
    });
    priceFormats.set(decimals, f);
  }
  return f.format(v);
}

/** Price ticks with labels formatted to a consistent number of decimals. */
export function priceTicks(min: number, max: number, target = 6): Tick[] {
  const { values, step } = niceTicks(min, max, target);
  const dec = decimalsForStep(step);
  return values.map((value) => ({ value, label: formatPrice(value, dec) }));
}

/** Decimals suitable for the crosshair label given the visible price range. */
export function decimalsForRange(min: number, max: number, target = 6): number {
  return decimalsForStep(niceStep(max - min, target));
}
