//! The paper account: trading with invented money on real prices. Spot is here, futures in `futures.rs`.
//!
//! `apply` takes the account, one command and the price, and changes the account or refuses. Rules:
//! - A market order fills at the given price plus slippage. A waiting limit order fills at its price once the market
//!   trades through it. A stop fills like a market order at the price that triggered it, so gaps cost money.
//! - Money and holdings reserved for open orders are computed from those orders, never stored, so they cannot drift.
//! - Fees are paid in the quote currency.
use crate::futures::{Margin, Marks, Position, MAKER, TAKER};
use crate::grid::{Grid, Rung};
use crate::types::{Instrument, Intent, Kind, Refused, Side, Size, Tif};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 0.1 %, what most exchanges take from small accounts.
const FEE: Decimal = Decimal::from_parts(1, 0, 0, false, 3);
/// 0.02 % worse than the last price for orders that take what is there.
const SLIPPAGE: Decimal = Decimal::from_parts(2, 0, 0, false, 4);
const START: Decimal = Decimal::from_parts(10_000, 0, 0, false, 0);
pub(crate) const MAX_OPEN: usize = 400;
const MAX_HISTORY: usize = 500;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Entry,
    TakeProfit,
    StopLoss,
    Liquidation,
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
    /// Realised profit of what was sold or closed, after all fees.
    pub pnl: Option<Decimal>,
    #[serde(default)]
    pub reduce_only: bool,
    #[serde(default)]
    pub tif: Tif,
    /// Orders of one grid share a number.
    #[serde(default)]
    pub grid: Option<u64>,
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
    #[serde(default)]
    pub positions: BTreeMap<String, Position>,
    /// Leverage and margin mode by market, where they were changed.
    #[serde(default)]
    pub margins: BTreeMap<String, Margin>,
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
        #[serde(default)]
        qty: Option<Decimal>,
        now: i64,
    },
    PreviewGrid {
        grid: Grid,
        price: Decimal,
    },
    /// All orders or none.
    PlaceGrid {
        grid: Grid,
        price: Decimal,
        now: i64,
    },
    CancelGrid {
        grid: u64,
        now: i64,
    },
    /// Leverage and margin mode of a futures market.
    SetMargin {
        market: String,
        margin: Margin,
    },
    /// Take profit and stop loss for all that is held in a market. They replace the ones it has.
    Protect {
        market: String,
        take_profit: Option<Decimal>,
        stop_loss: Option<Decimal>,
        price: Decimal,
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
    /// Futures: what the order holds back, and where the position would be liquidated.
    pub margin: Option<Decimal>,
    pub liquidation: Option<Decimal>,
    /// It would fill now.
    pub at_once: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct GridQuote {
    pub rungs: Vec<Rung>,
    pub qty: Decimal,
    pub value: Decimal,
    /// Average price if every order fills.
    pub average: Decimal,
    pub fee: Decimal,
    pub margin: Option<Decimal>,
    pub liquidation: Option<Decimal>,
    /// How many would fill now.
    pub at_once: usize,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grid: Option<GridQuote>,
    /// Money that can be used, by currency.
    pub free: BTreeMap<String, Decimal>,
    pub liquidation: BTreeMap<String, Decimal>,
    /// By market: nothing happens while the price stays between these two.
    pub quiet: BTreeMap<String, (Option<Decimal>, Option<Decimal>)>,
}

pub(crate) fn slip(side: Side, price: Decimal) -> Decimal {
    match side {
        Side::Buy => price * (Decimal::ONE + SLIPPAGE),
        Side::Sell => price * (Decimal::ONE - SLIPPAGE),
    }
}

impl Order {
    pub(crate) fn new(
        id: u64,
        instrument: Instrument,
        side: Side,
        kind: Kind,
        qty: Decimal,
        now: i64,
    ) -> Order {
        Order {
            id,
            instrument,
            side,
            kind,
            qty,
            role: Role::Entry,
            group: None,
            take_profit: None,
            stop_loss: None,
            status: Status::Open,
            created_ms: now,
            updated_ms: now,
            pnl: None,
            reduce_only: false,
            tif: Tif::Gtc,
            grid: None,
        }
    }

    /// The highest amount of quote currency a buy can cost, as far as that is known before it fills.
    fn needs(&self) -> Decimal {
        let p = match self.kind {
            Kind::Limit { price } | Kind::StopLimit { price, .. } => price,
            Kind::Stop { trigger } | Kind::Trail { trigger, .. } => slip(Side::Buy, trigger),
            Kind::Market => Decimal::ZERO,
        };
        self.qty * p * (Decimal::ONE + FEE)
    }
}

impl Account {
    pub(crate) fn cash_of(&self, ccy: &str) -> Decimal {
        self.cash.get(ccy).copied().unwrap_or(START)
    }

    fn cash_reserved(&self, ccy: &str) -> Decimal {
        self.open
            .iter()
            .filter(|o| o.side == Side::Buy && o.instrument.quote == ccy && !o.instrument.perp)
            .map(Order::needs)
            .sum()
    }

    /// Take profit and stop loss of a group sell the same coins, so they count once.
    fn held_reserved(&self, market: &str, with_protection: bool) -> Decimal {
        let mut groups = BTreeMap::new();
        let mut sum = Decimal::ZERO;
        for o in &self.open {
            if o.side != Side::Sell || o.instrument.id != market || o.instrument.perp {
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

    pub(crate) fn cash_free_signed(&self, ccy: &str, marks: &Marks) -> Decimal {
        self.cash_of(ccy) - self.cash_reserved(ccy) - self.futures_reserved(ccy, marks)
    }
    pub(crate) fn free_cash(&self, ccy: &str, marks: &Marks) -> Decimal {
        self.cash_free_signed(ccy, marks).max(Decimal::ZERO)
    }

    fn free(&self, i: &Intent, marks: &Marks) -> Decimal {
        let v = match i.side {
            Side::Buy => self.free_cash(&i.instrument.quote, marks),
            Side::Sell => {
                self.held(&i.instrument.id) - self.held_reserved(&i.instrument.id, !i.close)
            }
        };
        v.max(Decimal::ZERO)
    }

    /// Check an order and work out its size. `market` is the current price.
    fn quote(&self, i: &Intent, market: Decimal, marks: &Marks) -> Result<Quote, Refused> {
        let ins = &i.instrument;
        ins.check()?;
        if market <= Decimal::ZERO {
            return Err(Refused::NoPrice);
        }
        if let Kind::Trail { by, .. } = i.kind {
            if by < Decimal::new(1, 1) || by > Decimal::from(50) {
                return Err(Refused::Distance);
            }
        }
        let second = match i.kind {
            Kind::StopLimit { price, .. } => Some(price),
            _ => None,
        };
        for p in [i.kind.price(), second, i.take_profit, i.stop_loss]
            .into_iter()
            .flatten()
        {
            if p <= Decimal::ZERO || !ins.on_tick(p) {
                return Err(Refused::Tick(ins.tick));
            }
        }
        let mut at_once = false;
        let price = match i.kind {
            Kind::Market => {
                at_once = true;
                slip(i.side, market)
            }
            Kind::Limit { price } if crosses(i.side, price, market) && i.tif == Tif::Post => {
                return Err(Refused::WouldFill)
            }
            // A limit on the other side of the market fills at once, at the better price.
            Kind::Limit { price } if crosses(i.side, price, market) => {
                at_once = true;
                taken(i.side, price, market)
            }
            Kind::Limit { price } => price,
            Kind::Stop { trigger }
            | Kind::StopLimit { trigger, .. }
            | Kind::Trail { trigger, .. } => {
                let ahead = match i.side {
                    Side::Buy => trigger > market,
                    Side::Sell => trigger < market,
                };
                if !ahead {
                    return Err(Refused::StopSide(i.side));
                }
                match i.kind {
                    Kind::StopLimit { price, .. } => price,
                    _ => slip(i.side, trigger),
                }
            }
        };
        if i.take_profit.is_some() || i.stop_loss.is_some() {
            if i.side == Side::Sell && !ins.perp {
                return Err(Refused::ProtectSell);
            }
            // Both have to make sense at the entry and now.
            let entry = second.or(i.kind.price()).unwrap_or(market);
            check_protection(i.side, entry, i.take_profit, i.stop_loss)?;
        }
        if ins.perp {
            let worst = match i.kind {
                Kind::Limit { price: limit } if i.side == Side::Buy => limit.max(price),
                _ => price,
            };
            let (qty, margin, free) = self.size_futures(i, price, worst, marks)?;
            let value = (qty * price).normalize();
            return Ok(Quote {
                qty,
                price,
                value,
                fee: (value * if at_once { TAKER } else { MAKER }).normalize(),
                free,
                margin: Some(margin.normalize()),
                liquidation: None,
                at_once,
            });
        }
        let free = self.free(i, marks);
        let worst = match i.kind {
            // Reserved at the limit price, even if it may fill better.
            Kind::Limit { price: limit } if i.side == Side::Buy => limit.max(price),
            _ => price,
        };
        let raw = match (i.size, i.side) {
            (Size::Base(q), _) => q,
            (Size::Quote(v) | Size::Margin(v), _) => v / price,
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
            margin: None,
            liquidation: None,
            at_once,
        })
    }

    fn place(
        &mut self,
        mut i: Intent,
        market: Decimal,
        marks: &Marks,
        grid: Option<u64>,
        now: i64,
    ) -> Result<Vec<Order>, Refused> {
        start_trail(&mut i, market);
        let q = self.quote(&i, market, marks)?;
        if !self.has_room(1) {
            return Err(Refused::TooMany);
        }
        self.cash.entry(i.instrument.quote.clone()).or_insert(START);
        let id = self.id();
        let order = Order {
            take_profit: i.take_profit,
            stop_loss: i.stop_loss,
            reduce_only: i.reduce_only,
            tif: i.tif,
            grid,
            ..Order::new(id, i.instrument, i.side, i.kind, q.qty, now)
        };
        let mut changed = Vec::new();
        if q.at_once {
            self.fill(order, q.price, false, marks, now, &mut changed);
        } else if matches!(order.kind, Kind::Limit { .. })
            && matches!(order.tif, Tif::Ioc | Tif::Fok)
        {
            self.end(order, Status::Cancelled, now, &mut changed);
        } else {
            changed.push(order.clone());
            self.open.push(order);
        }
        if i.close && !changed[0].instrument.perp {
            let market = changed[0].instrument.id.clone();
            self.trim_protection(&market, now, &mut changed);
        }
        Ok(changed)
    }

    fn place_grid(
        &mut self,
        g: &Grid,
        market: Decimal,
        marks: &Marks,
        now: i64,
    ) -> Result<Vec<Order>, Refused> {
        if market <= Decimal::ZERO {
            return Err(Refused::NoPrice);
        }
        let rungs = g.rungs(self.margin_of(&g.instrument.id).leverage)?;
        if !self.has_room(rungs.len()) {
            return Err(Refused::TooMany);
        }
        if !g.reduce_only {
            // The stop has to make sense for all orders, not only for the first.
            let (low, high) = (rungs[0].price, rungs[rungs.len() - 1].price);
            let (near, far) = match g.side {
                Side::Buy => (high, low),
                Side::Sell => (low, high),
            };
            check_protection(g.side, near, g.take_profit, None)?;
            check_protection(g.side, far, None, g.stop_loss)?;
        }
        let first = |a: &Account| match (g.instrument.perp && !g.reduce_only, g.side) {
            (true, _) | (false, Side::Buy) => (
                a.free_cash(&g.instrument.quote, marks).round_dp(2),
                g.instrument.quote.clone(),
            ),
            _ => (
                a.held(&g.instrument.id) - a.held_reserved(&g.instrument.id, true),
                g.instrument.base.clone(),
            ),
        };
        let (free, ccy) = first(self);
        if g.reduce_only {
            let held = self
                .positions
                .get(&g.instrument.id)
                .filter(|p| p.side != g.side)
                .map(|p| p.qty)
                .ok_or(Refused::NothingToReduce)?;
            if rungs.iter().map(|r| r.qty).sum::<Decimal>() > held {
                return Err(Refused::Funds(held, g.instrument.base.clone()));
            }
        }
        let id = self.id();
        let mut changed = Vec::new();
        for r in rungs {
            let intent = Intent {
                instrument: g.instrument.clone(),
                side: g.side,
                size: Size::Base(r.qty),
                kind: Kind::Limit { price: r.price },
                take_profit: g.take_profit,
                stop_loss: g.stop_loss,
                close: false,
                reduce_only: g.reduce_only,
                tif: g.tif,
            };
            let done = self
                .place(intent, market, marks, Some(id), now)
                .map_err(|e| match e {
                    // What was free before the first order, not what the others left.
                    Refused::Funds(..) => Refused::Funds(free, ccy.clone()),
                    e => e,
                })?;
            changed.extend(done);
        }
        Ok(changed)
    }

    fn preview_grid(&self, g: &Grid, market: Decimal, marks: &Marks) -> Result<GridQuote, Refused> {
        let mut a = self.clone();
        a.history.clear();
        let before = a.free_cash(&g.instrument.quote, marks);
        let changed = a.place_grid(g, market, marks, 0)?;
        let margin = (before - a.free_cash(&g.instrument.quote, marks)).max(Decimal::ZERO);
        let rungs = g.rungs(self.margin_of(&g.instrument.id).leverage)?;
        let qty: Decimal = rungs.iter().map(|r| r.qty).sum();
        let mut value = Decimal::ZERO;
        let mut fee = Decimal::ZERO;
        let mut at_once = 0;
        for r in &rungs {
            let now = crosses(g.side, r.price, market);
            at_once += usize::from(now);
            let price = if now {
                taken(g.side, r.price, market)
            } else {
                r.price
            };
            value += r.qty * price;
            fee += r.qty
                * price
                * match (g.instrument.perp, now) {
                    (false, _) => FEE,
                    (true, true) => TAKER,
                    (true, false) => MAKER,
                };
        }
        let mut liquidation = None;
        if g.instrument.perp {
            for o in changed.iter().filter(|o| o.status == Status::Open) {
                if let Some(k) = a.open.iter().position(|x| x.id == o.id) {
                    let o = a.open.remove(k);
                    let at = o.kind.price().unwrap_or(market);
                    a.fill_futures(o, at, true, marks, 0, &mut Vec::new());
                }
            }
            liquidation = a.liquidation(&g.instrument.id, marks);
        }
        Ok(GridQuote {
            average: (value / qty).round_dp(12).normalize(),
            qty: qty.normalize(),
            value: value.normalize(),
            fee: fee.normalize(),
            margin: g.instrument.perp.then(|| margin.normalize()),
            liquidation,
            at_once,
            rungs,
        })
    }

    /// Where the position would be liquidated if this order filled.
    fn liquidation_after(&self, i: &Intent, q: &Quote, marks: &Marks) -> Option<Decimal> {
        let mut a = self.clone();
        a.history.clear();
        let id = a.id();
        let mut o = Order::new(id, i.instrument.clone(), i.side, i.kind, q.qty, 0);
        o.reduce_only = i.reduce_only;
        a.fill_futures(o, q.price, !q.at_once, marks, 0, &mut Vec::new());
        a.liquidation(&i.instrument.id, marks)
    }

    fn protect(
        &mut self,
        market: &str,
        tp: Option<Decimal>,
        sl: Option<Decimal>,
        price: Decimal,
        now: i64,
    ) -> Result<(), Refused> {
        if price <= Decimal::ZERO {
            return Err(Refused::NoPrice);
        }
        let (ins, side) = match (self.positions.get(market), self.holdings.get(market)) {
            (Some(p), _) => (p.instrument.clone(), p.side),
            (_, Some(h)) => (h.instrument.clone(), Side::Buy),
            _ => return Err(Refused::NoPosition),
        };
        if [tp, sl].into_iter().flatten().any(|p| !ins.on_tick(p)) {
            return Err(Refused::Tick(ins.tick));
        }
        check_protection(side, price, tp, sl)?;
        if ins.perp {
            self.set_protection(market, tp, sl, now);
            return Ok(());
        }
        self.open
            .retain(|o| o.instrument.id != market || o.group.is_none());
        let qty = self.held(market) - self.held_reserved(market, false);
        if qty <= Decimal::ZERO {
            return Err(Refused::Funds(Decimal::ZERO, ins.base));
        }
        self.protect_spot(&ins, qty, tp, sl, now);
        Ok(())
    }

    /// Take profit and stop loss for coins that are held: when one fills, the other is cancelled.
    fn protect_spot(
        &mut self,
        ins: &Instrument,
        qty: Decimal,
        tp: Option<Decimal>,
        sl: Option<Decimal>,
        now: i64,
    ) {
        let g = self.id();
        let kinds = [
            tp.map(|price| (Role::TakeProfit, Kind::Limit { price })),
            sl.map(|trigger| (Role::StopLoss, Kind::Stop { trigger })),
        ];
        for (role, kind) in kinds.into_iter().flatten() {
            let id = self.id();
            self.open.push(Order {
                role,
                group: Some(g),
                ..Order::new(id, ins.clone(), Side::Sell, kind, qty, now)
            });
        }
    }

    pub(crate) fn id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    /// Book one order at `price`. It is no longer in `open`.
    fn fill(
        &mut self,
        mut o: Order,
        price: Decimal,
        maker: bool,
        marks: &Marks,
        now: i64,
        changed: &mut Vec<Order>,
    ) {
        if o.instrument.perp {
            return self.fill_futures(o, price, maker, marks, now, changed);
        }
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
            self.protect_spot(&ins, qty, tp, sl, now);
        }
    }

    pub(crate) fn end(&mut self, mut o: Order, status: Status, now: i64, changed: &mut Vec<Order>) {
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
    fn on_price(&mut self, market: &str, price: Decimal, marks: &Marks, now: i64) -> Vec<Order> {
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
            let o = &mut self.open[k];
            if let Kind::Trail { by, trigger } = o.kind {
                let next = trail(&o.instrument, o.side, by, price);
                let trigger = match o.side {
                    Side::Buy => trigger.min(next),
                    Side::Sell => trigger.max(next),
                };
                o.kind = Kind::Trail { by, trigger };
            }
            let reached = |trigger: Decimal, side: Side| match side {
                Side::Buy => price >= trigger,
                Side::Sell => price <= trigger,
            };
            let at = match o.kind {
                Kind::Limit { price: l } => match o.side {
                    Side::Buy => price < l,
                    Side::Sell => price > l,
                }
                .then_some((l, true)),
                Kind::Stop { trigger } | Kind::Trail { trigger, .. }
                    if reached(trigger, o.side) =>
                {
                    Some((slip(o.side, price), false))
                }
                Kind::StopLimit { trigger, price: l } if reached(trigger, o.side) => {
                    o.kind = Kind::Limit { price: l };
                    o.updated_ms = now;
                    crosses(o.side, l, price).then(|| (taken(o.side, l, price), false))
                }
                _ => None,
            };
            if let Some((at, maker)) = at {
                let o = self.open.remove(k);
                self.fill(o, at, maker, marks, now, &mut changed);
            }
        }
        self.liquidate(market, price, marks, now, &mut changed);
        changed
    }

    /// By market: prices at and beyond which something happens. In between, a new price changes nothing.
    fn quiet(&self, marks: &Marks) -> BTreeMap<String, (Option<Decimal>, Option<Decimal>)> {
        let mut out: BTreeMap<String, (Option<Decimal>, Option<Decimal>)> = BTreeMap::new();
        let mut add = |market: &str, below: bool, p: Decimal| {
            let e = out.entry(market.into()).or_default();
            if below {
                e.0 = Some(e.0.map_or(p, |v| v.max(p)));
            } else {
                e.1 = Some(e.1.map_or(p, |v| v.min(p)));
            }
        };
        for o in &self.open {
            let id = &o.instrument.id;
            match o.kind {
                Kind::Market => {}
                Kind::Limit { price } => add(id, o.side == Side::Buy, price),
                Kind::Stop { trigger } | Kind::StopLimit { trigger, .. } => {
                    add(id, o.side == Side::Sell, trigger)
                }
                Kind::Trail { by, trigger } => {
                    let by = by / Decimal::ONE_HUNDRED;
                    let turn = match o.side {
                        Side::Buy => trigger / (Decimal::ONE + by),
                        Side::Sell => trigger / (Decimal::ONE - by),
                    };
                    add(id, o.side == Side::Sell, trigger);
                    add(id, o.side == Side::Buy, turn);
                }
            }
        }
        for (id, p) in &self.positions {
            if let Some(l) = self.liquidation(id, marks) {
                add(id, p.side == Side::Buy, l);
            }
        }
        out
    }

    fn amend(
        &mut self,
        id: u64,
        to: Decimal,
        qty: Option<Decimal>,
        market: Decimal,
        marks: &Marks,
        now: i64,
    ) -> Result<Vec<Order>, Refused> {
        let k = self
            .open
            .iter()
            .position(|o| o.id == id)
            .ok_or(Refused::Gone)?;
        let old = self.open.remove(k);
        let kind = match old.kind.with_price(to) {
            // Moving the line of a trailing stop changes its distance.
            Kind::Trail { .. } if market > Decimal::ZERO => Kind::Trail {
                by: ((market - to).abs() / market * Decimal::ONE_HUNDRED).round_dp(2),
                trigger: to,
            },
            kind => kind,
        };
        // Take profit and stop loss cover what they were made for.
        let size = qty.filter(|_| old.role == Role::Entry).unwrap_or(old.qty);
        let check = Intent {
            instrument: old.instrument.clone(),
            side: old.side,
            size: Size::Base(size),
            kind,
            take_profit: old.take_profit,
            stop_loss: old.stop_loss,
            // The other half of a take profit / stop loss pair holds the same coins.
            close: old.group.is_some(),
            reduce_only: old.reduce_only,
            tif: old.tif,
        };
        let checked = self.quote(&check, market, marks);
        self.open.insert(k, old);
        let checked = checked?;
        let o = &mut self.open[k];
        if checked.at_once && o.role == Role::TakeProfit {
            // Moved across the price by accident: this may not close the position at once.
            return Err(Refused::TakeProfit(o.side.other()));
        }
        o.kind = kind;
        o.qty = checked.qty;
        o.updated_ms = now;
        let mut changed = vec![o.clone()];
        if checked.at_once {
            changed.clear();
            let o = self.open.remove(k);
            self.fill(o, checked.price, false, marks, now, &mut changed);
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

    fn cancel_where(&mut self, which: impl Fn(&Order) -> bool, now: i64) -> Vec<Order> {
        let (gone, stay) = std::mem::take(&mut self.open)
            .into_iter()
            .partition(|o| which(o));
        self.open = stay;
        let mut changed = Vec::new();
        let gone: Vec<Order> = gone;
        for o in gone {
            self.end(o, Status::Cancelled, now, &mut changed);
        }
        changed
    }

    fn reserved(&self) -> BTreeMap<String, Decimal> {
        let mut out = BTreeMap::new();
        for o in self.open.iter().filter(|o| !o.instrument.perp) {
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

/// What a limit order gets that takes from the market at once.
fn taken(side: Side, limit: Decimal, market: Decimal) -> Decimal {
    match side {
        Side::Buy => slip(side, market).min(limit),
        Side::Sell => slip(side, market).max(limit),
    }
}

fn trail(ins: &Instrument, side: Side, by: Decimal, price: Decimal) -> Decimal {
    let by = by / Decimal::ONE_HUNDRED;
    ins.round_price(match side {
        Side::Buy => price * (Decimal::ONE + by),
        Side::Sell => price * (Decimal::ONE - by),
    })
}

/// A trailing stop starts at its distance from the price now.
fn start_trail(i: &mut Intent, market: Decimal) {
    if let Kind::Trail { by, .. } = i.kind {
        i.kind = Kind::Trail {
            by,
            trigger: trail(&i.instrument, i.side, by, market),
        };
    }
}

fn check_protection(
    side: Side,
    entry: Decimal,
    tp: Option<Decimal>,
    sl: Option<Decimal>,
) -> Result<(), Refused> {
    let (above, below) = match side {
        Side::Buy => (tp, sl),
        Side::Sell => (sl, tp),
    };
    let wrong = |is_tp: bool| {
        if is_tp {
            Refused::TakeProfit(side)
        } else {
            Refused::StopLoss(side)
        }
    };
    if above.is_some_and(|p| p <= entry) {
        return Err(wrong(side == Side::Buy));
    }
    if below.is_some_and(|p| p >= entry || p <= Decimal::ZERO) {
        return Err(wrong(side == Side::Sell));
    }
    Ok(())
}

/// Run one command. On `Err` the account is as it was. `marks` are the newest prices of the other markets.
pub fn apply(account: &Account, command: Command, marks: &Marks) -> Result<Outcome, Refused> {
    let mut a = account.clone();
    let mut quote = None;
    let mut grid = None;
    let mut marks = marks.clone();
    match &command {
        Command::Preview { intent, price } | Command::Place { intent, price, .. } => {
            marks.insert(intent.instrument.id.clone(), *price);
        }
        Command::PreviewGrid { grid, price } | Command::PlaceGrid { grid, price, .. } => {
            marks.insert(grid.instrument.id.clone(), *price);
        }
        Command::Price { market, price, .. } => {
            marks.insert(market.clone(), *price);
        }
        _ => {}
    }
    let marks = &marks;
    let changed = match command {
        Command::Open { quote } => {
            a.cash.entry(quote).or_insert(START);
            Vec::new()
        }
        Command::Preview { mut intent, price } => {
            start_trail(&mut intent, price);
            let mut q = a.quote(&intent, price, marks)?;
            if intent.instrument.perp {
                q.liquidation = a.liquidation_after(&intent, &q, marks);
            }
            quote = Some(q);
            Vec::new()
        }
        Command::PreviewGrid { grid: g, price } => {
            grid = Some(a.preview_grid(&g, price, marks)?);
            Vec::new()
        }
        Command::Place { intent, price, now } => a.place(intent, price, marks, None, now)?,
        Command::PlaceGrid {
            grid: g,
            price,
            now,
        } => a.place_grid(&g, price, marks, now)?,
        Command::Price { market, price, now } => a.on_price(&market, price, marks, now),
        Command::Amend {
            id,
            price,
            market_price,
            qty,
            now,
        } => a.amend(id, price, qty, market_price, marks, now)?,
        Command::SetMargin { market, margin } => {
            a.set_margin(&market, margin, marks)?;
            Vec::new()
        }
        Command::Protect {
            market,
            take_profit,
            stop_loss,
            price,
            now,
        } => {
            a.protect(&market, take_profit, stop_loss, price, now)?;
            Vec::new()
        }
        Command::Cancel { id, now } => a.cancel(id, now)?,
        Command::CancelGrid { grid, now } => a.cancel_where(|o| o.grid == Some(grid), now),
        Command::CancelAll { now } => a.cancel_where(|_| true, now),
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
        free: a
            .cash
            .keys()
            .map(|c| (c.clone(), a.free_cash(c, marks).normalize()))
            .collect(),
        liquidation: a
            .positions
            .keys()
            .filter_map(|m| Some((m.clone(), a.liquidation(m, marks)?)))
            .collect(),
        quiet: a.quiet(marks),
        account: a,
        quote,
        grid,
        changed,
    })
}

#[derive(Deserialize)]
struct Request {
    #[serde(default)]
    marks: Marks,
    #[serde(flatten)]
    command: Command,
}

pub fn apply_json(state: &str, command: &str) -> String {
    let run = || -> Result<Outcome, String> {
        let account = if state.is_empty() {
            Account::default()
        } else {
            serde_json::from_str(state).map_err(|_| "The paper account could not be read.")?
        };
        let r: Request = serde_json::from_str(command).map_err(|e| format!("Bad command: {e}"))?;
        apply(&account, r.command, &r.marks).map_err(|r| r.to_string())
    };
    match run() {
        Ok(o) => serde_json::json!({ "ok": o }),
        Err(e) => serde_json::json!({ "error": e }),
    }
    .to_string()
}
