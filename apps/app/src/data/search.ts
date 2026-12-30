import type { SourceSymbol } from './exchange-common';

const QUOTES = ['USDT', 'USD', 'USDC', 'EUR'];
/** What most people mean by `nasdaq`, `s&p 500` or `gold`: before the many funds with the word in their name. */
const MAIN = new Set(['NDX100', 'US100', 'QQQ', 'SP500', 'SPY', 'XAU', 'XAG', 'CL', 'BZ']);

/** `S&P 500`, `s&p500` and `SP500` are the same. */
const bare = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Lower is better, null is no match. `BTC` lists every BTC/USDT before BTCDOM, whatever the exchange. */
function rank(it: SourceSymbol, query: string, short: string): number | null {
  const symbol = it.symbol.toUpperCase();
  const base = it.base.toUpperCase();
  const quote = QUOTES.indexOf(it.quote);
  const by = (n: number) => n + (quote < 0 ? QUOTES.length : quote);
  if (base === query || symbol === query) return by(0);
  if (symbol.startsWith(query)) return by(100);
  const title = (it.title ?? '').toUpperCase();
  // Without signs `s&p` would be `SP`, which is in many names.
  const [name, q] = short.length > 3 ? [bare(title), short] : [title, query];
  const inTitle = name.includes(q);
  if (inTitle)
    return by(
      (name.startsWith(q) ? 110 : 130) -
        (MAIN.has(base) ? 50 : 0) +
        // Futures are the real thing, spot has tokens of it.
        (symbol.endsWith('.P') ? 0 : 10),
    );
  if (symbol.includes(query) || it.name.toUpperCase().includes(query)) return by(200);
  return null;
}

/** The markets that fit, best first; of the same rank in the order given. */
export function searchMarkets(list: SourceSymbol[], text: string): SourceSymbol[] {
  const query = text.trim().toUpperCase();
  if (!query) return list;
  const short = bare(query);
  return list
    .flatMap((it) => {
      const r = rank(it, query, short);
      return r === null ? [] : [{ it, r }];
    })
    .sort((a, b) => a.r - b.r)
    .map((x) => x.it);
}
