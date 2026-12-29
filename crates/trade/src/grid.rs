//! One amount spread over many limit orders in a price range. No exchange has to offer it: it becomes plain limit orders.
use crate::types::{Instrument, Refused, Side, Tif};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

pub const MAX_ORDERS: u32 = 100;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "unit", content = "value", rename_all = "lowercase")]
pub enum Total {
    Base(Decimal),
    /// The value of all orders together.
    Quote(Decimal),
    /// Futures: the value divided by the leverage.
    Margin(Decimal),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Grid {
    pub instrument: Instrument,
    pub side: Side,
    /// The two ends of the range, in any order.
    pub from: Decimal,
    pub to: Decimal,
    pub count: u32,
    pub total: Total,
    /// How many times larger the order at the highest price is than the one at the lowest. 1 = all the same.
    #[serde(default = "one")]
    pub skew: Decimal,
    #[serde(default)]
    pub reduce_only: bool,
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

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Rung {
    pub price: Decimal,
    pub qty: Decimal,
}

impl Grid {
    /// The orders, lowest price first. Never worth more than asked for: sizes are rounded down.
    pub fn rungs(&self, leverage: Decimal) -> Result<Vec<Rung>, Refused> {
        let ins = &self.instrument;
        ins.check()?;
        if !(2..=MAX_ORDERS).contains(&self.count) {
            return Err(Refused::GridCount);
        }
        let (low, high) = (self.from.min(self.to), self.from.max(self.to));
        if low <= Decimal::ZERO || high == low {
            return Err(Refused::GridRange);
        }
        if self.skew <= Decimal::ZERO || self.skew > Decimal::ONE_HUNDRED {
            return Err(Refused::Size);
        }
        let last = Decimal::from(self.count - 1);
        let at = |i: u32| Decimal::from(i) / last;
        let prices: Vec<Decimal> = (0..self.count)
            .map(|i| ins.round_price(low + (high - low) * at(i)))
            .collect();
        if prices[0] <= Decimal::ZERO || prices.windows(2).any(|w| w[0] >= w[1]) {
            return Err(Refused::GridRange);
        }
        let weights: Vec<Decimal> = (0..self.count)
            .map(|i| Decimal::ONE + (self.skew - Decimal::ONE) * at(i))
            .collect();
        let sum: Decimal = weights.iter().sum();
        let (total, in_base) = match self.total {
            Total::Base(v) => (v, true),
            Total::Quote(v) => (v, false),
            Total::Margin(v) => (v * leverage, false),
        };
        if total <= Decimal::ZERO {
            return Err(Refused::Size);
        }
        let mut rungs: Vec<Rung> = prices
            .iter()
            .zip(&weights)
            .map(|(&price, w)| {
                let part = total * w / sum;
                let raw = if in_base { part } else { part / price };
                Rung {
                    price,
                    qty: ins.round_qty(raw),
                }
            })
            .collect();
        if in_base {
            // What rounding left over goes to the largest order, so that a position can be closed completely.
            let left = ins.round_qty(total) - rungs.iter().map(|r| r.qty).sum::<Decimal>();
            let k = if self.skew >= Decimal::ONE {
                rungs.len() - 1
            } else {
                0
            };
            rungs[k].qty += left;
        }
        let small = rungs
            .iter()
            .any(|r| r.qty.is_zero() || r.qty * r.price < ins.min_notional);
        if small {
            // One step more than the minimum, so that the number shown really is enough.
            let least = (ins.min_notional + ins.step * high).max(ins.step * high);
            let light = weights.iter().min().copied().unwrap_or(Decimal::ONE);
            let value = least * sum / light;
            let need = if matches!(self.total, Total::Margin(_)) {
                value / leverage
            } else {
                value
            };
            return Err(Refused::GridSize(need.ceil(), ins.quote.clone()));
        }
        Ok(rungs)
    }
}
