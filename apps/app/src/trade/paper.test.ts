import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apply, initSync } from './wasm/openwick_trade.js';
import { decimal, paperInstrument } from './instrument';
import { PaperStore, type Engine } from './paper';
import type { Instrument, Intent, Order } from './types';

initSync({ module: readFileSync(new URL('./wasm/openwick_trade_bg.wasm', import.meta.url)) });
const engine: Engine = { apply };
const BTC = paperInstrument('binance:BTCUSDT', 50_000, null) as Instrument;

let full = false;
let data: Map<string, string>;
beforeEach(() => {
  data = new Map();
  full = false;
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (full) throw new Error('quota');
        data.set(k, v);
      },
    },
  });
});

const open = async () => {
  const s = new PaperStore(
    'p',
    async () => engine,
    () => 1,
  );
  await s.init();
  return s;
};
const buy = (value: string, extra: Partial<Intent> = {}): Intent => ({
  instrument: BTC,
  side: 'buy',
  size: { unit: 'base', value },
  kind: { type: 'market' },
  ...extra,
});

describe('paper account', () => {
  it('starts, trades and is there again after a restart', async () => {
    const a = await open();
    expect(a.get().status).toBe('off');
    await expect(a.place(buy('0.1'), '50000')).rejects.toThrow('Start paper trading first');
    await a.start('USDT');
    expect(a.get().account?.cash).toEqual({ USDT: '10000' });
    await a.place(buy('0.1'), '50000');
    const b = await open();
    expect(b.get()).toEqual(a.get());
    expect(b.get().account?.holdings['binance:BTCUSDT']?.qty).toBe('0.1');
  });

  it('two tabs fill an order once', async () => {
    const [a, b] = [await open(), await open()];
    await a.start('USDT');
    b.onStorage('p');
    await a.place(buy('0.1', { kind: { type: 'limit', price: '49000' } }), '50000');
    b.onStorage('p');
    const filled: Order[] = [];
    a.onChanged = b.onChanged = (o) => filled.push(...o);
    await Promise.all([a.price(BTC.id, '48000'), b.price(BTC.id, '48000')]);
    expect(filled).toHaveLength(1);
    a.onStorage('p');
    expect(a.get().account?.holdings[BTC.id]?.qty).toBe('0.1');
  });

  it('an order that cannot be saved did not happen', async () => {
    const a = await open();
    await a.start('USDT');
    const before = a.get();
    full = true;
    await expect(a.place(buy('0.1'), '50000')).rejects.toThrow('could not be saved');
    expect(a.get()).toBe(before);
  });

  it('says why an order is not possible, and shows what it costs', async () => {
    const a = await open();
    await a.start('USDT');
    expect(a.preview(buy('5'), '50000').error).toBe('Not enough USDT. Free: 10000');
    expect(a.preview(buy('0.1'), '50000').quote).toMatchObject({ qty: '0.1', value: '5001' });
  });

  it('a damaged account is reported and can be started again', async () => {
    data.set('p', '{"cash":');
    const a = await open();
    expect(a.get().status).toBe('broken');
    await a.start('EUR');
    expect(a.get()).toMatchObject({ status: 'ready', account: { cash: { EUR: '10000' } } });
  });
});

describe('paper markets', () => {
  it('have steps that fit the price', () => {
    expect(BTC).toMatchObject({ base: 'BTC', quote: 'USDT', step: '0.000001' });
    expect(paperInstrument('binance:DOGEUSDT', 0.31, null)?.step).toBe('0.1');
    expect(paperInstrument('binance:PEPEUSDT', 0.000012, null)?.step).toBe('1');
    expect(paperInstrument('csv:mine', 100, null)).toBeNull();
    expect(paperInstrument('binance:BTCUSDT', 0, null)).toBeNull();
  });
  it('writes prices without an exponent', () => {
    expect(decimal(1.2e-7)).toBe('0.00000012');
    expect(decimal(50_000.5)).toBe('50000.5');
  });
});
