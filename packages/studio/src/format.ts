/** A price with a sensible number of decimals (2 above 1, 5 below). */
export function priceNum(v: number): string {
  const d = v >= 1 ? 2 : 5;
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
