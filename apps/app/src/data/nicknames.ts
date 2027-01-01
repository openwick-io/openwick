import type { SourceSymbol } from './exchange-common';
import { plain } from './market-names';
import { CURATED_SYMBOLS } from './symbols';

/**
 * Short names for what people look for (`gold`, `nas100`), whatever the exchanges call it. A nickname is never a market
 * of its own: it opens the first of its markets that is there, and that id is what charts, alerts and orders use.
 */
export interface Nickname {
  ticker: string;
  name: string;
  /** Other ways to write it. */
  words: string[];
  /** The same thing on different exchanges, best first: by trading volume and history, looked up 2027-01-02. */
  ids: string[];
  /** Close, but with another price (a fund, a token): listed below and never opened instead. */
  related: string[];
  coin?: boolean;
}

// ticker | name | words | markets | related
const TABLE = `
GOLD|Gold|XAU XAUUSD GOLDUSD|binance:XAUUSDT.P bybit:XAUUSDT.P bitget:XAUUSDT.P bitunix:XAUUSDT.P kraken:XAUUSD.P|XAU PAXG XAUT
SILVER|Silver|XAG XAGUSD|binance:XAGUSDT.P bitget:XAGUSDT.P bybit:XAGUSDT.P bitunix:XAGUSDT.P kraken:XAGUSD.P|XAG
PLATINUM|Platinum|XPT XPTUSD|binance:XPTUSDT.P bitget:XPTUSDT.P bitunix:XPTUSDT.P bybit:XPTUSDT.P|
PALLADIUM|Palladium|XPD XPDUSD|binance:XPDUSDT.P bitunix:XPDUSDT.P bitget:XPDUSDT.P bybit:XPDUSDT.P|
COPPER|Copper|XCU XCUUSD|binance:COPPERUSDT.P bitget:COPPERUSDT.P bitunix:COPPERUSDT.P bybit:XCUUSDT.P|
USOIL|Crude oil (WTI)|OIL WTI CRUDE WTIOIL CRUDEOIL|binance:CLUSDT.P bitget:CLUSDT.P bybit:CLUSDT.P bitunix:CLUSDT.P kraken:WTIOILUSD.P|BZ
UKOIL|Crude oil (Brent)|OIL BRENT BRENTOIL|binance:BZUSDT.P bybit:BZUSDT.P bitget:BZUSDT.P bitunix:BZUSDT.P kraken:BRENTOILUSD.P|
NATGAS|Natural gas|NATURALGAS|binance:NATGASUSDT.P bitget:NATGASUSDT.P bitunix:NATGASUSDT.P bybit:NATGASUSDT.P kraken:NATGASUSD.P|
NAS100|Nasdaq-100|NASDAQ NASDAQ100 US100 NDX NDX100 NDQ USTEC|bitget:NDX100USDT.P kraken:US100USD.P|QQQ
SPX500|S&P 500|SPX SP500 US500 S&P S&P500|bitget:SP500USDT.P|SPY
US30|Dow Jones (DIA fund)|DOW DJI DJIA DOWJONES|bitget:DIASTOCKUSDT.P|
US2000|Russell 2000 (IWM fund)|RUSSELL RUSSELL2000 RUT|binance:IWMUSDT.P bitunix:IWMUSDT.P bitget:IWMUSDT.P bybit:IWMUSDT.P|
EURUSD|Euro / US dollar|EURO EUR|kraken:EURUSD bitget:EURUSDUSDT.P bybit:EURUSDUSDT.P binance:EURUSDUSDC.P|
GBPUSD|British pound / US dollar|POUND GBP|kraken:GBPUSD bitget:GBPUSDUSDT.P bybit:GBPUSDUSDT.P binance:GBPUSDUSDC.P|
USDJPY|US dollar / Japanese yen|YEN JPY|binance:USDJPYUSDC.P bybit:USDJPYUSDT.P bitget:USDJPYUSDT.P kraken:USDJPY|
AUDUSD|Australian dollar / US dollar|AUD|kraken:AUDUSD|
USDCAD|US dollar / Canadian dollar|CAD|kraken:USDCAD|
USDCHF|US dollar / Swiss franc|CHF|kraken:USDCHF|
`;

/** `S&P 500`, `s&p500` and `SP500` are the same. */
export const bare = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

const list = (s = '') => s.split(' ').filter(Boolean);
const REAL: Nickname[] = TABLE.trim()
  .split('\n')
  .map((l) => {
    const [ticker = '', name = '', words, ids, related] = l.split('|');
    return { ticker, name, words: list(words), ids: list(ids), related: list(related) };
  });
const COINS: Nickname[] = CURATED_SYMBOLS.map(({ base, name }) => ({
  ticker: base,
  name,
  words: [`${base}USD`],
  ids: [
    ...['binance', 'bybit', 'bitget'].map((s) => `${s}:${base}USDT`),
    `coinbase:${base}-USD`,
    `kraken:${base === 'BTC' ? 'XBT' : base === 'DOGE' ? 'XDG' : base}USD`,
    `bitunix:${base}USDT.P`,
  ],
  related: [],
  coin: true,
}));
export const NICKNAMES: readonly Nickname[] = [...REAL, ...COINS];

const byId = new Map(REAL.flatMap((n) => n.ids.map((id) => [id, n] as const)));
/** The nickname of a market that is no coin: nobody reads gold in `XAUUSDT.P`. Coins are known by their own name. */
export const nicknameOf = (id: string): Nickname | undefined => byId.get(id);

/** Stocks and funds need no table: the exchanges say which they are, and their ticker is the nickname. */
export function stockNicknames(markets: SourceSymbol[]): Nickname[] {
  const out = new Map<string, Nickname>();
  for (const m of markets) {
    if (!m.title || m.quote !== 'USDT' || !m.symbol.endsWith('.P') || byId.has(m.id)) continue;
    const ticker = plain(m.base);
    const n = out.get(ticker);
    if (n) n.ids.push(m.id);
    else out.set(ticker, { ticker, name: m.title, words: [], ids: [m.id], related: [] });
  }
  return [...out.values()];
}

/** 2: exactly this one, 1: the start of it, 0: no. */
export function fits(n: Nickname, query: string): 0 | 1 | 2 {
  const q = query.trim().toUpperCase();
  const short = bare(q);
  if (!short) return 0;
  const all = [n.ticker, n.name, ...n.words].map((w) => w.toUpperCase());
  // `s&p` without its sign would be `SP`, the start of a lot.
  if (all.some((w) => w === q || (short.length > 3 && bare(w) === short))) return 2;
  if (short.length < 3) return 0;
  return all.some((w) => w.startsWith(q) || (short.length > 3 && bare(w).startsWith(short)))
    ? 1
    : 0;
}
