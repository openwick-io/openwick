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

mod cancel;
mod guard;
mod orders;
mod plan;
mod show;

use show::*;
pub use show::{Show, Weight};

/// How long a plan may wait for the user, in milliseconds.
const PLAN_AGE: i64 = 60_000;
/// How long after the start the second half of a reversal may still open something, in milliseconds.
const TURN_AGE: i64 = 30_000;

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
}

fn position<'a>(s: &'a Snapshot, symbol: &str, dir: Dir) -> Result<&'a Position, String> {
    s.positions
        .iter()
        .find(|p| p.symbol == symbol && p.dir == dir)
        .ok_or_else(|| "This position is no longer open.".into())
}
