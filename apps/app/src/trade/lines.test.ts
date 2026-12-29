import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { draftLines } from './draft';
import { onTick, paperInstrument } from './instrument';
import { held, protectLine, tradeLines } from './lines';
import { PaperStore } from './paper';
import type { Account, Grid, Instrument } from './types';
import { apply, initSync } from './wasm/openwick_trade.js';

initSync({ module: readFileSync(new URL('./wasm/openwick_trade_bg.wasm', import.meta.url)) });
const ID = 'bitget:BTCUSDT.P';
const PERP = paperInstrument(ID, 50_000, null) as Instrument;
const colors = { up: 'green', down: 'red' };
const run = vi.fn(apply);
let s: PaperStore;

beforeEach(async () => {
  const data = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    },
  });
  s = new PaperStore(
    'p',
    async () => ({ apply: run }),
    () => 1,
  );
  await s.init();
  await s.start('USDT');
});
const account = () => s.get().account as Account;
const equity = (price: number) =>
  Number(account().cash['USDT']) + held(account()).reduce((v, h) => v + h.profit(price), 0);
const short = (value: string) =>
  s.place(
    {
      instrument: PERP,
      side: 'sell',
      size: { unit: 'base', value },
      kind: { type: 'market' },
      take_profit: '45000',
    },
    '50000',
  );
const text = (id: string, price = 50_000) => {
  const lines = tradeLines(account(), { [ID]: price }, colors)[ID] ?? [];
  return lines.find((l) => l.id.startsWith(id))?.chips.map((c) => c.text);
};

describe('trade lines', () => {
  it('show a short with its result, and what the take profit brings', async () => {
    await short('0.1');
    expect(PERP.perp).toBe(true);
    const entry = held(account())[0]!.entry;
    expect(text('position', 49_000)).toEqual([
      'Short 0.1',
      `+${((entry - 49_000) * 0.1).toFixed(2)} USDT`,
      'Paper',
      'SL',
      '×',
    ]);
    expect(text('order')![0]).toBe('TP 0.1');
    expect(text('order')![1]).toMatch(/^\+49\d\.\d\d USDT$/);
    // Only the fee is gone.
    expect(equity(entry)).toBeCloseTo(10_000 - entry * 0.1 * 0.0005, 6);
  });

  it('a stop loss pulled out of the position shows the loss', async () => {
    await short('0.1');
    const l = protectLine('sl', ID, 52_000.04, account(), colors)!;
    expect(l.price).toBe(Number(onTick(52_000.04, PERP)));
    expect(l.chips[1]!.text).toMatch(/^−20\d\.\d\d USDT$/);
    await s.protect(ID, '45000', '52000', '50000');
    expect(account().open.map((o) => o.role)).toEqual(['takeprofit', 'stoploss']);
    expect(text('position')).not.toContain('SL');
  });

  it('1,000 spread from 50k to 60k with 10x: 100 margin, lines without axis tags', async () => {
    const grid: Grid = {
      instrument: PERP,
      side: 'sell',
      from: '50000',
      to: '60000',
      count: 10,
      total: { unit: 'quote', value: '1000' },
      skew: '1',
    };
    const q = s.previewGrid(grid, '49000').quote!;
    expect(Number(q.value)).toBeGreaterThan(990);
    // A tenth, and what is kept back for the fees.
    expect(Number(q.margin)).toBeCloseTo(Number(q.value) * (0.1 + 0.0005), 1);
    await s.placeGrid(grid, '49000');
    const lines = tradeLines(account(), {}, colors)[ID]!;
    expect(lines).toHaveLength(10);
    expect(lines.every((l) => l.quiet && l.draggable)).toBe(true);
    await s.cancelGrid(Number(account().open[0]!.grid));
    expect(account().open).toEqual([]);
  });

  it('a price between the next two events does not start the engine', async () => {
    await short('0.1');
    run.mockClear();
    await s.price(ID, '49900');
    expect(run).not.toHaveBeenCalled();
    await s.price(ID, '44999');
    expect(account().positions).toEqual({});
  });
});

describe('an order that is being written', () => {
  it('shows what take profit and stop loss would bring', () => {
    const lines = draftLines({
      instrument: PERP,
      side: 'sell',
      prices: { price: '50000', tp: '49000', sl: '50500', to: '' },
      qty: 0.5,
      entry: 50_000,
      rungs: [],
      colors,
    });
    expect(lines.map((l) => l.chips.map((c) => c.text).join(' '))).toEqual([
      'Limit',
      'TP +500.00 USDT',
      'SL −250.00 USDT',
    ]);
  });
});
