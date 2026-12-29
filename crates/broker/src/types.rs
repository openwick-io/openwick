use openwick_trade::{Kind, Side, Size};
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

/// A market with the rules the broker itself reports. Never filled in by the user interface.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Market {
    /// The broker's own name, unique together with `product`.
    pub symbol: String,
    pub product: Product,
    pub base: String,
    pub quote: String,
    pub tick: Decimal,
    /// How much of the base currency one unit of the broker's size is. 1 when it counts in the base currency.
    pub contract: Decimal,
    /// In the broker's unit, like the three below.
    pub step: Decimal,
    pub min_qty: Decimal,
    pub max_qty: Option<Decimal>,
    pub max_market_qty: Option<Decimal>,
    /// In the quote currency.
    pub min_value: Decimal,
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

/// Said explicitly, because brokers disagree on what "buy" means when a position is closed.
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

/// What the user asks for. No prices or rules of the market: those come from the broker.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)] // "post only" may not get lost on the way
pub struct Ask {
    pub market: MarketKey,
    pub dir: Dir,
    pub action: Action,
    pub size: Size,
    pub kind: Kind,
    #[serde(default)]
    pub take_profit: Option<Decimal>,
    #[serde(default)]
    pub stop_loss: Option<Decimal>,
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
    /// In the broker's unit.
    pub units: Decimal,
    pub kind: Kind,
    pub take_profit: Option<Decimal>,
    pub stop_loss: Option<Decimal>,
    /// The broker's last price.
    pub last: Decimal,
    pub hedge: bool,
    pub margin: Option<Margin>,
    /// The broker's number of the position this order belongs to.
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
    /// The broker said no, in a way its documentation defines as final.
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
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Balance {
    pub asset: String,
    pub total: Decimal,
    pub free: Decimal,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Position {
    /// Needed by some brokers to close it.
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
    /// Kept in the broker's separate list for take profit, stop loss and trigger orders.
    pub trigger: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Snapshot {
    pub balances: Vec<Balance>,
    pub positions: Vec<Position>,
    pub orders: Vec<OpenOrder>,
    /// Two positions (long and short) per market are possible.
    pub hedge: bool,
    /// The margin mode the user set per futures market, where the broker reports it.
    pub margins: Vec<(String, Margin)>,
    /// The broker has more open orders than were read.
    pub partial: bool,
}

/// `None`: the broker does not say.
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
