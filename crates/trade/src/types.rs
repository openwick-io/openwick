use rust_decimal::{Decimal, RoundingStrategy};
use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Buy,
    Sell,
}

/// A market and its rules.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Instrument {
    /// The app's symbol id, for example `binance:BTCUSDT`.
    pub id: String,
    pub base: String,
    pub quote: String,
    /// Prices are multiples of this.
    pub tick: Decimal,
    /// Sizes are multiples of this, in the base currency.
    pub step: Decimal,
    /// The smallest order, in the quote currency.
    pub min_notional: Decimal,
    /// A perpetual future: long and short with leverage, nothing is owned.
    #[serde(default)]
    pub perp: bool,
}

impl Instrument {
    /// Always down: never more than the user asked for or has.
    pub fn round_qty(&self, qty: Decimal) -> Decimal {
        round_to(qty, self.step, RoundingStrategy::ToZero)
    }
    pub fn on_tick(&self, price: Decimal) -> bool {
        self.tick.is_zero() || (price % self.tick).is_zero()
    }
    fn valid(&self) -> bool {
        self.tick > Decimal::ZERO && self.step > Decimal::ZERO && self.min_notional >= Decimal::ZERO
    }
    pub fn check(&self) -> Result<(), Refused> {
        if self.valid() {
            Ok(())
        } else {
            Err(Refused::Market)
        }
    }
}

impl Instrument {
    /// To the nearest possible price.
    pub fn round_price(&self, p: Decimal) -> Decimal {
        round_to(p, self.tick, RoundingStrategy::MidpointAwayFromZero)
    }
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::Buy => Side::Sell,
            Side::Sell => Side::Buy,
        }
    }
}

fn round_to(v: Decimal, step: Decimal, how: RoundingStrategy) -> Decimal {
    if step.is_zero() {
        return v;
    }
    ((v / step).round_dp_with_strategy(0, how) * step).normalize()
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "unit", content = "value", rename_all = "lowercase")]
pub enum Size {
    Base(Decimal),
    Quote(Decimal),
    /// Futures: what is put down. The position is this times the leverage.
    Margin(Decimal),
    /// Of the free money, or of what is held (spot sale, reduce only). 100 = all.
    Percent(Decimal),
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Kind {
    Market,
    Limit {
        price: Decimal,
    },
    /// Becomes a market order when the price reaches `trigger`.
    Stop {
        trigger: Decimal,
    },
    /// Becomes a limit order at `price` when the price reaches `trigger`.
    #[serde(rename = "stop_limit")]
    StopLimit {
        trigger: Decimal,
        price: Decimal,
    },
    /// A stop that follows the price at a distance of `by` percent and never goes back.
    Trail {
        by: Decimal,
        #[serde(default)]
        trigger: Decimal,
    },
}

/// How long an order waits.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tif {
    /// Until it is cancelled.
    #[default]
    Gtc,
    /// What fills at once, the rest is cancelled.
    Ioc,
    /// All at once or nothing.
    Fok,
    /// Only if it waits, for the lower fee.
    Post,
}

impl Kind {
    pub fn price(self) -> Option<Decimal> {
        match self {
            Kind::Market => None,
            Kind::Limit { price } => Some(price),
            Kind::Stop { trigger }
            | Kind::StopLimit { trigger, .. }
            | Kind::Trail { trigger, .. } => Some(trigger),
        }
    }
    /// The same order at another price. A stop limit keeps the distance of its two prices.
    pub fn with_price(self, p: Decimal) -> Kind {
        match self {
            Kind::Market => Kind::Market,
            Kind::Limit { .. } => Kind::Limit { price: p },
            Kind::Stop { .. } => Kind::Stop { trigger: p },
            Kind::StopLimit { trigger, price } => Kind::StopLimit {
                trigger: p,
                price: price + p - trigger,
            },
            Kind::Trail { by, .. } => Kind::Trail { by, trigger: p },
        }
    }
}

/// What the user asks for.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Intent {
    pub instrument: Instrument,
    pub side: Side,
    pub size: Size,
    pub kind: Kind,
    #[serde(default)]
    pub take_profit: Option<Decimal>,
    #[serde(default)]
    pub stop_loss: Option<Decimal>,
    /// Sell what is held; take profit and stop loss orders make room for it.
    #[serde(default)]
    pub close: bool,
    /// Futures: only makes a position smaller.
    #[serde(default)]
    pub reduce_only: bool,
    #[serde(default)]
    pub tif: Tif,
}

/// Why an order is not possible. The text is shown to the user next to the ticket.
#[derive(Clone, Debug, PartialEq)]
pub enum Refused {
    Market,
    NoPrice,
    Size,
    MinNotional(Decimal, String),
    Tick(Decimal),
    Funds(Decimal, String),
    TakeProfit(Side),
    StopLoss(Side),
    ProtectSell,
    StopSide(Side),
    Gone,
    TooMany,
    WouldFill,
    Distance,
    NothingToReduce,
    Leverage,
    LeverageLiquidates,
    ModeInUse,
    NoPosition,
    GridCount,
    GridRange,
    GridSize(Decimal, String),
}

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let than = |s: &Side, buy: &'static str, sell: &'static str| match s {
            Side::Buy => buy,
            Side::Sell => sell,
        };
        match self {
            Refused::Market => write!(f, "This market cannot be traded."),
            Refused::NoPrice => write!(f, "Waiting for a price."),
            Refused::Size => write!(f, "Enter a size."),
            Refused::MinNotional(v, c) => write!(f, "Minimum {} {c}", v.normalize()),
            Refused::Tick(t) => write!(f, "Price step is {}", t.normalize()),
            Refused::Funds(v, c) => write!(f, "Not enough {c}. Free: {}", v.normalize()),
            Refused::TakeProfit(s) => {
                write!(
                    f,
                    "Take profit must be {} the price",
                    than(s, "above", "below")
                )
            }
            Refused::StopLoss(s) => {
                write!(
                    f,
                    "Stop loss must be {} the price",
                    than(s, "below", "above")
                )
            }
            Refused::ProtectSell => write!(f, "Take profit and stop loss need a buy order"),
            Refused::StopSide(s) => {
                write!(
                    f,
                    "The stop must be {} the market price",
                    than(s, "above", "below")
                )
            }
            Refused::Gone => write!(f, "This order is no longer open."),
            Refused::TooMany => write!(f, "Too many open orders."),
            Refused::WouldFill => write!(f, "Post only: this price would fill at once"),
            Refused::Distance => write!(f, "The distance must be between 0.1 and 50 %"),
            Refused::NothingToReduce => write!(f, "Reduce only: there is no position to reduce"),
            Refused::Leverage => write!(f, "Leverage goes from 1 to 125"),
            Refused::LeverageLiquidates => {
                write!(f, "This leverage would liquidate the position at once")
            }
            Refused::ModeInUse => {
                write!(
                    f,
                    "Close the position and its orders to change the margin mode"
                )
            }
            Refused::NoPosition => write!(f, "This position is already closed."),
            Refused::GridCount => write!(f, "A grid has 2 to 100 orders"),
            Refused::GridRange => write!(f, "The range is too small for this many orders"),
            Refused::GridSize(v, c) => {
                write!(
                    f,
                    "Too small for this many orders. Minimum {} {c}",
                    v.normalize()
                )
            }
        }
    }
}
