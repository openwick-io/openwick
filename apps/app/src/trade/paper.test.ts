import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apply, initSync } from './wasm/openwick_trade.js';
import { normalizeSymbolId } from '../data';
import { decimal, paperInstrument } from './instrument';
import { tradeLines } from './lines';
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

  it('another device runs it: it is shown, but prices and orders change nothing', async () => {
    const a = await open();
    await a.start('USDT');
    await a.place(buy('0.1', { kind: { type: 'limit', price: '49000' } }), '50000');
    let away: string | null = 'pc';
    let waiting = false;
    const changed: boolean[] = [];
    a.link = {
      away: () => away,
      waiting: () => waiting,
      turn: async () => undefined,
      changed: (u) => changed.push(u),
    };
    await a.reload();
    expect(a.get()).toMatchObject({ status: 'ready', away: 'pc' });
    const before = data.get('p');
    await a.price(BTC.id, '48000');
    await expect(a.place(buy('0.1'), '50000')).rejects.toThrow('another device');
    away = null;
    waiting = true;
    await a.price(BTC.id, '48000');
    expect(data.get('p')).toBe(before);
    waiting = false;
    await a.price(BTC.id, '48000');
    expect(a.get().account?.holdings[BTC.id]?.qty).toBe('0.1');
    await a.place(buy('0.1'), '50000');
    expect(changed).toEqual([false, true]);
  });

  it('takes an account from sync only as a whole, and only if nothing changed meanwhile', async () => {
    const a = await open();
    await a.start('USDT');
    await a.place(buy('0.1'), '50000');
    const raw = data.get('p') as string;
    const account = JSON.parse(raw) as Record<string, unknown>;
    expect(await a.check(account)).toBe(true);
    expect(await a.check({ ...account, options: { x: 1 } })).toBe(false); // from a newer app
    expect(await a.check({ cash: 5 })).toBe(false);
    expect(await a.swap('old', '{}')).toBe('changed');
    await a.reset('USDT');
    const now = data.get('p') as string;
    expect(await a.swap(now, raw)).toBe('done');
    expect(a.get().account?.holdings[BTC.id]?.qty).toBe('0.1');
    full = true;
    expect(await a.swap(raw, now)).toBe('full');
    expect(data.get('p')).toBe(raw);
  });

  it('refuses an account from sync that would stop the app', async () => {
    const s = await open();
    await s.start('USDT');
    const good = s.get().account!;
    const order = (extra: object = {}, id = 'binance:BTCUSDT') => ({
      ...{ id: 1, instrument: { ...BTC, id }, side: 'buy', kind: { type: 'limit', price: '100' } },
      ...{ qty: '1', role: 'entry', state: 'open', created_ms: 1, updated_ms: 1, pnl: null },
      ...extra,
    });
    expect(await s.check({ ...good, next_id: 9, open: [order()] })).toBe(true);
    for (const id of ['constructor', '__proto__', 'toString', 'nonsense', 'csv:'])
      expect(await s.check({ ...good, next_id: 9, open: [order({}, id)] })).toBe(false);
    for (const updated_ms of [9e15, -1, 'x'])
      expect(await s.check({ ...good, next_id: 9, open: [order({ updated_ms })] })).toBe(false);
    const many = Array.from({ length: 501 }, (_, i) => order({ id: i }));
    expect(await s.check({ ...good, next_id: 999, open: many })).toBe(false);
    expect(await s.check({ ...good, margins: { constructor: { leverage: '5' } } })).toBe(false);
    // And if one got in anyway, the chart lines do not fail.
    const lines = tradeLines(
      { ...good, open: [order({}, 'constructor') as Order] },
      {},
      { up: '', down: '' },
    );
    expect(Object.keys(lines)).toEqual(['constructor']);
  });

  it.each([
    ['binance:BTCUSDT', 'binance:BTCUSDT.P'],
    ['bybit:BTCUSDT', 'bybit:BTCUSDT.P'],
    ['bitget:BTCUSDT', 'bitget:BTCUSDT.P'],
    ['kraken:BTCUSD'],
    ['coinbase:BTC-USD'],
    ['bitunix:BTCUSDT.P'],
  ])('accepts what the app itself writes: spot, futures and a grid (%s)', async (...markets) => {
    const s = await open();
    await s.start('USDT');
    await s.start('USD');
    for (const market of markets) {
      expect(normalizeSymbolId(market)).toBe(market);
      const ins = paperInstrument(market, 50_000, null) as Instrument;
      if (ins.perp) await s.setMargin(market, { leverage: '5', cross: true });
      await s.place(
        { ...buy('0.01'), instrument: ins, ...(ins.perp ? { take_profit: '60000' } : {}) },
        '50000',
      );
      await s.placeGrid(
        {
          instrument: ins,
          side: 'buy',
          from: '40000',
          to: '45000',
          count: 5,
          total: { unit: 'quote', value: '500' },
          skew: '1',
        },
        '50000',
      );
    }
    await s.cancelAll();
    const { account } = s.get();
    expect(account!.history.length).toBeGreaterThan(0);
    expect(await s.check(JSON.parse(JSON.stringify(account)) as object)).toBe(true);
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
