import { marketName } from './market-names';
import { HYPERLIQUID_XYZ, isPerp, parseSymbolId, symbolParts } from './sources';

/**
 * Logos come with the app (public/logos): nobody else learns what is looked at, and they work offline. Only coins whose
 * logo is certain are here, because different coins share a ticker; everything else shows letters.
 */
const SVG = `
A AAVE ABT ACH ACX ADA AGIX AIOZ AKT ALCX ALEO ALEPH ALGO ALICE APEX APT AR ARB ARDR ARK ARPA ASTR ATA ATLAS ATM
ATOM AUCTION AUDIO AURORA AVA AVAX AVT AXL AXS BAT BCH BEAM BEL BERA BETA BLUR BLZ BNB BNT BNX BOBA BOND BSV BSW BTC
BTCST BTG BTS C98 CAKE CAP CBETH CCD CELO CELR CETUS CFG CFX CGPT CHEEMS CHR CHZ CKB CLV COMBO COMP COS COTI COVAL
COW CPOOL CQT CREAM CRO CRPT CSPR CTC CTK CTSI CTX CTXC CVC CVP CYBER DAI DASH DCR DEGEN DEGO DENT DESO DEXE DEXT DF
DGB DIA DIMO DNT DODO DOT DREP DUSK DYDX DYP EDU EGLD ELF ENJ ENS EOS ERN ETC ETH ETHW EUL EURC EWT FDUSD FET FIDA
FIL FIO FIRO FIS FLM FLOW FLR FLUID FLUX FOGO FOLD FOR FORTH FRAX FRONT FTM FUN FX FXS G GAL GALA GAS GEOD GFT GHST
GLM GLMR GMX GNO GNS GRT GTC GUSD GYEN HARD HBAR HDX HFT HIFI HIVE HNT HONEY HOOK HOPR HOT HYPE ICP ICX ID IDEX ILV
IMX INJ INV IQ IRIS JASMY JST JUNO JUP KAIA KAS KAVA KDA KEEP KEY KLAY KMD KNC KP3R KRL KSM LA LCX LDO LEVER LINA
LINEA LINK LIT LMWR LOKA LOOM LPT LQTY LRC LSK LTC LTO LUNA LUNC MANA MANTA MASK MATH MATIC MAV MBL MBOX MC MDT
MEDIA METIS MFT MIM MINA MIR MKR MLN MNDE MNT MOBILE MON MONA MOVR MPL MPLX MSOL MTL MUSD MUSE MXC NBT NCT NEAR NEO
NEST NEXO NKN NMR NOS NPC NULS OAX OCEAN OGN OM OMI ONE ONG ONT OOKI OP ORBS ORDI ORN OSMO OXT PAXG PEAQ PENDLE PERP
PHA PHB PIVX PIXEL PLU PLUME PNG PNT POL POLS POLY POLYX POND POWR PRIME PRO PROM PRQ PUNDIX PYR PYTH PYUSD QKC QNT
QTUM QUICK RAD RAI RARE RARI RAY RBN RDNT REEF REN REP REQ RGT RIF RLC RLY RNDR ROSE RPL RSC RSR RUNE RVN S SAFE
SAND SAUCE SC SCR SCRT SEI SFI SFP SHDW SHIB SHX SKL SLP SNT SNX SOL SPA SPX SRM SSV STEEM STG STMX STORJ STPT STRAX
STRK STX SUI SUKU SUN SUSHI SWEAT SWELL SWFTC SXP SYLO SYS T TAIKO TAO TBTC TEL TFUEL THE THETA TIA TIME TKO TLM TON
TORN TOSHI TRAC TRB TRIBE TROY TRU TRX TUSD TVK TWT UFT UMA UNFI UNI USDC USDD USDE USDT USTC UTK VARA VELO VET VGX
VIB VIDT VINE VITE VOXEL VTHO WAMPL WAN WAVES WAXP WBETH WBT WBTC WCFG WELL WEMIX WIN WING WLD WNXM WRX XAUT XDC XEC
XEM XLM XMR XNO XPL XRP XSGD XTZ XVG XVS XYO YFI YFII YGG ZEC ZEN ZETA ZIG ZIL ZK ZRC ZRX
`;
/** Drawings that are smaller as a picture. */
const WEBP = `
1INCH ACS ALPACA APE AVL BLAST CC CRV DOGE FARM GODS IOTA JOE LAZIO MDX MEME MOG NEON PEOPLE PEPE POPCAT SAMO SATS
SNEK SPELL TREE WOJAK
`;

const words = (s: string) => s.trim().split(/\s+/);
export const COIN_LOGOS: ReadonlyMap<string, string> = new Map([
  ...words(SVG).map((t) => [t, `${t.toLowerCase()}.svg`] as const),
  ...words(WEBP).map((t) => [t, `${t.toLowerCase()}.webp`] as const),
]);

/** One picture, two flags that overlap, or a number on a colour. */
export type Logo = { files: [string] | [string, string] } | { text: string; color: string };

const pic = (name: string): Logo => ({ files: [`${name}.svg`] });
const MARKETS: Record<string, Logo> = {
  XAU: pic('m-gold'),
  XAG: pic('m-silver'),
  XPT: pic('m-platinum'),
  XPD: pic('m-palladium'),
  COPPER: pic('m-copper'),
  XCU: pic('m-copper'),
  CL: pic('m-usoil'),
  WTIOIL: pic('m-usoil'),
  BZ: pic('m-ukoil'),
  BRENTOIL: pic('m-ukoil'),
  NATGAS: pic('m-natgas'),
  NDX100: { text: '100', color: '#1e6fd9' },
  US100: { text: '100', color: '#1e6fd9' },
  SP500: { text: '500', color: '#c8323c' },
  DIASTOCK: { text: '30', color: '#1b8a5a' },
  IWM: { text: '2000', color: '#7a4fd0' },
};
const FLAGS: Record<string, string> = {
  EUR: 'eu',
  USD: 'us',
  GBP: 'gb',
  JPY: 'jp',
  CAD: 'ca',
  CHF: 'ch',
  AUD: 'au',
  BRL: 'br',
  TRY: 'tr',
  PLN: 'pl',
};
const flag = (c: string) => FLAGS[c] && `flag-${FLAGS[c]}.svg`;

/** Gold that is a coin: it has a name like a stock, and a logo. */
const GOLD_COINS = new Set(['PAXG', 'XAUT']);
/** What Hyperliquid's `xyz` markets are called elsewhere. */
const XYZ: Record<string, string> = {
  GOLD: 'XAU',
  SILVER: 'XAG',
  PLATINUM: 'XPT',
  PALLADIUM: 'XPD',
  XYZ100: 'NDX100',
  EUR: 'EURUSD',
  GBP: 'GBPUSD',
  JPY: 'USDJPY',
};
const SAME: Record<string, string> = { XBT: 'BTC', XDG: 'DOGE' };

/** `1000PEPE` and `SHIB1000` are the coin in packs. */
const coinOf = (base: string) => {
  const b = base.replace(/^(1000000|10000|1000|1M)(?=[A-Z])/, '').replace(/(?<=[A-Z])1000$/, '');
  return SAME[b] ?? b;
};

/**
 * The logo of a market, or null. `title`: what the exchange says it is when it is no coin, null when it says nothing,
 * undefined when nobody asked. `T` is AT&T and a coin, so without an answer a ticker of a stock gets no logo.
 */
export function logoOf(id: string, title?: string | null): Logo | null {
  const { source, symbol } = parseSymbolId(id);
  if (source === 'csv') return null;
  const parts = symbolParts(id);
  const xyz = source === 'hyperliquid' && symbol.toUpperCase().startsWith(HYPERLIQUID_XYZ);
  const ticker = parts.base.toUpperCase();
  const base = (xyz && XYZ[ticker]) || ticker;
  const perp = isPerp(symbol);
  if (perp && MARKETS[base]) return MARKETS[base];
  const pair = /^([A-Z]{3})(USD|JPY)$/.exec(base);
  const [a, b] = perp && pair ? [flag(pair[1]!), flag(pair[2]!)] : [flag(base), flag(parts.quote)];
  if (a) return { files: b ? [a, b] : [a] };
  // `STX` there is Seagate, and none of them is a coin.
  if (xyz) return null;
  const coin = coinOf(base);
  const file = COIN_LOGOS.get(coin);
  if (!file) return null;
  if (GOLD_COINS.has(coin)) return { files: [file] };
  // Bitget puts an `r` before its stock tokens: `RAY` could be one.
  const maybeStock = !!marketName(base) || (source === 'bitget' && !perp && base.startsWith('R'));
  if (title || (title === undefined && maybeStock)) return null;
  return { files: [file] };
}
