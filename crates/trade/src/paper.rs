//! The paper account: spot trading with invented money on real prices.
//!
//! `apply` takes the account, one command and the price, and changes the account or refuses. Rules:
//! - A market order fills at the given price plus slippage. A waiting limit order fills at its price once the market
//!   trades through it. A stop fills like a market order at the price that triggered it, so gaps cost money.
//! - Money and holdings reserved for open orders are computed from those orders, never stored, so they cannot drift.
//! - Fees are paid in the quote currency.
use crate::types::{Instrument, Intent, Kind, Refused, Side, Size};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 0.1 %, what most exchanges take from small accounts.
const FEE: Decimal = Decimal::from_parts(1, 0, 0, false, 3);
/// 0.02 % worse than the last price for orders that take what is there.
const SLIPPAGE: Decimal = Decimal::from_parts(2, 0, 0, false, 4);
const START: Decimal = Decimal::from_parts(10_000, 0, 0, false, 0);
const MAX_OPEN: usize = 200;
const MAX_HISTORY: usize = 500;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Entry,
    TakeProfit,
    StopLoss,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Status {
    Open,
    Filled { price: Decimal, fee: Decimal },
    Cancelled,
    Rejected { reason: String },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Order {
    pub id: u64,
    pub instrument: Instrument,
    pub side: Side,
    pub kind: Kind,
    pub qty: Decimal,
    pub role: Role,
    /// Take profit and stop loss of one buy share a group: when one fills, the other is cancelled.
    pub group: Option<u64>,
    /// For a buy that is still open: the orders to place when it fills.
    pub take_profit: Option<Decimal>,
    pub stop_loss: Option<Decimal>,
    #[serde(flatten)]
    pub status: Status,
    pub created_ms: i64,
    pub updated_ms: i64,
    /// Realised profit of a sale, after both fees.
    pub pnl: Option<Decimal>,
}

/// What was bought in one market.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Holding {
    pub instrument: Instrument,
    pub qty: Decimal,
    /// Paid for `qty`, with fees.
    pub cost: Decimal,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Account {
    pub cash: BTreeMap<String, Decimal>,
    pub holdings: BTreeMap<String, Holding>,
    pub open: Vec<Order>,
    /// Newest first.
    pub history: Vec<Order>,
    pub next_id: u64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum Command {
    /// Start the account, or give it money in one more currency.
    Open {
        quote: String,
    },
    /// Only calculates.
    Preview {
        intent: Intent,
        price: Decimal,
    },
    Place {
        intent: Intent,
        price: Decimal,
        now: i64,
    },
    Price {
        market: String,
        price: Decimal,
        now: i64,
    },
    Amend {
        id: u64,
        price: Decimal,
        market_price: Decimal,
        now: i64,
    },
    Cancel {
        id: u64,
        now: i64,
    },
    CancelAll {
        now: i64,
    },
    Reset,
}

/// The order as it would be sent.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Quote {
    pub qty: Decimal,
    /// The price used for the estimate.
    pub price: Decimal,
    pub value: Decimal,
    pub fee: Decimal,
    /// Free money (buy) or free holding (sell) before the order.
    pub free: Decimal,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Outcome {
    pub account: Account,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quote: Option<Quote>,
    /// Orders that were filled, cancelled or rejected by this command, and a newly placed one.
    pub changed: Vec<Order>,
    /// What cannot be spent now, by currency and by market.
    pub reserved: BTreeMap<String, Decimal>,
}

fn slip(side: Side, price: Decimal) -> Decimal {
    match side {
        Side::Buy => price * (Decimal::ONE + SLIPPAGE),
        Side::Sell => price * (Decimal::ONE - SLIPPAGE),
    }
}

impl Order {
    /// The highest amount of quote currency a buy can cost, as far as that is known before it fills.
    fn needs(&self) -> Decimal {
        let p = match self.kind {
            Kind::Limit { price } => price,
            Kind::Stop { trigger } => slip(Side::Buy, trigger),
            Kind::Market => Decimal::ZERO,
        };
        self.qty * p * (Decimal::ONE + FEE)
    }
}

impl Account {
    fn cash_of(&self, ccy: &str) -> Decimal {
        self.cash.get(ccy).copied().unwrap_or(START)
    }

    fn cash_reserved(&self, ccy: &str) -> Decimal {
        self.open
            .iter()
            .filter(|o| o.side == Side::Buy && o.instrument.quote == ccy)
            .map(Order::needs)
            .sum()
    }

    /// Take profit and stop loss of a group sell the same coins, so they count once.
    fn held_reserved(&self, market: &str, with_protection: bool) -> Decimal {
        let mut groups = BTreeMap::new();
        let mut sum = Decimal::ZERO;
        for o in &self.open {
            if o.side != Side::Sell || o.instrument.id != market {
                continue;
            }
            match o.group {
                Some(g) if with_protection => {
                    let e = groups.entry(g).or_insert(Decimal::ZERO);
                    *e = o.qty.max(*e);
                }
                Some(_) => {}
                None => sum += o.qty,
            }
        }
        sum + groups.values().sum::<Decimal>()
    }

    fn held(&self, market: &str) -> Decimal {
        self.holdings.get(market).map_or(Decimal::ZERO, |h| h.qty)
    }

    fn free(&self, i: &Intent) -> Decimal {
        let v = match i.side {
            Side::Buy => {
                self.cash_of(&i.instrument.quote) - self.cash_reserved(&i.instrument.quote)
            }
            Side::Sell => {
                self.held(&i.instrument.id) - self.held_reserved(&i.instrument.id, !i.close)
            }
        };
        v.max(Decimal::ZERO)
    }

    /// Check an order and work out its size. `market` is the current price.
    fn quote(&self, i: &Intent, market: Decimal) -> Result<Quote, Refused> {
        let ins = &i.instrument;
        ins.check()?;
        if market <= Decimal::ZERO {
            return Err(Refused::NoPrice);
        }
        for p in [i.kind.price(), i.take_profit, i.stop_loss]
            .into_iter()
            .flatten()
        {
            if p <= Decimal::ZERO || !ins.on_tick(p) {
                return Err(Refused::Tick(ins.tick));
            }
        }
        let price = match i.kind {
            Kind::Market => slip(i.side, market),
            // A limit on the other side of the market fills at once, at the better price.
            Kind::Limit { price } if crosses(i.side, price, market) => match i.side {
                Side::Buy => slip(i.side, market).min(price),
                Side::Sell => slip(i.side, market).max(price),
            },
            Kind::Limit { price } => price,
            Kind::Stop { trigger } => {
                let ahead = match i.side {
                    Side::Buy => trigger > market,
                    Side::Sell => trigger < market,
                };
                if !ahead {
                    return Err(Refused::StopSide(i.side));
                }
                slip(i.side, trigger)
            }
        };
        if i.take_profit.is_some() || i.stop_loss.is_some() {
            if i.side == Side::Sell {
                return Err(Refused::ProtectSell);
            }
            // Both have to make sense at the entry and now.
            let entry = i.kind.price().unwrap_or(market);
            if i.take_profit.is_some_and(|p| p <= entry) {
                return Err(Refused::TakeProfit(i.side));
            }
            if i.stop_loss.is_some_and(|p| p >= entry) {
                return Err(Refused::StopLoss(i.side));
            }
        }
        let free = self.free(i);
        let worst = match i.kind {
            // Reserved at the limit price, even if it may fill better.
            Kind::Limit { price: limit } if i.side == Side::Buy => limit.max(price),
            _ => price,
        };
        let raw = match (i.size, i.side) {
            (Size::Base(q), _) => q,
            (Size::Quote(v), _) => v / price,
            (Size::Percent(p), Side::Buy) => {
                free * p.min(Decimal::ONE_HUNDRED)
                    / Decimal::ONE_HUNDRED
                    / (worst * (Decimal::ONE + FEE))
            }
            (Size::Percent(p), Side::Sell) => {
                free * p.min(Decimal::ONE_HUNDRED) / Decimal::ONE_HUNDRED
            }
        };
        let qty = ins.round_qty(raw);
        let ccy = match i.side {
            Side::Buy => &ins.quote,
            Side::Sell => &ins.base,
        };
        if raw <= Decimal::ZERO {
            let asked = matches!(i.size, Size::Percent(p) if p > Decimal::ZERO);
            return Err(if asked {
                Refused::Funds(free, ccy.clone())
            } else {
                Refused::Size
            });
        }
        // Everything that is held can always be sold, however little it is worth.
        let all = i.side == Side::Sell && qty == free && !qty.is_zero();
        if qty.is_zero() || (qty * price < ins.min_notional && !all) {
            return Err(Refused::MinNotional(ins.min_notional, ins.quote.clone()));
        }
        let short = match i.side {
            Side::Buy => qty * worst * (Decimal::ONE + FEE) > free,
            Side::Sell => qty > free,
        };
        if short {
            return Err(Refused::Funds(free.round_dp(8), ccy.clone()));
        }
        let value = (qty * price).normalize();
        Ok(Quote {
            qty,
            price,
            value,
            fee: (value * FEE).normalize(),
            free,
        })
    }

    fn place(&mut self, i: Intent, market: Decimal, now: i64) -> Result<Vec<Order>, Refused> {
        let q = self.quote(&i, market)?;
        if self.open.len() >= MAX_OPEN {
            return Err(Refused::TooMany);
        }
        self.cash.entry(i.instrument.quote.clone()).or_insert(START);
        let id = self.id();
        let order = Order {
            id,
            side: i.side,
            kind: i.kind,
            qty: q.qty,
            role: Role::Entry,
            group: None,
            take_profit: i.take_profit,
            stop_loss: i.stop_loss,
            status: Status::Open,
            created_ms: now,
            updated_ms: now,
            pnl: None,
            instrument: i.instrument,
        };
        let at_once = match order.kind {
            Kind::Market => true,
            Kind::Limit { price } => crosses(order.side, price, market),
            Kind::Stop { .. } => false,
        };
        let mut changed = Vec::new();
        if at_once {
            self.fill(order, q.price, now, &mut changed);
        } else {
            changed.push(order.clone());
            self.open.push(order);
        }
        if i.close {
            let market = changed[0].instrument.id.clone();
            self.trim_protection(&market, now, &mut changed);
        }
        Ok(changed)
    }

    fn id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    /// Book one order at `price`. It is no longer in `open`.
    fn fill(&mut self, mut o: Order, price: Decimal, now: i64, changed: &mut Vec<Order>) {
        let value = o.qty * price;
        let fee = (value * FEE).normalize();
        let cash = self.cash.entry(o.instrument.quote.clone()).or_insert(START);
        let market = o.instrument.id.clone();
        match o.side {
            Side::Buy => {
                // Only a stop that fills far above its trigger can get here.
                if value + fee > *cash {
                    let reason = Refused::Funds(cash.round_dp(8), o.instrument.quote.clone());
                    return self.end(
                        o,
                        Status::Rejected {
                            reason: reason.to_string(),
                        },
                        now,
                        changed,
                    );
                }
                *cash = (*cash - value - fee).normalize();
                let h = self.holdings.entry(market).or_insert_with(|| Holding {
                    instrument: o.instrument.clone(),
                    qty: Decimal::ZERO,
                    cost: Decimal::ZERO,
                });
                h.qty += o.qty;
                h.cost = (h.cost + value + fee).normalize();
            }
            Side::Sell => {
                let Some(h) = self.holdings.get_mut(&market).filter(|h| h.qty >= o.qty) else {
                    let reason = Refused::Funds(Decimal::ZERO, o.instrument.base.clone());
                    return self.end(
                        o,
                        Status::Rejected {
                            reason: reason.to_string(),
                        },
                        now,
                        changed,
                    );
                };
                let cost = if h.qty == o.qty {
                    h.cost
                } else {
                    h.cost * o.qty / h.qty
                };
                h.qty -= o.qty;
                h.cost -= cost;
                if h.qty.is_zero() {
                    self.holdings.remove(&market);
                }
                *cash = (*cash + value - fee).normalize();
                o.pnl = Some((value - fee - cost).normalize());
            }
        }
        let (tp, sl, qty, ins) = (o.take_profit, o.stop_loss, o.qty, o.instrument.clone());
        let group = o.group;
        self.end(o, Status::Filled { price, fee }, now, changed);
        if let Some(g) = group {
            while let Some(k) = self.open.iter().position(|x| x.group == Some(g)) {
                let other = self.open.remove(k);
                self.end(other, Status::Cancelled, now, changed);
            }
        }
        if tp.is_some() || sl.is_some() {
            let g = self.id();
            let kinds = [
                tp.map(|price| (Role::TakeProfit, Kind::Limit { price })),
                sl.map(|trigger| (Role::StopLoss, Kind::Stop { trigger })),
            ];
            for (role, kind) in kinds.into_iter().flatten() {
                let order = Order {
                    id: self.id(),
                    instrument: ins.clone(),
                    side: Side::Sell,
                    kind,
                    qty,
                    role,
                    group: Some(g),
                    take_profit: None,
                    stop_loss: None,
                    status: Status::Open,
                    created_ms: now,
                    updated_ms: now,
                    pnl: None,
                };
                self.open.push(order);
            }
        }
    }

    fn end(&mut self, mut o: Order, status: Status, now: i64, changed: &mut Vec<Order>) {
        o.status = status;
        o.updated_ms = now;
        changed.push(o.clone());
        self.history.insert(0, o);
        self.history.truncate(MAX_HISTORY);
    }

    /// After a manual sale: protection never covers more than what is left.
    fn trim_protection(&mut self, market: &str, now: i64, changed: &mut Vec<Order>) {
        let mut left = (self.held(market) - self.held_reserved(market, false)).max(Decimal::ZERO);
        let mut groups: Vec<u64> = Vec::new();
        for o in self.open.iter().filter(|o| o.instrument.id == market) {
            if let Some(g) = o.group.filter(|g| !groups.contains(g)) {
                groups.push(g);
            }
        }
        for g in groups {
            let qty = self
                .open
                .iter()
                .find(|o| o.group == Some(g))
                .map_or(Decimal::ZERO, |o| o.qty);
            let keep = qty.min(left);
            left -= keep;
            if keep.is_zero() {
                while let Some(k) = self.open.iter().position(|o| o.group == Some(g)) {
                    let o = self.open.remove(k);
                    self.end(o, Status::Cancelled, now, changed);
                }
            } else {
                for o in self.open.iter_mut().filter(|o| o.group == Some(g)) {
                    o.qty = keep;
                }
            }
        }
    }

    /// The market traded at `price`: fill what it reaches, oldest order first.
    fn on_price(&mut self, market: &str, price: Decimal, now: i64) -> Vec<Order> {
        let mut changed = Vec::new();
        if price <= Decimal::ZERO {
            return changed;
        }
        // Orders placed by a fill wait for the next price.
        let ids: Vec<u64> = self
            .open
            .iter()
            .filter(|o| o.instrument.id == market)
            .map(|o| o.id)
            .collect();
        for id in ids {
            // An earlier fill may have cancelled it.
            let Some(k) = self.open.iter().position(|o| o.id == id) else {
                continue;
            };
            let o = &self.open[k];
            let at = match (o.kind, o.side) {
                (Kind::Limit { price: l }, Side::Buy) if price < l => Some(l),
                (Kind::Limit { price: l }, Side::Sell) if price > l => Some(l),
                (Kind::Stop { trigger }, Side::Buy) if price >= trigger => {
                    Some(slip(Side::Buy, price))
                }
                (Kind::Stop { trigger }, Side::Sell) if price <= trigger => {
                    Some(slip(Side::Sell, price))
                }
                _ => None,
            };
            if let Some(at) = at {
                let o = self.open.remove(k);
                self.fill(o, at, now, &mut changed);
            }
        }
        changed
    }

    fn amend(
        &mut self,
        id: u64,
        to: Decimal,
        market: Decimal,
        now: i64,
    ) -> Result<Vec<Order>, Refused> {
        let k = self
            .open
            .iter()
            .position(|o| o.id == id)
            .ok_or(Refused::Gone)?;
        let old = self.open.remove(k);
        let check = Intent {
            instrument: old.instrument.clone(),
            side: old.side,
            size: Size::Base(old.qty),
            kind: old.kind.with_price(to),
            take_profit: old.take_profit,
            stop_loss: old.stop_loss,
            // The other half of a take profit / stop loss pair holds the same coins.
            close: old.group.is_some(),
        };
        let checked = self.quote(&check, market);
        self.open.insert(k, old);
        checked?;
        let o = &mut self.open[k];
        o.kind = o.kind.with_price(to);
        o.updated_ms = now;
        let crossed = matches!(o.kind, Kind::Limit { price } if crosses(o.side, price, market));
        let mut changed = vec![o.clone()];
        if crossed {
            changed.clear();
            let o = self.open.remove(k);
            let at = match o.side {
                Side::Buy => slip(o.side, market).min(to),
                Side::Sell => slip(o.side, market).max(to),
            };
            self.fill(o, at, now, &mut changed);
        }
        Ok(changed)
    }

    fn cancel(&mut self, id: u64, now: i64) -> Result<Vec<Order>, Refused> {
        let k = self
            .open
            .iter()
            .position(|o| o.id == id)
            .ok_or(Refused::Gone)?;
        let o = self.open.remove(k);
        let mut changed = Vec::new();
        self.end(o, Status::Cancelled, now, &mut changed);
        Ok(changed)
    }

    fn reserved(&self) -> BTreeMap<String, Decimal> {
        let mut out = BTreeMap::new();
        for o in &self.open {
            let key = if o.side == Side::Buy {
                &o.instrument.quote
            } else {
                &o.instrument.id
            };
            out.entry(key.clone()).or_insert_with(|| match o.side {
                Side::Buy => self.cash_reserved(key),
                Side::Sell => self.held_reserved(key, true),
            });
        }
        out
    }
}

/// A limit order that the market has already reached.
fn crosses(side: Side, limit: Decimal, market: Decimal) -> bool {
    match side {
        Side::Buy => limit >= market,
        Side::Sell => limit <= market,
    }
}

/// Run one command. On `Err` the account is as it was.
pub fn apply(account: &Account, command: Command) -> Result<Outcome, Refused> {
    let mut a = account.clone();
    let mut quote = None;
    let changed = match command {
        Command::Open { quote } => {
            a.cash.entry(quote).or_insert(START);
            Vec::new()
        }
        Command::Preview { intent, price } => {
            quote = Some(a.quote(&intent, price)?);
            Vec::new()
        }
        Command::Place { intent, price, now } => a.place(intent, price, now)?,
        Command::Price { market, price, now } => a.on_price(&market, price, now),
        Command::Amend {
            id,
            price,
            market_price,
            now,
        } => a.amend(id, price, market_price, now)?,
        Command::Cancel { id, now } => a.cancel(id, now)?,
        Command::CancelAll { now } => {
            let mut changed = Vec::new();
            for o in std::mem::take(&mut a.open) {
                a.end(o, Status::Cancelled, now, &mut changed);
            }
            changed
        }
        Command::Reset => {
            a = Account {
                next_id: a.next_id,
                ..Account::default()
            };
            Vec::new()
        }
    };
    Ok(Outcome {
        reserved: a.reserved(),
        account: a,
        quote,
        changed,
    })
}

pub fn apply_json(state: &str, command: &str) -> String {
    let run = || -> Result<Outcome, String> {
        let account = if state.is_empty() {
            Account::default()
        } else {
            serde_json::from_str(state).map_err(|_| "The paper account could not be read.")?
        };
        let command = serde_json::from_str(command).map_err(|e| format!("Bad command: {e}"))?;
        apply(&account, command).map_err(|r| r.to_string())
    };
    match run() {
        Ok(o) => serde_json::json!({ "ok": o }),
        Err(e) => serde_json::json!({ "error": e }),
    }
    .to_string()
}
