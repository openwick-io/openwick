export interface SymbolInfo {
  symbol: string;
  base: string;
  quote: 'USDT';
  name: string;
}

const PAIRS: [string, string][] = [
  ['BTC', 'Bitcoin'],
  ['ETH', 'Ethereum'],
  ['SOL', 'Solana'],
  ['BNB', 'BNB'],
  ['XRP', 'XRP'],
  ['DOGE', 'Dogecoin'],
  ['ADA', 'Cardano'],
  ['AVAX', 'Avalanche'],
  ['LINK', 'Chainlink'],
  ['DOT', 'Polkadot'],
  ['TRX', 'TRON'],
  ['TON', 'Toncoin'],
  ['POL', 'Polygon'],
  ['LTC', 'Litecoin'],
  ['BCH', 'Bitcoin Cash'],
  ['NEAR', 'NEAR Protocol'],
  ['APT', 'Aptos'],
  ['ARB', 'Arbitrum'],
  ['OP', 'Optimism'],
  ['SUI', 'Sui'],
  ['ATOM', 'Cosmos'],
  ['FIL', 'Filecoin'],
  ['INJ', 'Injective'],
  ['PEPE', 'Pepe'],
];

/** Curated popular Binance spot USDT pairs for the symbol search and watchlist. */
export const CURATED_SYMBOLS: SymbolInfo[] = PAIRS.map(([base, name]) => ({
  symbol: `${base}USDT`,
  base,
  quote: 'USDT',
  name,
}));

export const DEFAULT_WATCHLIST: string[] = CURATED_SYMBOLS.slice(0, 10).map((s) => s.symbol);
