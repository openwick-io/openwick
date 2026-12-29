import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  calculate,
  gridCommand,
  guardOf,
  placeCommand,
  toInstrument,
  toMarket,
  toState,
  toSymbol,
  type BrokerView,
} from './broker';
import type { BrokerInfo, BrokerMarket, BrokerOrder, Snapshot } from './broker-types';
import type { Quote } from './types';
import { apply, initSync } from './wasm/openwick_trade.js';

initSync({ module: readFileSync(new URL('./wasm/openwick_trade_bg.wasm', import.meta.url)) });

const info = (id: string, x: Partial<BrokerInfo> = {}): BrokerInfo => ({
  id,
  name: id,
  passphrase: false,
  demo: true,
  spot: true,
  futures: true,
  protect: true,
  guard: 'set',
  replace: false,
  leverage: true,
  margin_mode: true,
  tested: 'docs',
  ...x,
});
const btc: BrokerMarket = {
  symbol: 'BTCUSDT',
  product: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tick: '0.1',
  contract: '0.001',
  step: '1',
  min_qty: '1',
  min_value: '5',
  max_leverage: '125',
  open: true,
};
const ins = toInstrument('bitget', btc);
const order = (x: Partial<BrokerOrder>): BrokerOrder => ({
  venue_id: '9',
  client_id: null,
  market: { symbol: 'BTCUSDT', product: 'linear' },
  side: 'sell',
  qty: '0.5',
  filled: '0',
  price: '60000',
  take_profit: null,
  stop_loss: null,
  reduce: false,
  trigger: false,
  plain: true,
  post: false,
  whole: false,
  grid: null,
  ...x,
});
const position = {
  venue_id: null,
  symbol: 'BTCUSDT',
  dir: 'long' as const,
  qty: '0.5',
  entry: '50000',
  mark: null,
  pnl: null,
  leverage: '10',
  margin: 'cross' as const,
  liquidation: '41000',
  take_profit: '60000',
  stop_loss: '45000',
};
const snap = (x: Partial<Snapshot>): Snapshot => ({
  balances: [{ asset: 'USDT', total: '1000', free: '600' }],
  positions: [],
  orders: [],
  hedge: false,
  settings: [],
  partial: false,
  ...x,
});
const state = (x: Partial<Snapshot>, moving: { id: string; price: string } | null = null) =>
  toState(info('bitget'), snap(x), (m) => (m.symbol === 'BTCUSDT' ? ins : null), moving);

describe('broker markets and charts', () => {
  it.each([
    ['bitget', 'bitget:BTCUSDT.P', 'BTCUSDT', 'linear'],
    ['binance', 'binance:BTCUSDT', 'BTCUSDT', 'spot'],
    ['binance-futures', 'binance:BTCUSDT.P', 'BTCUSDT', 'linear'],
    ['bybit', 'bybit:BTCPERP.P', 'BTCPERP', 'linear'],
    ['kraken-futures', 'kraken:XBTUSD.P', 'PF_XBTUSD', 'linear'],
  ])('%s: %s and back', (id, chart, symbol, product) => {
    const m = toMarket(info(id), chart);
    expect(m).toEqual({ symbol, product });
    expect(toSymbol(id, m!)).toBe(chart);
  });

  it('never takes the chart of another exchange, or a product the broker lacks', () => {
    expect(toMarket(info('bitget'), 'binance:BTCUSDT.P')).toBeNull();
    expect(toMarket(info('binance', { futures: false }), 'binance:BTCUSDT.P')).toBeNull();
    expect(toMarket(info('binance-futures', { spot: false }), 'binance:BTCUSDT')).toBeNull();
  });

  it('counts sizes in the base currency, whatever a contract is', () => {
    expect(ins.step).toBe('0.001');
    expect(ins.id).toBe('bitget:BTCUSDT.P');
  });
});

describe('a broker account on the screen', () => {
  it('shows balances, position, margin mode and liquidation', () => {
    const s = state({ positions: [position] });
    expect(s.free.USDT).toBe('600');
    expect(s.reserved.USDT).toBe('400');
    expect(s.account!.positions['bitget:BTCUSDT.P']).toMatchObject({
      side: 'buy',
      cost: '25000',
      margin: '2500',
    });
    expect(s.account!.margins['bitget:BTCUSDT.P']).toEqual({ leverage: '10', cross: true });
    expect(s.liquidation['bitget:BTCUSDT.P']).toBe('41000');
  });

  it('keeps long and short apart in hedge mode', () => {
    const s = state({ hedge: true, positions: [position, { ...position, dir: 'short' }] });
    expect(Object.keys(s.account!.positions)).toEqual([
      'bitget:BTCUSDT.P',
      'bitget:BTCUSDT.P#short',
    ]);
  });

  it('splits one entry with take profit and stop loss into two lines', () => {
    const s = state({
      positions: [position],
      orders: [
        order({
          qty: '0',
          price: null,
          trigger: true,
          whole: true,
          plain: false,
          take_profit: '60000',
          stop_loss: '45000',
        }),
      ],
    });
    expect(s.account!.open.map((o) => [o.id, o.role, o.qty, o.fixed])).toEqual([
      ['9:tp', 'takeprofit', '0.5', false],
      ['9:sl', 'stoploss', '0.5', false],
    ]);
    expect(guardOf('9:sl')).toEqual({ venue: '9', role: 'sl' });
    expect(guardOf('9')).toBeNull();
  });

  it('an order that cannot be changed is fixed, and a moved line waits where it was put', () => {
    const s = state(
      { orders: [order({}), order({ venue_id: '10', plain: false })] },
      {
        id: '9',
        price: '61000',
      },
    );
    expect(s.account!.open[0]).toMatchObject({ kind: { price: '61000' }, fixed: false });
    expect(s.account!.open[1]).toMatchObject({ kind: { price: '60000' }, fixed: true });
  });

  it('says so when something is in a market it does not know', () => {
    const s = state({ orders: [order({ market: { symbol: 'ODD', product: 'linear' } })] });
    expect(s.partial).toBe(true);
    expect(s.account!.open).toEqual([]);
  });

  const quote = (v: BrokerView, value: string, side: 'buy' | 'sell' = 'buy', unit = 'quote') =>
    calculate(
      { apply },
      v,
      {
        do: 'preview',
        price: '50000',
        intent: { instrument: ins, side, size: { unit, value }, kind: { type: 'market' } },
      },
      ins,
    ) as { ok?: { quote: Quote }; error?: string };

  it('the calculator knows the free money and the leverage of the broker', () => {
    const v = state({ positions: [position] });
    const q = quote(v, '5000');
    expect(q.error).toBeUndefined();
    expect(Number(q.ok!.quote.free)).toBe(600);
    expect(Number(q.ok!.quote.margin)).toBeCloseTo(500, -1);
    expect(quote(v, '7000').error).toBeTruthy();
  });

  it('it also works for an empty account and for spot', () => {
    expect(quote(state({ balances: [] }), '100').error).toBeTruthy();
    const spot = toInstrument('bitget', { ...btc, product: 'spot', contract: '1', step: '0.0001' });
    const v = state({
      balances: [
        { asset: 'USDT', total: '100', free: '100' },
        { asset: 'BTC', total: '0.5', free: '0.4' },
      ],
    });
    const sell = calculate(
      { apply },
      v,
      {
        do: 'preview',
        price: '50000',
        intent: {
          instrument: spot,
          side: 'sell',
          size: { unit: 'percent', value: '100' },
          kind: { type: 'market' },
        },
      },
      spot,
    ) as { ok?: { quote: Quote }; error?: string };
    expect(sell.error).toBeUndefined();
    expect(Number(sell.ok!.quote.qty)).toBe(0.4);
  });
});

describe('commands', () => {
  const market = { symbol: 'BTCUSDT', product: 'linear' as const };
  const base = {
    instrument: ins,
    size: { unit: 'base' as const, value: '1' },
    kind: { type: 'market' as const },
  };
  it.each([
    ['buy', false, 'long', 'open'],
    ['sell', false, 'short', 'open'],
    ['buy', true, 'short', 'reduce'],
    ['sell', true, 'long', 'reduce'],
  ] as const)('futures: %s, reduce only %s', (side, reduce_only, dir, action) => {
    expect(placeCommand(market, { ...base, side, reduce_only })).toMatchObject({
      ask: { dir, action },
    });
  });
  it('spot: a sell is never a short', () => {
    expect(
      placeCommand({ symbol: 'BTCUSDT', product: 'spot' }, { ...base, side: 'sell' }),
    ).toMatchObject({ ask: { dir: 'long', action: 'reduce' } });
  });
  it('a short grid', () => {
    expect(
      gridCommand(market, {
        instrument: ins,
        side: 'sell',
        from: '50000',
        to: '60000',
        count: 10,
        total: { unit: 'quote', value: '1000' },
        skew: '1',
      }),
    ).toMatchObject({ do: 'grid', grid: { dir: 'short', action: 'open', count: 10 } });
  });
});
