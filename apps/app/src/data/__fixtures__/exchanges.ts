/** Response shapes captured from the public APIs (trimmed). Tests never touch the network. */

export const bybitKlines = {
  retCode: 0,
  retMsg: 'OK',
  result: {
    category: 'spot',
    symbol: 'BTCUSDT',
    // newest first, strings
    list: [
      [
        '1796504400000',
        '43229.9',
        '43882.3',
        '43158.8',
        '43782.4',
        '316.057986',
        '13748573.52565252',
      ],
      [
        '1796500800000',
        '43198.1',
        '43573',
        '43074.9',
        '43229.9',
        '499.150596',
        '21611877.43059007',
      ],
    ],
  },
  retExtInfo: {},
  time: 1796506425379,
};

export const bybitError = {
  retCode: 10001,
  retMsg: 'Invalid symbol',
  result: {},
  retExtInfo: {},
  time: 1,
};

export const bybitInstruments = {
  retCode: 0,
  retMsg: 'OK',
  result: {
    category: 'spot',
    list: [
      { symbolId: 9, symbol: 'BTCUSDT', baseCoin: 'BTC', quoteCoin: 'USDT', status: 'Trading' },
      { symbolId: 10, symbol: 'ETHUSDT', baseCoin: 'ETH', quoteCoin: 'USDT', status: 'Trading' },
      { symbolId: 11, symbol: 'OLDUSDT', baseCoin: 'OLD', quoteCoin: 'USDT', status: 'PreLaunch' },
    ],
  },
};

export const bybitKlineMsg = {
  type: 'snapshot',
  topic: 'kline.60.BTCUSDT',
  data: [
    {
      start: 1796504400000,
      end: 1796507999999,
      interval: '60',
      open: '43229.9',
      close: '43848.9',
      high: '43882.3',
      low: '43158.8',
      volume: '318.204064',
      turnover: '13842602.82433202',
      confirm: false,
      timestamp: 1796506442380,
    },
  ],
  ts: 1796506442380,
};

export const bybitTickerMsg = {
  topic: 'tickers.BTCUSDT',
  ts: 1796506442869,
  type: 'snapshot',
  data: {
    symbol: 'BTCUSDT',
    lastPrice: '43849',
    highPrice24h: '48782.3',
    lowPrice24h: '40850',
    prevPrice24h: '48268.9',
    volume24h: '38767.748959',
    turnover24h: '1707642515.23256121',
    price24hPcnt: '-0.0916',
  },
};

export const bybitSubscribeAck = {
  success: true,
  ret_msg: 'subscribe',
  conn_id: 'x',
  op: 'subscribe',
};

/** Coinbase: [time(s), low, high, open, close, volume], newest first. */
export const coinbaseCandles = [
  [1796504400, 43094.01, 43628.97, 43165.47, 43570.42, 684.88986688],
  [1796500800, 43018.85, 43506.17, 43142.42, 43165.47, 1256.49278144],
  [1796497200, 42686.63, 43526.67, 43518.06, 43142.42, 1631.04415267],
];

export const coinbaseProducts = [
  {
    id: 'BTC-USD',
    base_currency: 'BTC',
    quote_currency: 'USD',
    status: 'online',
    trading_disabled: false,
  },
  {
    id: 'ETH-USD',
    base_currency: 'ETH',
    quote_currency: 'USD',
    status: 'online',
    trading_disabled: false,
  },
  {
    id: 'OLD-USD',
    base_currency: 'OLD',
    quote_currency: 'USD',
    status: 'delisted',
    trading_disabled: true,
  },
  {
    id: 'HALT-USD',
    base_currency: 'HALT',
    quote_currency: 'USD',
    status: 'online',
    trading_disabled: true,
  },
];

export const coinbaseTicker = {
  type: 'ticker',
  sequence: 141195200842,
  product_id: 'BTC-USD',
  price: '43796.56',
  open_24h: '47966.71',
  volume_24h: '78369.79567360',
  low_24h: '40787.96',
  high_24h: '48664.1',
  best_bid: '43793.23',
  side: 'buy',
  time: '2026-12-05T21:34:04.708486Z',
  trade_id: 1169714412,
  last_size: '0.01545362',
};

/** Kraken OHLC: oldest first, [time(s), o, h, l, c, vwap, volume, count]. */
export const krakenOhlc = {
  error: [],
  result: {
    XXBTZUSD: [
      [1793912400, '76104.2', '76104.2', '75620.2', '75725.9', '75846.4', '119.15129115', 9379],
      [1793916000, '75725.9', '75996.3', '75440.0', '75600.7', '75676.9', '178.67835377', 6662],
    ],
    last: 1793916000,
  },
};

export const krakenError = { error: ['EQuery:Unknown asset pair'] };

export const krakenPairs = {
  error: [],
  result: {
    XXBTZUSD: {
      altname: 'XBTUSD',
      wsname: 'XBT/USD',
      base: 'XXBT',
      quote: 'ZUSD',
      status: 'online',
    },
    XETHZUSD: {
      altname: 'ETHUSD',
      wsname: 'ETH/USD',
      base: 'XETH',
      quote: 'ZUSD',
      status: 'online',
    },
    XDGUSD: { altname: 'XDGUSD', wsname: 'XDG/USD', base: 'XXDG', quote: 'ZUSD', status: 'online' },
    OLDUSD: {
      altname: 'OLDUSD',
      wsname: 'OLD/USD',
      base: 'OLD',
      quote: 'ZUSD',
      status: 'cancel_only',
    },
  },
};

export const krakenOhlcMsg = {
  channel: 'ohlc',
  type: 'update',
  timestamp: '2026-12-05T21:34:03.895484692Z',
  data: [
    {
      symbol: 'BTC/USD',
      open: 43418.5,
      high: 43427.5,
      low: 41145.1,
      close: 41273.0,
      trades: 24478,
      volume: 1381.18310414,
      vwap: 42174.9,
      interval_begin: '2026-12-05T12:00:00.000000000Z',
      interval: 60,
      timestamp: '2026-12-05T13:00:00.000000Z',
    },
  ],
};

export const krakenTickerMsg = {
  channel: 'ticker',
  type: 'snapshot',
  data: [
    {
      symbol: 'BTC/USD',
      bid: 43789.1,
      ask: 43813.1,
      last: 43789.1,
      volume: 26721.87710127,
      vwap: 44006.7,
      low: 40702.6,
      high: 48699.3,
      change: -4383.4,
      change_pct: -9.1,
      timestamp: '2026-12-05T21:34:04.015106Z',
    },
  ],
};
