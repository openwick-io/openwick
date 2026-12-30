//! What the user reads before a command is carried out.

use super::*;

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
    pub(super) fn new(title: String, weight: Weight) -> Self {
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
    pub(super) fn market(&mut self, m: &Market) {
        let kind = match m.product {
            Product::Spot => "Spot",
            Product::Linear => "Futures",
        };
        self.line("Market", format!("{} {kind}", m.symbol));
    }
    pub(super) fn line(&mut self, name: &'static str, value: impl Into<String>) {
        self.lines.push((name, value.into()));
    }
}

pub(super) fn num(d: Decimal) -> String {
    d.normalize().to_string()
}

pub(super) fn name(o: &Order, m: &Market) -> &'static str {
    match (m.product, o.action, o.dir) {
        (Product::Spot, Action::Open, _) => "Buy",
        (Product::Spot, Action::Reduce, _) => "Sell",
        (_, Action::Open, Dir::Long) => "Long",
        (_, Action::Open, Dir::Short) => "Short",
        (_, Action::Reduce, Dir::Long) => "Close long",
        (_, Action::Reduce, Dir::Short) => "Close short",
    }
}

pub(super) fn side(s: Side) -> &'static str {
    match s {
        Side::Buy => "Buy",
        Side::Sell => "Sell",
    }
}

pub(super) fn mode(m: Margin) -> &'static str {
    match m {
        Margin::Cross => "cross",
        Margin::Isolated => "isolated",
    }
}

pub(super) fn guards_line(s: &mut Show, tp: Option<Decimal>, sl: Option<Decimal>) {
    for (n, p) in [("Take profit", tp), ("Stop loss", sl)] {
        if let Some(p) = p {
            s.line(n, num(p));
        }
    }
}

/// Opening orders: what they cost, and what is unusual about them.
pub(super) fn opening(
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

pub(super) fn far(s: &mut Show, price: Decimal, last: Decimal) {
    if (price - last).abs() * Decimal::from(20) > last {
        s.warnings
            .push(format!("More than 5% away from {}.", num(last)));
    }
}
