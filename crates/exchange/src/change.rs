//! What can be done with an account, in two steps: [`Connection::plan`] checks a command and says in words what will
//! happen, [`Connection::run`] does exactly that. Between them the user can be asked.

use crate::{
    rules::{free, grid, leverage, on_tick, prepare, sides},
    runtime::{worth, Sent, LOOKUPS},
    *,
};
use openwick_trade::{Kind, Side, Size, Tif};
use rust_decimal::Decimal;
use serde::Serialize;
use std::{sync::atomic::Ordering, time::Duration};

/// How long a plan may wait for the user, in milliseconds.
const PLAN_AGE: i64 = 60_000;
/// How long after the start the second half of a reversal may still open something, in milliseconds.
const TURN_AGE: i64 = 30_000;

/// How careful the app has to be with a plan.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Weight {
    /// Takes away a waiting order, nothing else.
    Cancel,
    /// Moves something that is there already.
    Move,
    /// Everything else.
    Order,
}

/// What will happen, for the user.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Show {
    pub title: String,
    pub lines: Vec<(&'static str, String)>,
    pub warnings: Vec<String>,
    pub weight: Weight,
    pub qty: Option<Decimal>,
    pub price: Option<Decimal>,
    pub value: Option<Decimal>,
    /// Futures: what is put down, when the leverage is known.
    pub margin: Option<Decimal>,
    /// Price and size of the orders of a grid.
    pub rungs: Vec<(Decimal, Decimal)>,
}

impl Show {
    fn new(title: String, weight: Weight) -> Self {
        Self {
            title,
            lines: vec![],
            warnings: vec![],
            weight,
            qty: None,
            price: None,
            value: None,
            margin: None,
            rungs: vec![],
        }
    }
    /// The question before an order with an unknown outcome is given up.
    pub fn unlock(what: &str, exchange: &str) -> Self {
        let mut s = Self::new(format!("Unlock: {what}"), Weight::Order);
        s.warnings.push(format!(
            "Look at {exchange} first. If this order is there and you send it again, you have it twice."
        ));
        s
    }
    /// Something about the account itself, not an order.
    pub fn question(title: &str) -> Self {
        Self::new(title.into(), Weight::Order)
    }
    /// Which one exactly: spot and futures of one coin have the same name in the title.
    fn market(&mut self, m: &Market) {
        let kind = match m.product {
            Product::Spot => "Spot",
            Product::Linear => "Futures",
        };
        self.line("Market", format!("{} {kind}", m.symbol));
    }
    fn line(&mut self, name: &'static str, value: impl Into<String>) {
        self.lines.push((name, value.into()));
    }
}

/// A checked command. Only this crate can make one, and it is used up by [`Connection::run`].
pub struct Plan {
    pub show: Show,
    at: i64,
    step: Step,
}

enum Step {
    Place(Market, Order),
    Grid(Market, Vec<Order>),
    Amend {
        market: Market,
        order: OpenOrder,
        units: Decimal,
        price: Decimal,
    },
    Protect {
        market: Market,
        dir: Dir,
        tp: Option<Decimal>,
        sl: Option<Decimal>,
    },
    Leverage(Market, Decimal, Margin),
    Reverse {
        market: Market,
        close: Order,
        open: Order,
    },
    Cancel(Vec<OpenOrder>, Pick),
}

/// What a cancellation is about.
#[derive(Clone)]
enum Pick {
    /// Only the orders of the plan.
    These,
    Grid(String),
    All,
}

impl Pick {
    fn takes(&self, o: &OpenOrder) -> bool {
        match self {
            Pick::These => false,
            Pick::Grid(g) => o.grid.as_ref() == Some(g),
            // The exchanges' own "cancel all" also takes stop losses.
            Pick::All => o.waits(),
        }
    }
}

impl Step {
    /// Opening at the market price: that price is part of what the user agreed to.
    fn at_market(&self) -> Option<(&Market, Decimal)> {
        match self {
            Step::Place(m, o) if o.action == Action::Open && o.kind == Kind::Market => {
                Some((m, o.last))
            }
            Step::Reverse { market, open, .. } => Some((market, open.last)),
            _ => None,
        }
    }
    /// What it adds at most, and where.
    fn opens(&self) -> Option<(Decimal, &Market)> {
        match self {
            Step::Place(m, o) if o.action == Action::Open => Some((worth(o), m)),
            Step::Grid(m, all) if all.iter().all(|o| o.action == Action::Open) => {
                Some((all.iter().map(worth).sum(), m))
            }
            Step::Amend {
                market,
                order,
                units,
                price,
            } if !order.reduce
                && (market.product == Product::Linear || order.side == Side::Buy) =>
            {
                Some((market.to_base(*units) * price, market))
            }
            Step::Reverse { market, open, .. } => Some((worth(open), market)),
            _ => None,
        }
    }
}

/// How it ended.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "result", rename_all = "lowercase")]
pub enum Done {
    /// `note`: something the user should know all the same.
    Accepted {
        note: Option<String>,
    },
    Rejected {
        reason: String,
    },
    Unknown {
        note: String,
    },
}

impl Done {
    fn ok() -> Self {
        Done::Accepted { note: None }
    }
    fn no(reason: impl Into<String>) -> Self {
        Done::Rejected {
            reason: reason.into(),
        }
    }
}

impl From<Submit> for Done {
    fn from(s: Submit) -> Self {
        match s {
            Submit::Accepted { .. } => Done::ok(),
            Submit::Rejected { reason } => Done::Rejected { reason },
            Submit::Unknown { note } => Done::Unknown { note },
        }
    }
}

fn num(d: Decimal) -> String {
    d.normalize().to_string()
}

fn name(o: &Order, m: &Market) -> &'static str {
    match (m.product, o.action, o.dir) {
        (Product::Spot, Action::Open, _) => "Buy",
        (Product::Spot, Action::Reduce, _) => "Sell",
        (_, Action::Open, Dir::Long) => "Long",
        (_, Action::Open, Dir::Short) => "Short",
        (_, Action::Reduce, Dir::Long) => "Close long",
        (_, Action::Reduce, Dir::Short) => "Close short",
    }
}

fn side(s: Side) -> &'static str {
    match s {
        Side::Buy => "Buy",
        Side::Sell => "Sell",
    }
}

fn mode(m: Margin) -> &'static str {
    match m {
        Margin::Cross => "cross",
        Margin::Isolated => "isolated",
    }
}

fn guards_line(s: &mut Show, tp: Option<Decimal>, sl: Option<Decimal>) {
    for (n, p) in [("Take profit", tp), ("Stop loss", sl)] {
        if let Some(p) = p {
            s.line(n, num(p));
        }
    }
}

/// Opening orders: what they cost, and what is unusual about them.
fn opening(
    s: &mut Show,
    m: &Market,
    acc: &Snapshot,
    value: Decimal,
    (sl, margin): (Option<Decimal>, Option<Margin>),
) {
    s.value = Some(value);
    s.line("Value", format!("{} {}", value.round_dp(2), m.quote));
    let have = free(acc, &m.quote);
    let mut cost = value;
    if m.product == Product::Linear {
        if let Some(x) = leverage(acc, &m.symbol) {
            cost = value / x;
            s.margin = Some(cost);
            let kind = margin.map_or("", mode);
            s.line(
                "Margin",
                format!("{} {} ({}x {kind})", cost.round_dp(2), m.quote, num(x)),
            );
        } else {
            s.warnings
                .push("The leverage of this market is not known.".into());
        }
        if sl.is_none() {
            s.warnings.push("No stop loss.".into());
        }
    }
    if have > Decimal::ZERO && cost > have / Decimal::TWO {
        s.warnings
            .push(format!("More than half of your free {}.", m.quote));
    }
}

fn far(s: &mut Show, price: Decimal, last: Decimal) {
    if (price - last).abs() * Decimal::from(20) > last {
        s.warnings
            .push(format!("More than 5% away from {}.", num(last)));
    }
}

impl Connection {
    /// Checks a command. Sends nothing that changes anything.
    pub async fn plan(&self, c: &Command) -> Result<Plan, String> {
        let (show, step) = match c {
            Command::Place { ask } => self.plan_place(ask).await?,
            Command::Grid { grid } => self.plan_grid(grid).await?,
            Command::Amend { id, price, qty } => self.plan_amend(id, *price, *qty).await?,
            Command::Protect {
                symbol,
                dir,
                take_profit,
                stop_loss,
            } => {
                self.plan_protect(symbol, *dir, *take_profit, *stop_loss)
                    .await?
            }
            Command::Leverage {
                symbol,
                leverage,
                margin,
            } => self.plan_leverage(symbol, *leverage, *margin).await?,
            Command::Reverse { symbol, dir } => self.plan_reverse(symbol, *dir).await?,
            Command::Cancel { id } => {
                self.plan_cancel("Cancel order", Pick::These, |o| o.venue_id == *id)
                    .await?
            }
            Command::CancelGrid { grid } => {
                let p = Pick::Grid(grid.clone());
                self.plan_cancel("Cancel grid", p.clone(), |o| p.takes(o))
                    .await?
            }
            Command::CancelAll => {
                self.plan_cancel("Cancel all orders", Pick::All, |o| Pick::All.takes(o))
                    .await?
            }
        };
        Ok(Plan {
            show,
            at: self.clock.now(),
            step,
        })
    }

    /// Does what the plan says. Works on one plan at a time.
    pub async fn run(&self, plan: Plan) -> Result<Done, String> {
        self.may_send()?;
        if self.clock.now() - plan.at > PLAN_AGE {
            return Err("This took too long. Try again.".into());
        }
        if matches!(plan.step, Step::Cancel(..)) {
            self.stop.store(true, Ordering::SeqCst);
        }
        let mut j = self.journal.lock().await;
        self.stop.store(false, Ordering::SeqCst);
        // Another order may have been in front, for example a long grid. What was true before may not be now.
        self.may_send()?;
        // Cancelling is never too late.
        let cancels = matches!(plan.step, Step::Cancel(..));
        if !cancels && self.clock.now() - plan.at > PLAN_AGE {
            return Err("This took too long. Try again.".into());
        }
        if let Some((value, m)) = plan.step.opens() {
            self.within_limit(value, m)?;
        }
        if let Some((m, last)) = plan.step.at_market() {
            let now = self.price_of(m).await?;
            if (now - last).abs() * Decimal::ONE_HUNDRED > last {
                return Err(format!(
                    "The price moved from {} to {}. Try again.",
                    num(last),
                    num(now)
                ));
            }
        }
        match plan.step {
            Step::Place(m, o) => {
                self.no_questions(&mut j, &m.key()).await?;
                Ok(self.send(&mut j, &m, &o, None).await?.into())
            }
            Step::Grid(m, orders) => {
                self.no_questions(&mut j, &m.key()).await?;
                self.run_grid(&mut j, &m, &orders).await
            }
            Step::Amend {
                market,
                order,
                units,
                price,
            } => {
                self.no_questions(&mut j, &market.key()).await?;
                if self.info().replace {
                    self.replace(&mut j, &market, &order, units, price).await
                } else {
                    self.amend(&market, &order, units, price).await
                }
            }
            Step::Protect {
                market,
                dir,
                tp,
                sl,
            } => self.guard(&market, dir, tp, sl).await,
            Step::Leverage(m, x, mode) => self.set(&j, &m, x, mode).await,
            Step::Reverse {
                market,
                close,
                open,
            } => {
                self.no_questions(&mut j, &market.key()).await?;
                self.turn(&mut j, &market, &close, &open).await
            }
            Step::Cancel(orders, Pick::These) => self.cancel(&orders).await,
            Step::Cancel(orders, pick) => self.clear(&orders, &pick).await,
        }
    }

    async fn plan_place(&self, ask: &Ask) -> Result<(Show, Step), String> {
        let (m, last, acc) = self.around(&ask.market).await?;
        let o = prepare(self.info(), &m, ask, last, &acc)?;
        // Only built, not sent: what the exchange cannot do is said before the question.
        self.adapter.place(&o, &m, self.stamp())?;
        let open = o.action == Action::Open;
        if open {
            self.within_limit(worth(&o), &m)?;
        }
        let mut s = Show::new(
            format!("{} {} {}", name(&o, &m), num(o.qty), m.base),
            Weight::Order,
        );
        s.market(&m);
        s.qty = Some(o.qty);
        s.price = o.kind.price().or(Some(last));
        s.line(
            "Price",
            match o.kind.price() {
                Some(p) => num(p),
                None => format!("Market, now {}", num(last)),
            },
        );
        match o.tif {
            Tif::Gtc => {}
            Tif::Ioc => s.line("Waits", "No, fills at once"),
            Tif::Fok => s.line("Waits", "No, all or nothing"),
            Tif::Post => s.line("Waits", "Only as maker"),
        }
        let value = o.qty * o.kind.price().unwrap_or(last);
        if open {
            opening(&mut s, &m, &acc, value, (o.stop_loss, o.margin));
        } else {
            s.value = Some(value);
            s.line("Value", format!("{} {}", value.round_dp(2), m.quote));
        }
        guards_line(&mut s, o.take_profit, o.stop_loss);
        if open && m.product == Product::Linear {
            let held = |d| position(&acc, &m.symbol, d).ok().map(|p| num(p.qty));
            let (same, other) = match o.dir {
                Dir::Long => (held(Dir::Long), held(Dir::Short).map(|q| ("short", q))),
                Dir::Short => (held(Dir::Short), held(Dir::Long).map(|q| ("long", q))),
            };
            if let (Some((word, q)), false) = (other, acc.hedge) {
                s.warnings.push(format!(
                    "You are {word} {q} {}. This closes that first.",
                    m.base
                ));
            }
            if same.is_some() && (o.take_profit.is_some() || o.stop_loss.is_some()) {
                s.warnings
                    .push("This can replace the take profit and stop loss you have.".into());
            }
        }
        if let Some(p) = o.kind.price() {
            far(&mut s, p, last);
        }
        Ok((s, Step::Place(m, o)))
    }

    async fn plan_grid(&self, g: &GridAsk) -> Result<(Show, Step), String> {
        let (m, last, acc) = self.around(&g.market).await?;
        let orders = grid(self.info(), &m, g, last, &acc)?;
        let price = |o: &Order| o.kind.price().unwrap_or(last);
        let value: Decimal = orders.iter().map(|o| o.qty * price(o)).sum();
        let qty: Decimal = orders.iter().map(|o| o.qty).sum();
        let first = orders.first().ok_or("Enter a size.")?;
        self.adapter.place(first, &m, self.stamp())?;
        let open = g.action == Action::Open;
        if open {
            self.within_limit(orders.iter().map(worth).sum(), &m)?;
        }
        let mut s = Show::new(
            format!(
                "{} {} {} in {} orders",
                name(first, &m),
                num(qty),
                m.base,
                orders.len()
            ),
            Weight::Order,
        );
        s.market(&m);
        let ends = (g.from.min(g.to), g.from.max(g.to));
        s.line("Prices", format!("{} to {}", num(ends.0), num(ends.1)));
        s.qty = Some(qty);
        s.price = (!qty.is_zero()).then(|| value / qty);
        s.rungs = orders.iter().map(|o| (price(o), o.qty)).collect();
        if open {
            opening(&mut s, &m, &acc, value, (g.stop_loss, first.margin));
            let (cost, have) = (s.margin.unwrap_or(value), free(&acc, &m.quote));
            let known = m.product == Product::Spot || s.margin.is_some();
            if known && cost > have {
                return Err(format!("You have {} {} free", have.round_dp(2), m.quote));
            }
        } else {
            s.value = Some(value);
            s.line("Value", format!("{} {}", value.round_dp(2), m.quote));
        }
        guards_line(&mut s, g.take_profit, g.stop_loss);
        let buy = first.side() == Side::Buy;
        let now = orders
            .iter()
            .filter(|o| {
                if buy {
                    price(o) >= last
                } else {
                    price(o) <= last
                }
            })
            .count();
        if now > 0 {
            s.warnings.push(if g.tif == Tif::Post {
                format!("{now} would fill at once and be refused.")
            } else {
                format!("{now} will fill at once.")
            });
        }
        Ok((s, Step::Grid(m, orders)))
    }

    async fn plan_amend(
        &self,
        id: &str,
        price: Option<Decimal>,
        qty: Option<Decimal>,
    ) -> Result<(Show, Step), String> {
        let acc = self.snapshot(None).await?;
        let o = acc.orders.iter().find(|o| o.venue_id == id);
        let o = o.ok_or("This order is no longer open.")?.clone();
        let old = match o.price {
            Some(p) if o.plain => p,
            _ => return Err("This order can only be cancelled.".into()),
        };
        let (m, last, acc) = self.around(&o.market).await?;
        let price = price.unwrap_or(old);
        on_tick(&m, price)?;
        let units = m.to_units(qty.unwrap_or(o.qty));
        let qty = m.to_base(units);
        if qty <= o.filled {
            return Err(format!("{} {} is filled already", num(o.filled), m.base));
        }
        if units < m.min_qty || (!o.reduce && qty * price < m.min_value) {
            return Err("This size is too small.".into());
        }
        if let Some(x) = m.max_qty.filter(|x| units > *x) {
            return Err(format!("Maximum {} {}", num(m.to_base(x)), m.base));
        }
        if !o.reduce {
            // Selling coins on spot is an exit.
            if m.product == Product::Linear || o.side == Side::Buy {
                self.within_limit(qty * price.max(last), &m)?;
            }
            // Moving an order may not leave its own protection on the wrong side.
            let dir = if o.side == Side::Buy {
                Dir::Long
            } else {
                Dir::Short
            };
            sides(dir, price, o.take_profit, o.stop_loss)?;
        }
        let mut s = Show::new(
            format!(
                "Change {} order for {}",
                side(o.side).to_lowercase(),
                m.base
            ),
            Weight::Move,
        );
        s.market(&m);
        let change = |a: Decimal, b: Decimal| {
            if a == b {
                num(b)
            } else {
                format!("{} to {}", num(a), num(b))
            }
        };
        s.line("Price", change(old, price));
        s.line("Size", format!("{} {}", change(o.qty, qty), m.base));
        s.qty = Some(qty);
        s.price = Some(price);
        s.value = Some(qty * price);
        s.line(
            "Value",
            format!("{} {}", (qty * price).round_dp(2), m.quote),
        );
        far(&mut s, price, last);
        let crosses = if o.side == Side::Buy {
            price >= last
        } else {
            price <= last
        };
        if crosses {
            s.warnings.push(if o.post {
                "This price is not possible for an order that only waits.".into()
            } else {
                "This fills at once.".into()
            });
        }
        // Bigger, filled at once or far away: that is as good as a new order.
        if qty > o.qty || !s.warnings.is_empty() {
            s.weight = Weight::Order;
        }
        if acc.partial {
            s.warnings
                .push("You have more orders than Openwick can read.".into());
        }
        Ok((
            s,
            Step::Amend {
                market: m,
                order: o,
                units,
                price,
            },
        ))
    }

    async fn plan_protect(
        &self,
        symbol: &str,
        dir: Dir,
        tp: Option<Decimal>,
        sl: Option<Decimal>,
    ) -> Result<(Show, Step), String> {
        let key = MarketKey {
            symbol: symbol.into(),
            product: Product::Linear,
        };
        let (m, last, acc) = self.around(&key).await?;
        let p = position(&acc, symbol, dir)?;
        if self.info().guard == Guard::None {
            return Err(format!("This is not built for {} yet.", self.info().name));
        }
        for p in [tp, sl].into_iter().flatten() {
            on_tick(&m, p)?;
        }
        sides(dir, last, tp, sl)?;
        let mut s = Show::new(
            format!(
                "{} {} {}",
                if dir == Dir::Long { "Long" } else { "Short" },
                num(p.qty),
                m.base
            ),
            Weight::Move,
        );
        s.market(&m);
        for (n, old, new) in [
            ("Take profit", p.take_profit, tp),
            ("Stop loss", p.stop_loss, sl),
        ] {
            match (old, new) {
                (None, None) => {}
                (Some(o), None) => {
                    s.line(n, format!("{} removed", num(o)));
                    s.weight = Weight::Order;
                    if n == "Stop loss" {
                        s.warnings.push("No stop loss.".into());
                    }
                }
                (Some(o), Some(x)) if o != x => s.line(n, format!("{} to {}", num(o), num(x))),
                (_, Some(x)) => s.line(n, num(x)),
            }
            let Some(x) = new.filter(|_| new != old) else {
                continue;
            };
            if (x - last).abs() * Decimal::from(200) < last {
                s.weight = Weight::Order;
                s.warnings
                    .push(format!("{n} is very close to {}.", num(last)));
            }
            let weaker = old.is_some_and(|o| if dir == Dir::Long { x < o } else { x > o });
            if n == "Stop loss" && weaker {
                s.weight = Weight::Order;
                s.warnings.push("This allows a bigger loss.".into());
            }
        }
        Ok((
            s,
            Step::Protect {
                market: m,
                dir,
                tp,
                sl,
            },
        ))
    }

    async fn plan_leverage(
        &self,
        symbol: &str,
        x: Decimal,
        margin: Margin,
    ) -> Result<(Show, Step), String> {
        let info = self.info();
        if !info.leverage {
            return Err(format!("This is not built for {} yet.", info.name));
        }
        let key = MarketKey {
            symbol: symbol.into(),
            product: Product::Linear,
        };
        let (m, _, acc) = self.around(&key).await?;
        if x < Decimal::ONE || m.max_leverage.is_some_and(|max| x > max) {
            let max = m.max_leverage.map_or("the maximum".into(), num);
            return Err(format!("Leverage must be between 1 and {max}"));
        }
        let now = acc.settings.iter().find(|s| s.symbol == symbol);
        // Says no here already when the exchange cannot do it.
        self.adapter.set_leverage(&m, (x, margin), now, acc.hedge)?;
        let mut s = Show::new(format!("Leverage for {}", m.symbol), Weight::Order);
        if let Some(n) = now {
            let old = n.leverage.map_or("?".into(), num);
            s.line("Now", format!("{old}x {}", n.margin.map_or("", mode)));
        }
        s.line("New", format!("{}x {}", num(x), mode(margin)));
        if acc.positions.iter().any(|p| p.symbol == symbol) {
            s.warnings
                .push("This also changes your open position.".into());
        }
        Ok((s, Step::Leverage(m, x, margin)))
    }

    async fn plan_reverse(&self, symbol: &str, dir: Dir) -> Result<(Show, Step), String> {
        let key = MarketKey {
            symbol: symbol.into(),
            product: Product::Linear,
        };
        let (m, last, acc) = self.around(&key).await?;
        let p = position(&acc, symbol, dir)?;
        let ask = |dir, action, size| Ask {
            market: key.clone(),
            dir,
            action,
            size,
            kind: Kind::Market,
            tif: Tif::Gtc,
            take_profit: None,
            stop_loss: None,
        };
        let other = if dir == Dir::Long {
            Dir::Short
        } else {
            Dir::Long
        };
        let all = Size::Percent(Decimal::ONE_HUNDRED);
        let close = prepare(self.info(), &m, &ask(dir, Action::Reduce, all), last, &acc)?;
        let open = prepare(
            self.info(),
            &m,
            &ask(other, Action::Open, Size::Base(p.qty)),
            last,
            &acc,
        )?;
        self.within_limit(worth(&open), &m)?;
        let mut s = Show::new(format!("Reverse {} {}", num(p.qty), m.base), Weight::Order);
        let word = |d| if d == Dir::Long { "Long" } else { "Short" };
        s.line("Position", format!("{} to {}", word(dir), word(other)));
        s.line("Price", format!("Market, now {}", num(last)));
        s.qty = Some(open.qty);
        s.price = Some(last);
        opening(&mut s, &m, &acc, open.qty * last, (None, open.margin));
        Ok((
            s,
            Step::Reverse {
                market: m,
                close,
                open,
            },
        ))
    }

    async fn plan_cancel(
        &self,
        title: &str,
        all: Pick,
        pick: impl Fn(&OpenOrder) -> bool,
    ) -> Result<(Show, Step), String> {
        let acc = self.snapshot(None).await?;
        let orders: Vec<_> = acc.orders.into_iter().filter(pick).collect();
        // While a grid is being placed there may be nothing to see yet, and stopping it is the point.
        let placing = !matches!(all, Pick::These) && self.journal.try_lock().is_err();
        if orders.is_empty() && !placing {
            return Err("This order is no longer open.".into());
        }
        let mut s = Show::new(title.into(), Weight::Cancel);
        s.line("Orders", orders.len().to_string());
        let markets: std::collections::BTreeSet<_> =
            orders.iter().map(|o| o.market.symbol.as_str()).collect();
        s.line(
            if markets.len() == 1 {
                "Market"
            } else {
                "Markets"
            },
            markets.into_iter().collect::<Vec<_>>().join(", "),
        );
        // Everything that is not surely a waiting order may protect a position. Exchanges have more kinds of those than
        // are known here.
        if orders.iter().any(|o| !o.waits()) {
            s.weight = Weight::Order;
            let what = if orders.iter().any(|o| !o.plain && o.stop_loss.is_some()) {
                "This removes a stop loss."
            } else if orders.iter().any(|o| !o.plain && o.take_profit.is_some()) {
                "This removes a take profit."
            } else {
                "This removes an order that can close a position."
            };
            s.warnings.push(what.into());
        }
        Ok((s, Step::Cancel(orders, all)))
    }

    /// One after another. The first one that is not accepted ends it.
    async fn run_grid(
        &self,
        j: &mut Journal,
        m: &Market,
        orders: &[Order],
    ) -> Result<Done, String> {
        let id = sign::random_id()?;
        for (n, o) in orders.iter().enumerate() {
            if n > 0 {
                self.clock
                    .wait(Duration::from_millis(self.info().pace))
                    .await;
            }
            let so_far = |why: &str| format!("{n} of {} orders placed. {why}", orders.len());
            if self.stop.load(Ordering::SeqCst) {
                return Ok(Done::Accepted {
                    note: Some(so_far("Stopped.")),
                });
            }
            match self.send(j, m, o, Some(&id)).await {
                Ok(Submit::Accepted { .. }) => {}
                Ok(Submit::Rejected { reason }) if n == 0 => return Ok(Done::no(reason)),
                Ok(Submit::Rejected { reason }) => {
                    return Ok(Done::Accepted {
                        note: Some(so_far(&reason)),
                    })
                }
                Ok(Submit::Unknown { note }) => {
                    return Ok(Done::Unknown {
                        note: so_far(&format!("The next one is not clear: {note}")),
                    })
                }
                Err(e) if n == 0 => return Err(e),
                Err(e) => {
                    return Ok(Done::Accepted {
                        note: Some(so_far(&e)),
                    })
                }
            }
        }
        Ok(Done::ok())
    }

    /// A change says the final state, so repeating it does no harm, and the account itself shows whether it worked.
    /// `good` answers that; `None` = still the old state.
    async fn confirm(
        &self,
        m: &Market,
        sent: Result<(), Sent>,
        good: impl Fn(&Snapshot) -> bool,
    ) -> Done {
        // A clear no: one look is enough, because "nothing to change" is an error at some exchanges.
        let (waits, said): (&[u64], _) = match &sent {
            Err(Sent::No(why)) => (&[0], Some(why.clone())),
            Err(Sent::Maybe(why)) => (&LOOKUPS, Some(why.clone())),
            Ok(()) => (&LOOKUPS, None),
        };
        let mut read = false;
        for ms in waits {
            self.clock.wait(Duration::from_millis(*ms)).await;
            if let Ok(s) = self.account(Some(m)).await {
                read = true;
                if good(&s) {
                    return Done::ok();
                }
            }
        }
        let who = self.info().name;
        match (read, said) {
            (true, Some(why)) => Done::no(why),
            (true, None) => Done::no(format!("{who} did not make this change.")),
            (false, _) => Done::Unknown {
                note: format!("{who} did not confirm this. Look at your account."),
            },
        }
    }

    async fn amend(
        &self,
        m: &Market,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
    ) -> Result<Done, String> {
        let call = self.adapter.amend(o, units, price, m, self.stamp())?;
        let sent = match self.call(&call).await {
            Ok(v) => self.adapter.read_amended(&v).map_err(Sent::No),
            Err(e) => Err(e),
        };
        let qty = m.to_base(units);
        let refused = matches!(sent, Err(Sent::No(_)));
        let find = |s: &Snapshot| {
            // Some exchanges give a changed order a new number.
            let same = |x: &&OpenOrder| {
                x.venue_id == o.venue_id || (o.client_id.is_some() && x.client_id == o.client_id)
            };
            s.orders.iter().find(same).cloned()
        };
        let done = self
            .confirm(m, sent, |s| match find(s) {
                Some(x) => x.price == Some(price) && x.qty == qty,
                // Filled, or cancelled by the change. There is nothing left to wait for.
                None => !refused && !s.partial,
            })
            .await;
        if done == Done::ok() {
            let s = self.account(Some(m)).await;
            if s.is_ok_and(|s| find(&s).is_none()) {
                return Ok(Done::Accepted {
                    note: Some("The order is no longer open.".into()),
                });
            }
        }
        Ok(done)
    }

    /// For exchanges that cannot change an order. The new one is only sent when the old one is certainly gone.
    async fn replace(
        &self,
        j: &mut Journal,
        m: &Market,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
    ) -> Result<Done, String> {
        let v = match self.call(&self.adapter.cancel(o)).await {
            Ok(v) => v,
            Err(Sent::No(why)) => return Ok(Done::no(why)),
            Err(Sent::Maybe(_)) => {
                return Ok(Done::Unknown {
                    note: "Not clear if the old order is cancelled. No new one was sent.".into(),
                })
            }
        };
        let gone = self.adapter.read_cancelled(&v);
        let (Ok(()), Some(filled)) = (gone, self.adapter.cancelled_fill(&v)) else {
            return Ok(Done::Unknown {
                note: "Not clear if the old order is cancelled. No new one was sent.".into(),
            });
        };
        // It may have filled a bit more on the way.
        let rest = m.to_units(m.to_base(units) - filled);
        let lost = |why: &str| Done::no(format!("The old order is cancelled. {why}"));
        if rest < m.min_qty || m.to_base(rest) * price < m.min_value || rest.is_zero() {
            return Ok(lost("The rest is too small for a new one."));
        }
        let new = Order {
            id: sign::random_id()?,
            dir: if m.product == Product::Spot || o.side == Side::Buy {
                Dir::Long
            } else {
                Dir::Short
            },
            action: if m.product == Product::Spot && o.side == Side::Sell {
                Action::Reduce
            } else {
                Action::Open
            },
            qty: m.to_base(rest),
            units: rest,
            kind: Kind::Limit { price },
            tif: if o.post { Tif::Post } else { Tif::Gtc },
            take_profit: None,
            stop_loss: None,
            last: price,
            hedge: false,
            margin: None,
            position: None,
        };
        Ok(match self.send(j, m, &new, o.grid.as_deref()).await? {
            Submit::Accepted { .. } => Done::ok(),
            Submit::Rejected { reason } => lost(&format!("The new one was refused: {reason}")),
            Submit::Unknown { note } => Done::Unknown {
                note: format!("The old order is cancelled. The new one is not clear: {note}"),
            },
        })
    }

    /// Take profit and stop loss of a position.
    async fn guard(
        &self,
        m: &Market,
        dir: Dir,
        tp: Option<Decimal>,
        sl: Option<Decimal>,
    ) -> Result<Done, String> {
        let acc = self.account(Some(m)).await?;
        let p = position(&acc, &m.symbol, dir)?;
        let have: Vec<OpenOrder> = acc.orders.iter().filter(|o| o.guards(p)).cloned().collect();
        let good = |s: &Snapshot| match position(s, &m.symbol, dir) {
            Ok(p) => {
                // Every one of them, so that no old one stays behind.
                let all = || s.orders.iter().filter(|o| o.guards(p));
                (p.take_profit, p.stop_loss) == (tp, sl)
                    && all().all(|o| o.take_profit.is_none() || o.take_profit == tp)
                    && all().all(|o| o.stop_loss.is_none() || o.stop_loss == sl)
            }
            Err(_) => true,
        };
        if good(&acc) {
            return Ok(Done::ok());
        }
        let calls = |tp, sl, have: &[OpenOrder]| -> Result<Vec<Call>, String> {
            self.adapter.protect(&Protect {
                market: m,
                position: p,
                hedge: acc.hedge,
                take_profit: tp,
                stop_loss: sl,
                have,
                id: &sign::random_id()?,
            })
        };
        let sent = match self.info().guard {
            Guard::None => return Err("This is not built yet.".into()),
            Guard::Set => self.all(calls(tp, sl, &have)?).await,
            Guard::Swap => {
                let sent = self.all(calls(tp, sl, &have)?).await;
                if sent.is_ok() && (tp.is_some() || sl.is_some()) {
                    self.drop_old_guards(m, dir, (tp, sl)).await
                } else {
                    sent
                }
            }
            Guard::Replace => {
                let mut sent = Ok(());
                // The stop loss first: if something fails, it fails while the rest is still as it was.
                for (is_sl, want) in [(true, sl), (false, tp)] {
                    let of = |o: &&OpenOrder| {
                        if is_sl {
                            o.stop_loss.is_some()
                        } else {
                            o.take_profit.is_some()
                        }
                    };
                    let old: Vec<&OpenOrder> = have.iter().filter(of).collect();
                    let was = old
                        .first()
                        .and_then(|o| if is_sl { o.stop_loss } else { o.take_profit });
                    if was == want && old.len() < 2 {
                        continue;
                    }
                    let put = |x: Option<Decimal>| match (x, is_sl) {
                        (None, _) => Ok(vec![]),
                        (x, true) => calls(None, x, &[]),
                        (x, false) => calls(x, None, &[]),
                    };
                    let (new, back) = (put(want)?, put(was)?);
                    sent = self
                        .all(old.iter().map(|o| self.adapter.cancel(o)).collect())
                        .await;
                    if sent.is_ok() {
                        sent = self.all(new).await;
                        if matches!(sent, Err(Sent::No(_))) {
                            // Better the old one than none.
                            let _ = self.all(back).await;
                        }
                    }
                    if sent.is_err() {
                        break;
                    }
                }
                sent
            }
        };
        let done = self.confirm(m, sent, good).await;
        if done == Done::ok() || (sl.is_none() && p.stop_loss.is_none()) {
            return Ok(done);
        }
        // The one thing nobody may overlook.
        let now = self.account(Some(m)).await;
        Ok(match now {
            Ok(s) if position(&s, &m.symbol, dir).is_ok_and(|p| p.stop_loss.is_none()) => {
                let why = match done {
                    Done::Rejected { reason } => reason,
                    Done::Unknown { note } => note,
                    Done::Accepted { note } => note.unwrap_or_default(),
                };
                if sl.is_some() && self.stop_again(m, dir, [sl, p.stop_loss]).await {
                    // Which one it is, is read from the account.
                    let now = self.account(Some(m)).await;
                    return Ok(if now.is_ok_and(|s| good(&s)) {
                        Done::ok()
                    } else {
                        Done::no(format!("{why} The position still has a stop loss."))
                    });
                }
                Done::no(format!("This position has no stop loss now. {why}"))
            }
            _ => done,
        })
    }

    /// The stop loss got lost on the way, for whatever reason. Tries these prices until one is there.
    async fn stop_again(&self, m: &Market, dir: Dir, prices: [Option<Decimal>; 2]) -> bool {
        for x in prices.into_iter().flatten() {
            let Ok(acc) = self.account(Some(m)).await else {
                return false;
            };
            let Ok(p) = position(&acc, &m.symbol, dir) else {
                return false;
            };
            if p.stop_loss.is_some() {
                return true;
            }
            let have: Vec<OpenOrder> = acc.orders.iter().filter(|o| o.guards(p)).cloned().collect();
            let Ok(id) = sign::random_id() else {
                return false;
            };
            // Where each has its own order, the take profit is not touched.
            let alone = matches!(self.info().guard, Guard::Replace);
            let calls = self.adapter.protect(&Protect {
                market: m,
                position: p,
                hedge: acc.hedge,
                take_profit: if alone { None } else { p.take_profit },
                stop_loss: Some(x),
                have: &have,
                id: &id,
            });
            let Ok(calls) = calls else {
                return false;
            };
            let sent = self.all(calls).await;
            let there =
                |s: &Snapshot| position(s, &m.symbol, dir).is_ok_and(|p| p.stop_loss.is_some());
            if self.confirm(m, sent, there).await == Done::ok() {
                return true;
            }
        }
        false
    }

    /// Cancels what is left of the old take profit and stop loss, but never before the new one is there.
    async fn drop_old_guards(
        &self,
        m: &Market,
        dir: Dir,
        want: (Option<Decimal>, Option<Decimal>),
    ) -> Result<(), Sent> {
        for ms in LOOKUPS {
            self.clock.wait(Duration::from_millis(ms)).await;
            let Ok(s) = self.account(Some(m)).await else {
                continue;
            };
            let Ok(p) = position(&s, &m.symbol, dir) else {
                return Ok(());
            };
            let all: Vec<_> = s.orders.iter().filter(|o| o.guards(p)).collect();
            let new = all.iter().find(|o| (o.take_profit, o.stop_loss) == want);
            if let Some(new) = new {
                let old = all.iter().filter(|o| o.venue_id != new.venue_id);
                return self
                    .all(old.map(|o| self.adapter.cancel(o)).collect())
                    .await;
            }
        }
        Ok(())
    }

    async fn all(&self, calls: Vec<Call>) -> Result<(), Sent> {
        for c in &calls {
            self.call(c).await?;
        }
        Ok(())
    }

    async fn set(
        &self,
        j: &Journal,
        m: &Market,
        x: Decimal,
        margin: Margin,
    ) -> Result<Done, String> {
        let acc = self.account(Some(m)).await?;
        let of = |s: &Snapshot| s.settings.iter().find(|s| s.symbol == m.symbol).cloned();
        let good =
            |s: &Snapshot| of(s).is_some_and(|s| s.leverage == Some(x) && s.margin == Some(margin));
        if good(&acc) {
            return Ok(Done::ok());
        }
        let calls = self
            .adapter
            .set_leverage(m, (x, margin), of(&acc).as_ref(), acc.hedge)?;
        let sent = self.all(calls).await;
        let before = self.choose_margin(j, &m.symbol, Some(margin));
        let done = self.confirm(m, sent, good).await;
        if done != Done::ok() {
            self.choose_margin(j, &m.symbol, before);
        }
        Ok(done)
    }

    async fn turn(
        &self,
        j: &mut Journal,
        m: &Market,
        close: &Order,
        open: &Order,
    ) -> Result<Done, String> {
        let start = self.clock.now();
        // Read before closing: afterwards nothing shows any more that they belonged to the position.
        let before = self.account(Some(m)).await?;
        let p = position(&before, &m.symbol, close.dir)?;
        let guards: Vec<_> = before.orders.iter().filter(|o| o.guards(p)).collect();
        match self.send(j, m, close, None).await? {
            Submit::Accepted { .. } => {}
            other => return Ok(other.into()),
        }
        let mut flat = None;
        for ms in LOOKUPS {
            self.clock.wait(Duration::from_millis(ms)).await;
            if let Ok(s) = self.account(Some(m)).await {
                if position(&s, &m.symbol, close.dir).is_err() {
                    flat = Some(s);
                    break;
                }
            }
        }
        let Some(acc) = flat else {
            return Ok(Done::no(
                "The position is not fully closed, so no new one was opened.",
            ));
        };
        // A take profit or stop loss that was left behind would hit a later position.
        let left = acc
            .orders
            .iter()
            .filter(|o| o.trigger && guards.iter().any(|g| g.venue_id == o.venue_id));
        let closed = |why: String| format!("The position is closed. {why}");
        for o in left {
            let _ = self.call(&self.adapter.cancel(o)).await;
        }
        // For example when the computer slept in between.
        if self.clock.now() - start > TURN_AGE {
            return Ok(Done::no(closed(
                "That took too long, so no new one was opened.".into(),
            )));
        }
        Ok(match self.send(j, m, open, None).await? {
            Submit::Accepted { .. } => Done::ok(),
            Submit::Rejected { reason } => {
                Done::no(closed(format!("The new one was refused: {reason}")))
            }
            Submit::Unknown { note } => Done::Unknown {
                note: closed(format!("The new one is not clear: {note}")),
            },
        })
    }

    /// Cancels until the exchange shows none of them any more: more may have come since the plan, and some exchanges only
    /// show a part of a long list.
    async fn clear(&self, planned: &[OpenOrder], pick: &Pick) -> Result<Done, String> {
        // What protects a position is only cancelled when the user was told.
        let told = |o: &OpenOrder| planned.iter().any(|p| p.venue_id == o.venue_id);
        let who = self.info().name;
        let (mut why, mut left, mut stuck) = (String::new(), 0, 0);
        for round in 0..40 {
            if round > 0 {
                let ms = LOOKUPS[stuck.min(LOOKUPS.len() - 1)];
                self.clock.wait(Duration::from_millis(ms)).await;
            }
            let s = self.snapshot(None).await.map_err(|e| {
                format!("{who} did not confirm this. Look at your open orders there. {e}")
            })?;
            let (all, kept): (Vec<_>, Vec<_>) = s
                .orders
                .into_iter()
                .filter(|o| pick.takes(o))
                // Our own number says that a waiting order is part of the grid, also when it closes something.
                .partition(|o| o.plain && !o.trigger || told(o));
            if all.is_empty() {
                return Ok(if s.partial || !kept.is_empty() {
                    Done::Unknown {
                        note: format!("Not all orders could be checked. Look at {who}."),
                    }
                } else {
                    Done::ok()
                });
            }
            left = all.len();
            let mut gone = 0;
            for (n, o) in all.iter().enumerate() {
                if n > 0 {
                    self.clock
                        .wait(Duration::from_millis(self.info().pace))
                        .await;
                }
                let sent = match self.call(&self.adapter.cancel(o)).await {
                    Ok(v) => self.adapter.read_cancelled(&v).map_err(Sent::No),
                    Err(e) => Err(e),
                };
                match sent {
                    Ok(()) => gone += 1,
                    Err(e) => why = e.text(),
                }
            }
            // One that is already gone can stay in the list for a moment.
            stuck = if gone > 0 { 0 } else { stuck + 1 };
            if stuck == LOOKUPS.len() {
                break;
            }
        }
        Ok(Done::no(format!("{left} orders are still open. {why}")))
    }

    async fn cancel(&self, orders: &[OpenOrder]) -> Result<Done, String> {
        let mut failed = vec![];
        for (n, o) in orders.iter().enumerate() {
            if n > 0 {
                self.clock
                    .wait(Duration::from_millis(self.info().pace))
                    .await;
            }
            let sent = match self.call(&self.adapter.cancel(o)).await {
                Ok(v) => self.adapter.read_cancelled(&v).map_err(Sent::No),
                Err(e) => Err(e),
            };
            if let Err(e) = sent {
                failed.push((o, e.text()));
            }
        }
        let Some((_, why)) = failed.first() else {
            return Ok(Done::ok());
        };
        // An order that is gone cannot be cancelled, which is just as good.
        let still = match self.snapshot(None).await {
            Ok(s) => failed
                .iter()
                .filter(|(o, _)| {
                    s.orders
                        .iter()
                        .any(|x| x.venue_id == o.venue_id && x.trigger == o.trigger)
                })
                .count(),
            Err(_) => {
                return Ok(Done::Unknown {
                    note: format!("{} did not confirm this.", self.info().name),
                })
            }
        };
        Ok(match (still, orders.len()) {
            (0, _) => Done::ok(),
            (_, 1) => Done::no(why.clone()),
            (n, all) => Done::no(format!("{n} of {all} orders are still open. {why}")),
        })
    }
}

fn position<'a>(s: &'a Snapshot, symbol: &str, dir: Dir) -> Result<&'a Position, String> {
    s.positions
        .iter()
        .find(|p| p.symbol == symbol && p.dir == dir)
        .ok_or_else(|| "This position is no longer open.".into())
}
