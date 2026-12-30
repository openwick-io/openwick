import { pricePrecision } from '@openwick/chart';
import { isPerp, parseSymbolId, sourceOf, symbolParts } from '../data';
import type { Account, Instrument } from './types';

/** 0.01, 1, ... without the noise of floats. */
const power = (digits: number): string => (digits <= 0 ? '1' : `0.${'0'.repeat(digits - 1)}1`);

/** A plain decimal for the Rust core: never `1e-7`. */
export const decimal = (v: number): string => {
  const s = String(v);
  return s.includes('e') ? v.toFixed(12).replace(/0+$/, '').replace(/\.$/, '') : s;
};

/** The market with rules for paper trading, or null when it cannot be traded (imported data). */
export function paperInstrument(
  id: string,
  price: number,
  account: Account | null,
  /** The price step of the exchange; until it is known, one that fits the price. */
  tick?: string,
): Instrument | null {
  const { base, quote } = symbolParts(id);
  if (sourceOf(id) === 'csv' || !quote || !(price > 0)) return null;
  // The size step depends on the price. What is held keeps the step it was bought with, so nothing is left over.
  const known = account?.positions?.[id]?.instrument ?? account?.holdings[id]?.instrument;
  if (known) return tick ? { ...known, tick } : known;
  return {
    id,
    base,
    quote,
    tick: tick ?? power(pricePrecision(price)),
    // One step is worth about 0.01 to 0.1 of the quote currency.
    step: power(Math.min(8, Math.ceil(Math.log10(price / 0.1)))),
    min_notional: ['BTC', 'ETH', 'BNB'].includes(quote) ? '0.0001' : '5',
    perp: isPerp(parseSymbolId(id).symbol),
  };
}

/** The nearest price the market allows, as text for the Rust core. */
export function onTick(price: number, ins: Instrument): string {
  const tick = Number(ins.tick);
  const digits = (ins.tick.split('.')[1] ?? '').length;
  return (Math.round(price / tick) * tick).toFixed(digits);
}
