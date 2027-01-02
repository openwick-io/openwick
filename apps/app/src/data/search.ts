import type { SourceSymbol } from './exchange-common';
import { NICKNAMES, bare, fits, stockNicknames, type Nickname } from './nicknames';
import { plain } from './market-names';
import { SOURCE_IDS, isPerp, parseSymbolId, type SourceId } from './sources';

const QUOTES = ['USDT', 'USD', 'USDC', 'EUR'];
/** What most people mean by `nasdaq`, `s&p 500` or `gold`: before the many funds with the word in their name. */
const MAIN = new Set(['NDX100', 'US100', 'QQQ', 'SP500', 'SPY', 'XAU', 'XAG', 'CL', 'BZ']);

const isTicker = (it: SourceSymbol, query: string) =>
  it.base.toUpperCase() === query || it.symbol.toUpperCase() === query;

/** Lower is better, null is no match. `BTC` lists every BTC/USDT before BTCDOM, whatever the exchange. */
function rank(it: SourceSymbol, query: string, short: string): number | null {
  const symbol = it.symbol.toUpperCase();
  const base = it.base.toUpperCase();
  const quote = QUOTES.indexOf(it.quote);
  const by = (n: number) => n + (quote < 0 ? QUOTES.length : quote);
  if (isTicker(it, query)) return by(0);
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

/** A market in the results. `nick` on the one that a nickname opens. */
export type Found = SourceSymbol & { nick?: { ticker: string; name: string } };

/** The market a nickname opens. None while a better exchange has not answered: it would change under the finger. */
function target(
  n: Nickname,
  byId: Map<string, SourceSymbol>,
  waiting: (s: SourceId) => boolean,
  prefer: SourceId | null,
): SourceSymbol | undefined {
  const liked = (id: string) => parseSymbolId(id).source === prefer;
  for (const id of [...n.ids.filter(liked), ...n.ids.filter((x) => !liked(x))]) {
    const m = byId.get(id);
    if (m) return m;
    if (waiting(parseSymbolId(id).source)) return undefined;
  }
  return undefined;
}

export interface SearchOptions {
  nicknames: readonly Nickname[];
  /** Tickers of stocks and funds as nicknames. */
  stocks: boolean;
  /** The exchange a nickname opens when it has the market. */
  prefer: SourceId | null;
}
const USUAL: SearchOptions = { nicknames: NICKNAMES, stocks: true, prefer: null };

/**
 * The markets that fit, best first; of the same rank in the order given. What a nickname stands for comes first, then
 * the same on other exchanges. `waiting`: exchanges whose list is still on its way.
 */
export function searchMarkets(
  list: SourceSymbol[],
  text: string,
  waiting: (s: SourceId) => boolean = () => false,
  { nicknames, stocks, prefer }: SearchOptions = USUAL,
): Found[] {
  const query = text.trim().toUpperCase();
  if (!query) return list;
  const short = bare(query);
  const ranked = list
    .flatMap((it) => {
      const r = rank(it, query, short);
      return r === null ? [] : [{ it, r }];
    })
    .sort((a, b) => a.r - b.r);

  const byId = new Map(list.map((m) => [m.id, m]));
  const direct = ranked.filter((x) => x.r < 100 && isTicker(x.it, query)).map((x) => x.it);
  const nicks = new Map<string, Found['nick']>();
  const exact: SourceSymbol[] = [];
  const same: SourceSymbol[] = [];
  const coins: SourceSymbol[] = [];
  const begun: SourceSymbol[] = [];
  const add = (n: Nickname, how: 1 | 2, stock: boolean) => {
    // The markets of a stock are only known from the lists, so every exchange before its first one has to be there.
    const first = SOURCE_IDS.indexOf(parseSymbolId(n.ids[0] as string).source);
    const before = prefer ? [prefer, ...SOURCE_IDS.slice(0, first)] : SOURCE_IDS.slice(0, first);
    const early = stock && before.some(waiting);
    const m = early ? undefined : target(n, byId, waiting, prefer);
    // Two names for one market: the first is the one of the user.
    if (m && !nicks.has(m.id)) {
      nicks.set(m.id, { ticker: n.ticker, name: n.name || (m.title ?? m.name) });
      // `T` is AT&T and a coin: a stock does not go before the coin.
      const coinFirst = stock && n.ticker === query && direct.length > 0;
      (how === 2 && !coinFirst ? exact : begun).push(m);
    }
    if (how === 1 || stock) return;
    (n.coin ? coins : same).push(
      ...[...n.ids, ...(n.others ?? [])].flatMap((id) => byId.get(id) ?? []),
      ...n.related.flatMap((b) =>
        list.filter((x) => isPerp(x.symbol) && plain(x.base.toUpperCase()) === b),
      ),
    );
  };
  for (const n of nicknames) {
    const how = fits(n, query);
    if (how) add(n, how, false);
  }
  for (const n of stocks ? stockNicknames(list) : []) {
    const how = fits(n, query);
    if (how) add(n, how, true);
  }
  const all = [...exact, ...same, ...direct, ...coins, ...begun, ...ranked.map((x) => x.it)];
  return [...new Set(all)].map((m) => {
    const nick = nicks.get(m.id);
    return nick ? { ...m, nick } : m;
  });
}
