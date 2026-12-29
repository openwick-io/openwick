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
    /// Of the free money (buy) or of what is held (sell). 100 = all.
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
}

impl Kind {
    pub fn price(self) -> Option<Decimal> {
        match self {
            Kind::Market => None,
            Kind::Limit { price } => Some(price),
            Kind::Stop { trigger } => Some(trigger),
        }
    }
    pub fn with_price(self, p: Decimal) -> Kind {
        match self {
            Kind::Market => Kind::Market,
            Kind::Limit { .. } => Kind::Limit { price: p },
            Kind::Stop { .. } => Kind::Stop { trigger: p },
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
        }
    }
}
