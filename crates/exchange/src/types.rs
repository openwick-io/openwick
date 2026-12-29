use openwick_trade::{Kind, Side, Size, Tif, Total};
use rust_decimal::{Decimal, RoundingStrategy};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Env {
    Demo,
    Live,
}

/// Inverse (coin-margined) contracts are left out on purpose: their size is in dollars.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Product {
    Spot,
    Linear,
}

/// A market with the rules the exchange itself reports. Never filled in by the user interface.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Market {
    /// The exchange's own name, unique together with `product`.
    pub symbol: String,
    pub product: Product,
    pub base: String,
    pub quote: String,
    pub tick: Decimal,
    /// How much of the base currency one unit of the exchange's size is. 1 when it counts in the base currency.
    pub contract: Decimal,
    /// In the exchange's unit, like the three below.
    pub step: Decimal,
    pub min_qty: Decimal,
    pub max_qty: Option<Decimal>,
    pub max_market_qty: Option<Decimal>,
    /// In the quote currency.
    pub min_value: Decimal,
    /// `None`: the exchange says so only in another place.
    pub max_leverage: Option<Decimal>,
    pub open: bool,
}

impl Market {
    /// The only place where a size changes its unit. Rounds down, so never more than asked for.
    pub fn to_units(&self, base: Decimal) -> Decimal {
        if self.contract <= Decimal::ZERO || self.step <= Decimal::ZERO {
            return Decimal::ZERO;
        }
        let units = base / self.contract;
        ((units / self.step).round_dp_with_strategy(0, RoundingStrategy::ToZero) * self.step)
            .normalize()
    }
    pub fn to_base(&self, units: Decimal) -> Decimal {
        (units * self.contract).normalize()
    }
    pub fn key(&self) -> MarketKey {
        MarketKey {
            symbol: self.symbol.clone(),
            product: self.product,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MarketKey {
    pub symbol: String,
    pub product: Product,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Dir {
    Long,
    Short,
}

/// Said explicitly, because exchanges disagree on what "buy" means when a position is closed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    /// New position or more of it. Spot: buy.
    Open,
    /// Less of a position, never past zero. Spot: sell.
    Reduce,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Margin {
    Cross,
    Isolated,
}

/// What the user asks for. No prices or rules of the market: those come from the exchange.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)] // "post only" may not get lost on the way
pub struct Ask {
    pub market: MarketKey,
    pub dir: Dir,
    pub action: Action,
    pub size: Size,
    pub kind: Kind,
    #[serde(default)]
    pub tif: Tif,
    #[serde(default)]
    pub take_profit: Option<Decimal>,
    #[serde(default)]
    pub stop_loss: Option<Decimal>,
}

fn one() -> Decimal {
    Decimal::ONE
}

/// One amount spread over many limit orders in a price range.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GridAsk {
    pub market: MarketKey,
    pub dir: Dir,
    pub action: Action,
    pub from: Decimal,
    pub to: Decimal,
    pub count: u32,
    pub total: Total,
    #[serde(default = "one")]
    pub skew: Decimal,
    #[serde(default)]
    pub tif: Tif,
    #[serde(default)]
    pub take_profit: Option<Decimal>,
    #[serde(default)]
    pub stop_loss: Option<Decimal>,
}

/// Everything that can be done with an account.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum Command {
    Place {
        ask: Ask,
    },
    Grid {
        grid: GridAsk,
    },
    /// Of a waiting limit order. `qty` is the whole size, in the base currency.
    Amend {
        id: String,
        price: Option<Decimal>,
        qty: Option<Decimal>,
    },
    /// Take profit and stop loss of a whole position. `None` removes one.
    Protect {
        symbol: String,
        dir: Dir,
        take_profit: Option<Decimal>,
        stop_loss: Option<Decimal>,
    },
    Leverage {
        symbol: String,
        leverage: Decimal,
        margin: Margin,
    },
    /// From long to short or back, same size.
    Reverse {
        symbol: String,
        dir: Dir,
    },
    Cancel {
        id: String,
    },
    CancelGrid {
        grid: String,
    },
    /// Not the take profits and stop losses.
    CancelAll,
}

/// A checked order, ready for an adapter.
#[derive(Clone, Debug, PartialEq)]
pub struct Order {
    /// Our id, written to the journal before the order is sent. 32 hex digits.
    pub id: String,
    pub dir: Dir,
    pub action: Action,
    /// In the base currency.
    pub qty: Decimal,
    /// In the exchange's unit.
    pub units: Decimal,
    pub kind: Kind,
    pub tif: Tif,
    pub take_profit: Option<Decimal>,
    pub stop_loss: Option<Decimal>,
    /// The exchange's last price.
    pub last: Decimal,
    pub hedge: bool,
    pub margin: Option<Margin>,
    /// The exchange's number of the position this order belongs to.
    pub position: Option<String>,
}

impl Order {
    /// What is done in the order book.
    pub fn side(&self) -> Side {
        match (self.dir, self.action) {
            (Dir::Long, Action::Open) | (Dir::Short, Action::Reduce) => Side::Buy,
            (Dir::Long, Action::Reduce) | (Dir::Short, Action::Open) => Side::Sell,
        }
    }
}

/// What became of a request to place an order.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "result", rename_all = "lowercase")]
pub enum Submit {
    Accepted {
        venue_id: String,
    },
    /// The exchange said no, in a way its documentation defines as final.
    Rejected {
        reason: String,
    },
    /// Nobody can say. Must be looked up, never sent again.
    Unknown {
        note: String,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Found {
    pub venue_id: String,
    /// It is over and nothing of it was filled: rejected or cancelled by the exchange.
    pub dead: bool,
}

impl Found {
    /// `status` is compared with the words for an order that ended. Only with a filled size of exactly zero it is dead:
    /// some exchanges also say "rejected" after a part was filled.
    pub fn new(venue_id: String, status: &str, ends: &[&str], filled: Option<Decimal>) -> Self {
        Self {
            venue_id,
            dead: ends.contains(&status) && filled == Some(Decimal::ZERO),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Balance {
    pub asset: String,
    pub total: Decimal,
    pub free: Decimal,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Position {
    /// Needed by some exchanges to close it.
    pub venue_id: Option<String>,
    pub symbol: String,
    pub dir: Dir,
    /// In the base currency, always positive.
    pub qty: Decimal,
    pub entry: Decimal,
    pub mark: Option<Decimal>,
    pub pnl: Option<Decimal>,
    pub leverage: Option<Decimal>,
    pub margin: Option<Margin>,
    pub liquidation: Option<Decimal>,
    /// Of the whole position. Filled in from the open orders.
    pub take_profit: Option<Decimal>,
    pub stop_loss: Option<Decimal>,
}

/// What the user set for one futures market.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Setting {
    pub symbol: String,
    pub leverage: Option<Decimal>,
    pub margin: Option<Margin>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct OpenOrder {
    pub venue_id: String,
    pub client_id: Option<String>,
    pub market: MarketKey,
    pub side: Side,
    /// Base currency.
    pub qty: Decimal,
    pub filled: Decimal,
    pub price: Option<Decimal>,
    pub take_profit: Option<Decimal>,
    pub stop_loss: Option<Decimal>,
    pub reduce: bool,
    /// Kept in the exchange's separate list for take profit, stop loss and trigger orders.
    pub trigger: bool,
    /// A waiting limit order, so its price and size can be changed.
    pub plain: bool,
    pub post: bool,
    /// Closes the whole position when triggered.
    pub whole: bool,
    /// The grid it belongs to. Filled in from the journal.
    pub grid: Option<String>,
}

impl OpenOrder {
    /// Surely a waiting order and nothing that protects a position.
    pub fn waits(&self) -> bool {
        self.plain && !self.trigger && !self.reduce
    }
    /// Whether this is the take profit or stop loss of that position.
    pub fn guards(&self, p: &Position) -> bool {
        let closing = if p.dir == Dir::Long {
            Side::Sell
        } else {
            Side::Buy
        };
        self.trigger
            && self.whole
            && self.market.product == Product::Linear
            && self.market.symbol == p.symbol
            && self.side == closing
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Snapshot {
    pub balances: Vec<Balance>,
    pub positions: Vec<Position>,
    pub orders: Vec<OpenOrder>,
    /// Two positions (long and short) per market are possible.
    pub hedge: bool,
    /// Per futures market, where the exchange reports it.
    pub settings: Vec<Setting>,
    /// The exchange has more open orders than were read.
    pub partial: bool,
}

/// `None`: the exchange does not say.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Rights {
    pub trade: Option<bool>,
    pub withdraw: Option<bool>,
    pub ip_bound: Option<bool>,
}

/// API keys. Wiped from memory when dropped, never printed, never serialised.
pub struct Keys {
    pub key: Zeroizing<String>,
    pub secret: Zeroizing<String>,
    pub passphrase: Zeroizing<String>,
}

impl Keys {
    pub fn new(key: &str, secret: &str, passphrase: &str) -> Self {
        let clean = |s: &str| Zeroizing::new(s.trim().to_string());
        Self {
            key: clean(key),
            secret: clean(secret),
            passphrase: clean(passphrase),
        }
    }
}

impl std::fmt::Debug for Keys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Keys(hidden)")
    }
}

/// Why something did not work. `Refused` is final, `Unclear` is not.
#[derive(Clone, Debug, PartialEq)]
pub enum Fault {
    Refused(String),
    Unclear(String),
}

impl Fault {
    pub fn text(&self) -> &str {
        match self {
            Fault::Refused(s) | Fault::Unclear(s) => s,
        }
    }
}
