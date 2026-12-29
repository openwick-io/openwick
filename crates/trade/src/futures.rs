//! Perpetual futures in the paper account: one position per market, isolated or cross margin.
//!
//! The money stays in `cash`; a position only holds back its margin. Fees and results are booked when they happen.
//! Simple on purpose: one maintenance rate for every size, and no funding payments.
use crate::paper::{slip, Account, Order, Role, Status, MAX_OPEN};
use crate::types::{Instrument, Intent, Kind, Refused, Side, Size};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Taking what is there: 0.05 %.
pub(crate) const TAKER: Decimal = Decimal::from_parts(5, 0, 0, false, 4);
/// Orders that waited: 0.02 %.
pub(crate) const MAKER: Decimal = Decimal::from_parts(2, 0, 0, false, 4);
/// A position is closed by force when less than 0.5 % of its value is left.
const MAINTENANCE: Decimal = Decimal::from_parts(5, 0, 0, false, 3);
const MAX_LEVERAGE: Decimal = Decimal::from_parts(125, 0, 0, false, 0);

/// The newest price of every market. A market that is missing counts as unchanged since its entry.
pub type Marks = BTreeMap<String, Decimal>;

/// The setting of one market.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Margin {
    pub leverage: Decimal,
    /// All free money backs the position, instead of only its own margin.
    pub cross: bool,
}
impl Default for Margin {
    fn default() -> Self {
        Margin {
            leverage: Decimal::TEN,
            cross: false,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Position {
    pub instrument: Instrument,
    /// `buy` = long, `sell` = short.
    pub side: Side,
    pub qty: Decimal,
    /// Size times entry price, summed up. The average entry is `cost / qty`.
    pub cost: Decimal,
    pub margin: Decimal,
    /// Paid to open what is still open.
    pub fees: Decimal,
}

impl Position {
    fn profit(&self, mark: Decimal) -> Decimal {
        match self.side {
            Side::Buy => mark * self.qty - self.cost,
            Side::Sell => self.cost - mark * self.qty,
        }
    }
    fn mark(&self, marks: &Marks) -> Decimal {
        marks
            .get(&self.instrument.id)
            .copied()
            .filter(|p| *p > Decimal::ZERO)
            .unwrap_or_else(|| self.cost / self.qty)
    }
    /// The price at which `backing` is used up except for the maintenance margin.
    fn liquidation(&self, backing: Decimal) -> Option<Decimal> {
        let p = match self.side {
            Side::Buy => (self.cost - backing) / (self.qty * (Decimal::ONE - MAINTENANCE)),
            Side::Sell => (self.cost + backing) / (self.qty * (Decimal::ONE + MAINTENANCE)),
        };
        (p > Decimal::ZERO).then_some(p)
    }
}

/// Price an order can cost at most, for what it holds back.
fn worst(o: &Order) -> Decimal {
    match o.kind {
        Kind::Limit { price } | Kind::StopLimit { price, .. } => price,
        Kind::Stop { trigger } | Kind::Trail { trigger, .. } => match o.side {
            Side::Buy => slip(Side::Buy, trigger),
            Side::Sell => trigger,
        },
        Kind::Market => Decimal::ZERO,
    }
}

impl Account {
    pub fn margin_of(&self, market: &str) -> Margin {
        self.margins.get(market).copied().unwrap_or_default()
    }

    /// What the waiting orders of one market hold back. Buys and sells cannot both open: the larger side counts, and
    /// the part that would only close the position is free. `extra` is an order that is being checked.
    fn order_margin(&self, market: &str, extra: Option<(Side, Decimal, Decimal)>) -> Decimal {
        let rate = Decimal::ONE / self.margin_of(market).leverage + TAKER;
        let of = |side: Side| {
            let mut closes = self
                .positions
                .get(market)
                .filter(|p| p.side != side)
                .map_or(Decimal::ZERO, |p| p.qty);
            self.open
                .iter()
                .filter(|o| {
                    o.instrument.id == market
                        && o.instrument.perp
                        && o.side == side
                        && !o.reduce_only
                })
                .map(|o| (o.qty, worst(o)))
                .chain(extra.filter(|e| e.0 == side).map(|e| (e.1, e.2)))
                .map(|(qty, price)| {
                    let free = qty.min(closes);
                    closes -= free;
                    (qty - free) * price * rate
                })
                .sum::<Decimal>()
        };
        of(Side::Buy).max(of(Side::Sell))
    }

    /// Held back in one currency by positions and futures orders; open losses in cross margin count too.
    pub(crate) fn futures_reserved(&self, ccy: &str, marks: &Marks) -> Decimal {
        let positions: Decimal = self
            .positions
            .values()
            .filter(|p| p.instrument.quote == ccy)
            .map(|p| {
                let loss = if self.margin_of(&p.instrument.id).cross {
                    p.profit(p.mark(marks)).min(Decimal::ZERO)
                } else {
                    Decimal::ZERO
                };
                p.margin - loss
            })
            .sum();
        let mut markets: Vec<&str> = self
            .open
            .iter()
            .filter(|o| o.instrument.perp && o.instrument.quote == ccy)
            .map(|o| o.instrument.id.as_str())
            .collect();
        markets.sort_unstable();
        markets.dedup();
        positions
            + markets
                .iter()
                .map(|m| self.order_margin(m, None))
                .sum::<Decimal>()
    }

    /// What backs one position: its own margin, or in cross margin all money that no isolated position holds.
    fn backing(&self, market: &str, marks: &Marks) -> Decimal {
        let Some(own) = self.positions.get(market) else {
            return Decimal::ZERO;
        };
        if !self.margin_of(market).cross {
            return own.margin;
        }
        let others = self
            .positions
            .iter()
            .filter(|(id, p)| *id != market && p.instrument.quote == own.instrument.quote);
        let used: Decimal = others
            .map(|(id, p)| {
                if self.margin_of(id).cross {
                    let mark = p.mark(marks);
                    mark * p.qty * MAINTENANCE - p.profit(mark)
                } else {
                    p.margin
                }
            })
            .sum();
        self.cash_of(&own.instrument.quote) - used
    }

    pub fn liquidation(&self, market: &str, marks: &Marks) -> Option<Decimal> {
        let p = self.positions.get(market)?;
        p.liquidation(self.backing(market, marks))
    }

    /// Size and margin of an order. `price` is where it would fill, `worst` what it can cost at most.
    pub(crate) fn size_futures(
        &self,
        i: &Intent,
        price: Decimal,
        worst: Decimal,
        marks: &Marks,
    ) -> Result<(Decimal, Decimal, Decimal), Refused> {
        let ins = &i.instrument;
        let lev = self.margin_of(&ins.id).leverage;
        let hundred = Decimal::ONE_HUNDRED;
        if i.reduce_only {
            if i.take_profit.is_some() || i.stop_loss.is_some() {
                return Err(Refused::ProtectSell);
            }
            let held = self
                .positions
                .get(&ins.id)
                .filter(|p| p.side != i.side)
                .map(|p| p.qty)
                .ok_or(Refused::NothingToReduce)?;
            let raw = match i.size {
                Size::Base(q) => q,
                Size::Quote(v) => v / price,
                Size::Margin(v) => v * lev / price,
                Size::Percent(p) => held * p.min(hundred) / hundred,
            };
            if raw <= Decimal::ZERO {
                return Err(Refused::Size);
            }
            let qty = ins.round_qty(raw).min(held);
            if qty.is_zero() || (qty < held && qty * price < ins.min_notional) {
                return Err(Refused::MinNotional(ins.min_notional, ins.quote.clone()));
            }
            return Ok((qty, Decimal::ZERO, held));
        }
        let free = self.free_cash(&ins.quote, marks);
        let raw = match i.size {
            Size::Base(q) => q,
            Size::Quote(v) => v / price,
            Size::Margin(v) => v * lev / price,
            Size::Percent(p) => {
                free * p.min(hundred) / hundred / (worst * (Decimal::ONE / lev + TAKER))
            }
        };
        if raw <= Decimal::ZERO {
            return Err(if matches!(i.size, Size::Percent(p) if p > Decimal::ZERO) {
                Refused::Funds(free, ins.quote.clone())
            } else {
                Refused::Size
            });
        }
        let qty = ins.round_qty(raw);
        if qty.is_zero() || qty * price < ins.min_notional {
            return Err(Refused::MinNotional(ins.min_notional, ins.quote.clone()));
        }
        let need = self.order_margin(&ins.id, Some((i.side, qty, worst)))
            - self.order_margin(&ins.id, None);
        if need > free {
            return Err(Refused::Funds(free.round_dp(2), ins.quote.clone()));
        }
        Ok((qty, need, free))
    }

    /// Book a futures order at `price`. It is no longer in `open`.
    pub(crate) fn fill_futures(
        &mut self,
        mut o: Order,
        price: Decimal,
        maker: bool,
        marks: &Marks,
        now: i64,
        changed: &mut Vec<Order>,
    ) {
        let market = o.instrument.id.clone();
        let ccy = o.instrument.quote.clone();
        let rate = if maker { MAKER } else { TAKER };
        let closes = self
            .positions
            .get(&market)
            .filter(|p| p.side != o.side)
            .map_or(Decimal::ZERO, |p| p.qty)
            .min(o.qty);
        if o.reduce_only {
            if closes.is_zero() {
                return self.end(o, Status::Cancelled, now, changed);
            }
            o.qty = closes;
        }
        let mut opens = o.qty - closes;
        let margin = opens * price / self.margin_of(&market).leverage;
        // The margin of the part that closes comes back first. Only a stop that fills after a gap can miss this.
        let back = self.positions.get(&market).map_or(Decimal::ZERO, |p| {
            if closes.is_zero() {
                Decimal::ZERO
            } else {
                p.margin * closes / p.qty + p.profit(price) * closes / p.qty
            }
        });
        if !opens.is_zero()
            && margin + opens * price * rate > self.free_cash(&ccy, marks) + back.max(Decimal::ZERO)
        {
            if closes.is_zero() {
                let reason = Refused::Funds(self.free_cash(&ccy, marks).round_dp(2), ccy);
                let reason = reason.to_string();
                return self.end(o, Status::Rejected { reason }, now, changed);
            }
            opens = Decimal::ZERO;
            o.qty = closes;
        }
        let fee = (o.qty * price * rate).normalize();
        if !closes.is_zero() {
            o.pnl = Some(self.reduce(&market, closes, price, closes * price * rate));
        }
        if !opens.is_zero() {
            let open_fee = opens * price * rate;
            self.pay(&ccy, -open_fee);
            let p = self
                .positions
                .entry(market.clone())
                .or_insert_with(|| Position {
                    instrument: o.instrument.clone(),
                    side: o.side,
                    qty: Decimal::ZERO,
                    cost: Decimal::ZERO,
                    margin: Decimal::ZERO,
                    fees: Decimal::ZERO,
                });
            p.qty = (p.qty + opens).normalize();
            p.cost = (p.cost + opens * price).normalize();
            p.margin += margin;
            p.fees += open_fee;
        }
        let (tp, sl) = (o.take_profit, o.stop_loss);
        let flipped = !closes.is_zero() && !opens.is_zero();
        self.end(o, Status::Filled { price, fee }, now, changed);
        self.tidy(&market, flipped, now, changed);
        if tp.is_some() || sl.is_some() {
            // The order only replaces what it brings: a take profit set by hand survives an order with a stop loss.
            let old = |role: Role| {
                self.open
                    .iter()
                    .find(|x| x.instrument.id == market && x.role == role)
                    .and_then(|x| x.kind.price())
            };
            let (tp, sl) = (tp.or(old(Role::TakeProfit)), sl.or(old(Role::StopLoss)));
            self.set_protection(&market, tp, sl, now);
        }
    }

    /// Close `qty` at `price`. Returns the result after all fees. An isolated position never loses more than its margin.
    fn reduce(&mut self, market: &str, qty: Decimal, price: Decimal, fee: Decimal) -> Decimal {
        let cross = self.margin_of(market).cross;
        let Some(p) = self.positions.get_mut(market) else {
            return Decimal::ZERO;
        };
        let all = p.qty == qty;
        let share = |v: Decimal| if all { v } else { v * qty / p.qty };
        let (cost, margin, fees) = (share(p.cost), share(p.margin), share(p.fees));
        let mut gain = match p.side {
            Side::Buy => qty * price - cost,
            Side::Sell => cost - qty * price,
        } - fee;
        if !cross {
            gain = gain.max(-margin);
        }
        let ccy = p.instrument.quote.clone();
        if all {
            self.positions.remove(market);
        } else {
            p.qty = (p.qty - qty).normalize();
            p.cost -= cost;
            p.margin -= margin;
            p.fees -= fees;
        }
        let booked = self.pay(&ccy, gain);
        (booked - fees).normalize()
    }

    /// The account cannot go below zero: what is missing is the loss of the exchange.
    fn pay(&mut self, ccy: &str, v: Decimal) -> Decimal {
        let cash = self.cash_of(ccy);
        let next = (cash + v).max(Decimal::ZERO).normalize();
        self.cash.insert(ccy.into(), next);
        next - cash
    }

    /// Take profit and stop loss always cover the whole position. Without a position nothing is left to reduce.
    fn tidy(&mut self, market: &str, flipped: bool, now: i64, changed: &mut Vec<Order>) {
        let qty = self
            .positions
            .get(market)
            .filter(|_| !flipped)
            .map(|p| p.qty);
        match qty {
            Some(q) => {
                for o in self.open.iter_mut().filter(|o| {
                    o.instrument.id == market && o.instrument.perp && o.role != Role::Entry
                }) {
                    o.qty = q;
                }
            }
            None => {
                while let Some(k) = self
                    .open
                    .iter()
                    .position(|o| o.instrument.id == market && o.reduce_only)
                {
                    let o = self.open.remove(k);
                    self.end(o, Status::Cancelled, now, changed);
                }
            }
        }
    }

    /// Replace the take profit and stop loss of a position.
    pub(crate) fn set_protection(
        &mut self,
        market: &str,
        tp: Option<Decimal>,
        sl: Option<Decimal>,
        now: i64,
    ) {
        let Some(p) = self.positions.get(market) else {
            return;
        };
        let (ins, side, qty) = (p.instrument.clone(), p.side.other(), p.qty);
        self.open
            .retain(|o| o.instrument.id != market || o.role == Role::Entry);
        let kinds = [
            tp.map(|price| (Role::TakeProfit, Kind::Limit { price })),
            sl.map(|trigger| (Role::StopLoss, Kind::Stop { trigger })),
        ];
        for (role, kind) in kinds.into_iter().flatten() {
            let id = self.id();
            self.open.push(Order {
                role,
                reduce_only: true,
                ..Order::new(id, ins.clone(), side, kind, qty, now)
            });
        }
    }

    pub(crate) fn set_margin(
        &mut self,
        market: &str,
        to: Margin,
        marks: &Marks,
    ) -> Result<(), Refused> {
        if to.leverage < Decimal::ONE || to.leverage > MAX_LEVERAGE {
            return Err(Refused::Leverage);
        }
        let used = self.positions.contains_key(market)
            || self
                .open
                .iter()
                .any(|o| o.instrument.perp && o.instrument.id == market);
        if used && to.cross != self.margin_of(market).cross {
            return Err(Refused::ModeInUse);
        }
        self.margins.insert(market.into(), to);
        let mut ccy = None;
        if let Some(p) = self.positions.get_mut(market) {
            p.margin = p.cost / to.leverage;
            ccy = Some(p.instrument.quote.clone());
            let mark = p.mark(marks);
            if !to.cross && p.margin + p.profit(mark) <= mark * p.qty * MAINTENANCE {
                return Err(Refused::LeverageLiquidates);
            }
        }
        let ccy = ccy.or_else(|| {
            let o = self.open.iter().find(|o| o.instrument.id == market)?;
            Some(o.instrument.quote.clone())
        });
        if let Some(ccy) = ccy {
            if self.cash_free_signed(&ccy, marks) < Decimal::ZERO {
                return Err(Refused::Funds(Decimal::ZERO, ccy));
            }
        }
        Ok(())
    }

    /// Close by force what is not covered any more.
    pub(crate) fn liquidate(
        &mut self,
        market: &str,
        price: Decimal,
        marks: &Marks,
        now: i64,
        changed: &mut Vec<Order>,
    ) {
        let Some(p) = self.positions.get(market) else {
            return;
        };
        let backing = self.backing(market, marks);
        if backing + p.profit(price) > price * p.qty * MAINTENANCE {
            return;
        }
        let at = p
            .liquidation(backing)
            .map_or(price, |l| p.instrument.round_price(l));
        let (ins, side, qty, margin) = (p.instrument.clone(), p.side.other(), p.qty, p.margin);
        let id = self.id();
        let mut o = Order::new(id, ins, side, Kind::Market, qty, now);
        o.role = Role::Liquidation;
        o.reduce_only = true;
        // In isolated margin all of the margin is gone, that is what the exchange keeps.
        let fee = if self.margin_of(market).cross {
            Decimal::ZERO
        } else {
            margin * Decimal::ONE_HUNDRED
        };
        o.pnl = Some(self.reduce(market, qty, at, fee));
        let filled = Status::Filled {
            price: at,
            fee: Decimal::ZERO,
        };
        self.end(o, filled, now, changed);
        self.tidy(market, false, now, changed);
    }

    pub(crate) fn has_room(&self, n: usize) -> bool {
        self.open.len() + n <= MAX_OPEN
    }
}
