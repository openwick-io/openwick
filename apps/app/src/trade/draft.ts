import type { TradeLine } from '@openwick/chart';
import { amount, signed, type LineColors } from './lines';
import type { Instrument, Side } from './types';

/** The prices of an order that is being written. Empty text: not set. */
export interface DraftPrices {
  price?: string;
  trigger?: string;
  tp?: string;
  sl?: string;
  from?: string;
  to?: string;
}
export type DraftField = keyof DraftPrices;

const NAMES: Record<DraftField, string> = {
  price: 'Limit',
  trigger: 'Stop',
  tp: 'TP',
  sl: 'SL',
  from: 'From',
  to: 'To',
};

/** Lines for an order that is not sent yet. They can be dragged; the ticket follows. */
export function draftLines(o: {
  instrument: Instrument;
  side: Side;
  prices: DraftPrices;
  qty: number;
  /** Where the order would fill, for what TP and SL bring. */
  entry: number;
  rungs: readonly { price: string; qty: string }[];
  colors: LineColors;
}): TradeLine[] {
  const main = o.side === 'buy' ? o.colors.up : o.colors.down;
  const out: TradeLine[] = o.rungs.slice(1, -1).map((r, i) => ({
    id: `draft:rung${i}`,
    price: Number(r.price),
    color: main,
    quiet: true,
    chips: [],
  }));
  for (const [key, text] of Object.entries(o.prices) as [DraftField, string | undefined][]) {
    const price = Number(text);
    if (!(price > 0)) continue;
    const color = key === 'tp' ? o.colors.up : key === 'sl' ? o.colors.down : main;
    const win = (price - o.entry) * o.qty * (o.side === 'buy' ? 1 : -1);
    const ends = key === 'from' || key === 'to';
    const rung = ends && o.rungs.find((r) => Number(r.price) === price);
    out.push({
      id: `draft:${key}`,
      price,
      color,
      draggable: true,
      chips: [
        { text: NAMES[key], color },
        ...((key === 'tp' || key === 'sl') && o.qty > 0
          ? [{ text: `${signed(win)} ${o.instrument.quote}`, color }]
          : rung
            ? [{ text: amount(rung.qty), color, wide: true }]
            : []),
      ],
    });
  }
  return out;
}
