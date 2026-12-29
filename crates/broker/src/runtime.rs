use crate::*;
use openwick_trade::{Kind, Side, Size};
use rust_decimal::Decimal;
use serde_json::Value;
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::sync::Mutex;

pub trait Clock: Send + Sync {
    fn now(&self) -> i64;
    fn wait(&self, d: Duration) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>>;
}

pub struct SystemClock;
impl Clock for SystemClock {
    fn now(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as i64)
    }
    fn wait(&self, d: Duration) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> {
        Box::pin(tokio::time::sleep(d))
    }
}

pub struct Options {
    pub env: Env,
    /// The largest order, in the quote currency. Without it nothing is sent to a real account.
    pub max_value: Option<Decimal>,
    /// Real accounts are read-only until this is set.
    pub live_orders: bool,
}

/// Times to look for an order whose answer got lost.
const LOOKUPS: [u64; 4] = [300, 1000, 2500, 5000];

/// One account at one exchange. Orders go through one at a time.
pub struct Connection {
    adapter: Box<dyn Adapter>,
    keys: Keys,
    opts: Options,
    net: Arc<dyn Transport>,
    clock: Arc<dyn Clock>,
    nonce: AtomicU64,
    markets: Mutex<Vec<Market>>,
    /// Kept for the whole time of a private request: Kraken wants its nonces to arrive in order.
    private: Mutex<()>,
    journal: Mutex<Journal>,
}

impl Connection {
    pub fn new(
        adapter: Box<dyn Adapter>,
        keys: Keys,
        opts: Options,
        net: Arc<dyn Transport>,
        clock: Arc<dyn Clock>,
        journal: Journal,
    ) -> Result<Self, String> {
        let info = adapter.info();
        if opts.env == Env::Demo && !info.demo {
            return Err(format!("{} has no demo account for apps.", info.name));
        }
        Ok(Self {
            adapter,
            keys,
            opts,
            net,
            clock,
            nonce: AtomicU64::new(0),
            markets: Mutex::new(Vec::new()),
            private: Mutex::new(()),
            journal: Mutex::new(journal),
        })
    }

    pub fn info(&self) -> Info {
        self.adapter.info()
    }

    fn stamp(&self) -> Stamp {
        let ms = self.clock.now();
        let next = |last: u64| Some((last + 1).max(ms.max(0) as u64));
        let last = self
            .nonce
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, next)
            .unwrap_or(0);
        Stamp {
            ms,
            nonce: next(last).unwrap_or(0),
        }
    }

    /// Sends once. An error says whether it can have arrived.
    async fn call(&self, call: &Call) -> Result<Value, Sent> {
        let _turn = if call.private {
            Some(self.private.lock().await)
        } else {
            None
        };
        let r = self
            .adapter
            .request(
                call,
                call.private.then_some(&self.keys),
                self.stamp(),
                self.opts.env,
            )
            .map_err(Sent::No)?;
        // The environment is part of the connection, and no request may leave it.
        if call.private && self.adapter.is_demo(&r) != (self.opts.env == Env::Demo) {
            return Err(Sent::No("Demo and real account do not match.".into()));
        }
        match self.net.send(r).await {
            Err(SendError::NotSent(_)) => Err(Sent::No(format!(
                "{} cannot be reached.",
                self.adapter.info().name
            ))),
            Err(SendError::Lost(e)) => Err(Sent::Maybe(e)),
            Ok(reply) => self
                .adapter
                .open(reply.status, &reply.body)
                .map_err(|f| match f {
                    Fault::Refused(s) => Sent::No(s),
                    Fault::Unclear(s) => Sent::Maybe(s),
                }),
        }
    }

    async fn read(&self, calls: Vec<Call>) -> Result<Vec<Value>, String> {
        let mut out = Vec::with_capacity(calls.len());
        for c in &calls {
            out.push(self.call(c).await.map_err(Sent::text)?);
        }
        Ok(out)
    }

    pub async fn markets(&self) -> Result<Vec<Market>, String> {
        let mut have = self.markets.lock().await;
        if have.is_empty() {
            let answers = self.read(self.adapter.markets()).await?;
            *have = self.adapter.read_markets(&answers);
            if have.is_empty() {
                return Err("The markets could not be read.".into());
            }
        }
        Ok(have.clone())
    }

    pub async fn rights(&self) -> Result<Rights, String> {
        let Some(c) = self.adapter.rights() else {
            return Ok(Rights::default());
        };
        match self.call(&c).await {
            Ok(v) => Ok(self.adapter.read_rights(&v)),
            // Demo accounts often lack this one request.
            Err(_) if self.opts.env == Env::Demo => Ok(Rights::default()),
            Err(e) => Err(e.text()),
        }
    }

    pub async fn snapshot(&self) -> Result<Snapshot, String> {
        self.account(None).await
    }

    async fn account(&self, m: Option<&Market>) -> Result<Snapshot, String> {
        let markets = self.markets().await?;
        let answers = self.read(self.adapter.account(m)).await?;
        self.adapter.read_account(&answers, &markets)
    }

    pub async fn price(&self, key: &MarketKey) -> Result<Decimal, String> {
        self.price_of(&self.market(key).await?).await
    }

    async fn price_of(&self, m: &Market) -> Result<Decimal, String> {
        let v = self
            .call(&self.adapter.price(m))
            .await
            .map_err(Sent::text)?;
        self.adapter
            .read_price(&v)
            .filter(|p| *p > Decimal::ZERO)
            .ok_or_else(|| "Waiting for a price.".into())
    }

    async fn market(&self, key: &MarketKey) -> Result<Market, String> {
        self.markets()
            .await?
            .into_iter()
            .find(|m| m.symbol == key.symbol && m.product == key.product)
            .filter(|m| m.open)
            .ok_or_else(|| "This market cannot be traded.".into())
    }

    /// Checks an order against the broker's rules, the account and the user's own limit. Sends nothing.
    pub async fn check(&self, ask: &Ask) -> Result<(Market, Order), String> {
        let m = self.market(&ask.market).await?;
        let last = self.price_of(&m).await?;
        let acc = self.account(Some(&m)).await?;
        let order = prepare(self.adapter.info(), &m, ask, last, &acc)?;
        let price = ask.kind.price().unwrap_or(last).max(last);
        if let Some(max) = self.opts.max_value {
            if ask.action == Action::Open && order.qty * price > max {
                return Err(format!(
                    "Your limit per order is {} {}",
                    max.normalize(),
                    m.quote
                ));
            }
        }
        Ok((m, order))
    }

    /// Places an order: checked, written down, sent once. An unclear answer is looked up, never sent again.
    pub async fn place(&self, ask: &Ask) -> Result<Submit, String> {
        if self.opts.env == Env::Live {
            if !self.opts.live_orders {
                return Err("Orders with real money are switched off.".into());
            }
            if self.opts.max_value.is_none() {
                return Err("Set a limit per order first.".into());
            }
        }
        // Held until the end, so there is never a second order while the first one is open.
        let mut journal = self.journal.lock().await;
        for q in journal.open_questions() {
            if q.market == ask.market && !self.settle_one(&mut journal, &q, &[0]).await? {
                return Err(format!("Not clear yet if this went through: {}", q.what));
            }
        }
        let (m, order) = self.check(ask).await?;
        let call = self.adapter.place(&order, &m, self.stamp())?;
        let entry = |state| Entry {
            id: order.id.clone(),
            at: self.clock.now(),
            env: self.opts.env,
            market: ask.market.clone(),
            what: describe(&order, &m),
            state,
        };
        journal.write(entry(State::Sending))?;

        let result = match self.call(&call).await {
            Ok(v) => self.adapter.read_placed(&v),
            Err(Sent::No(reason)) => Submit::Rejected { reason },
            Err(Sent::Maybe(note)) => Submit::Unknown { note },
        };
        journal.write(entry(match &result {
            Submit::Accepted { venue_id } => State::Accepted {
                venue_id: venue_id.clone(),
            },
            Submit::Rejected { reason } => State::Rejected {
                reason: reason.clone(),
            },
            Submit::Unknown { note } => State::Unknown { note: note.clone() },
        }))?;
        if !matches!(result, Submit::Unknown { .. }) {
            return Ok(result);
        }
        self.settle_one(&mut journal, &entry(State::Sending), &LOOKUPS)
            .await?;
        Ok(match journal.get(&order.id).map(|e| &e.state) {
            Some(State::Accepted { venue_id }) => Submit::Accepted {
                venue_id: venue_id.clone(),
            },
            _ => result,
        })
    }

    /// Looks for an order. True when it was found. Not finding it proves nothing, so then it stays open.
    async fn settle_one(&self, j: &mut Journal, e: &Entry, waits: &[u64]) -> Result<bool, String> {
        let m = match self.markets().await {
            Ok(all) => all
                .into_iter()
                .find(|m| m.symbol == e.market.symbol && m.product == e.market.product),
            Err(_) => None,
        };
        let Some(m) = m else { return Ok(false) };
        for ms in waits {
            self.clock.wait(Duration::from_millis(*ms)).await;
            for c in self.adapter.find(&e.id, &m) {
                let Ok(v) = self.call(&c).await else { continue };
                if let Some(f) = self.adapter.read_found(&v, &e.id) {
                    j.write(Entry {
                        state: State::Accepted {
                            venue_id: f.venue_id,
                        },
                        ..e.clone()
                    })?;
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    /// Orders with an unknown outcome, after looking for them once more.
    pub async fn questions(&self) -> Result<Vec<Entry>, String> {
        let mut j = self.journal.lock().await;
        for e in j.open_questions() {
            self.settle_one(&mut j, &e, &[0]).await?;
        }
        Ok(j.open_questions())
    }

    /// The user checked at the exchange that the order does not exist.
    pub async fn dismiss(&self, id: &str) -> Result<(), String> {
        let mut j = self.journal.lock().await;
        let e = j.open_questions().into_iter().find(|e| e.id == id);
        let e = e.ok_or("This order is no longer open.")?;
        j.write(Entry {
            state: State::Dismissed,
            ..e
        })
    }

    pub async fn cancel(&self, venue_id: &str) -> Result<(), String> {
        let orders = self.snapshot().await?.orders;
        let o = orders.iter().find(|o| o.venue_id == venue_id);
        self.cancel_one(o.ok_or("This order is no longer open.")?)
            .await
    }

    async fn cancel_one(&self, o: &OpenOrder) -> Result<(), String> {
        let v = self
            .call(&self.adapter.cancel(o))
            .await
            .map_err(Sent::text)?;
        self.adapter.read_cancelled(&v)
    }

    /// One by one: the brokers' own "cancel all" also takes stop losses, or orders of other markets. Returns how many
    /// are gone; stop losses and take profits stay.
    pub async fn cancel_all(&self, key: &MarketKey) -> Result<usize, String> {
        let orders = self.snapshot().await?.orders;
        let mut n = 0;
        for o in orders
            .iter()
            .filter(|o| o.market == *key && !o.trigger && !o.reduce)
        {
            self.cancel_one(o).await?;
            n += 1;
        }
        Ok(n)
    }
}

enum Sent {
    /// Certainly without effect.
    No(String),
    Maybe(String),
}
impl Sent {
    fn text(self) -> String {
        match self {
            Sent::No(s) | Sent::Maybe(s) => s,
        }
    }
}

fn describe(o: &Order, m: &Market) -> String {
    let side = match o.side() {
        Side::Buy => "Buy",
        Side::Sell => "Sell",
    };
    format!("{side} {} {}", o.qty.normalize(), m.base)
}

/// The rules that hold at every broker.
fn prepare(
    info: Info,
    m: &Market,
    a: &Ask,
    last: Decimal,
    acc: &Snapshot,
) -> Result<Order, String> {
    let zero = Decimal::ZERO;
    let spot = m.product == Product::Spot;
    if spot && a.dir == Dir::Short {
        return Err("Spot can only be bought and sold.".into());
    }
    let price = match a.kind {
        Kind::Market => last,
        Kind::Limit { price } => price,
        Kind::Stop { .. } | Kind::StopLimit { .. } | Kind::Trail { .. } => {
            return Err("Stop orders are not available here yet.".into())
        }
    };
    let protect = [a.take_profit, a.stop_loss];
    for p in protect.iter().flatten().chain([&price]) {
        if *p <= zero || m.tick <= zero {
            return Err("Enter a price.".into());
        }
    }
    let prices = a
        .kind
        .price()
        .into_iter()
        .chain(protect.into_iter().flatten());
    for p in prices {
        if !(p % m.tick).is_zero() {
            return Err(format!("Price step is {}", m.tick.normalize()));
        }
    }
    if protect.iter().any(Option::is_some) {
        if !info.protect {
            return Err(format!(
                "Take profit and stop loss are not available for {} yet.",
                info.name
            ));
        }
        if a.action == Action::Reduce {
            return Err("Take profit and stop loss need an opening order.".into());
        }
        let long = a.dir == Dir::Long;
        if a.take_profit
            .is_some_and(|t| (t > price) != long || t == price)
        {
            let w = if long { "above" } else { "below" };
            return Err(format!("Take profit must be {w} the price"));
        }
        if a.stop_loss
            .is_some_and(|s| (s < price) != long || s == price)
        {
            let w = if long { "below" } else { "above" };
            return Err(format!("Stop loss must be {w} the price"));
        }
    }

    let position = acc
        .positions
        .iter()
        .find(|p| p.symbol == m.symbol && p.dir == a.dir);
    let free = |asset: &str| {
        acc.balances
            .iter()
            .filter(|b| b.asset == asset)
            .map(|b| b.free)
            .sum::<Decimal>()
    };
    let held = match (a.action, spot) {
        (Action::Open, _) => None,
        (Action::Reduce, true) => Some(free(&m.base)),
        (Action::Reduce, false) => Some(position.map_or(zero, |p| p.qty)),
    };
    if held.is_some_and(|h| h <= zero) {
        return Err("There is nothing to close.".into());
    }
    let part = |p: Decimal| (p.max(zero).min(Decimal::ONE_HUNDRED)) / Decimal::ONE_HUNDRED;
    let qty = match (a.size, held) {
        (Size::Base(v), _) => v,
        (Size::Quote(v), _) => v / price,
        (Size::Margin(_), _) => {
            return Err("Enter the size in coins or as a value here.".into());
        }
        (Size::Percent(p), Some(h)) => h * part(p),
        // Room for the fee.
        (Size::Percent(p), None) if spot => free(&m.quote) * part(p) * Decimal::new(997, 3) / price,
        (Size::Percent(_), None) => return Err("Enter a size.".into()),
    };
    if held.is_some_and(|h| qty > h) {
        return Err(format!(
            "You hold {} {}",
            held.unwrap_or(zero).normalize(),
            m.base
        ));
    }
    let units = m.to_units(qty);
    let qty = m.to_base(units);
    if units <= zero {
        return Err("Enter a size.".into());
    }
    if units < m.min_qty {
        return Err(format!("Minimum {} {}", m.to_base(m.min_qty), m.base));
    }
    // A small rest of a position may be closed at most brokers; the broker decides.
    if a.action == Action::Open && qty * price < m.min_value {
        return Err(format!("Minimum {} {}", m.min_value.normalize(), m.quote));
    }
    let max = match a.kind {
        Kind::Market => m.max_market_qty.or(m.max_qty),
        _ => m.max_qty,
    };
    if let Some(x) = max.filter(|x| units > *x) {
        return Err(format!("Maximum {} {}", m.to_base(x), m.base));
    }
    Ok(Order {
        id: sign::random_id()?,
        dir: a.dir,
        action: a.action,
        qty,
        units,
        kind: a.kind,
        take_profit: a.take_profit,
        stop_loss: a.stop_loss,
        last,
        hedge: acc.hedge,
        position: position.and_then(|p| p.venue_id.clone()),
        margin: position.and_then(|p| p.margin).or_else(|| {
            let set = acc.margins.iter().find(|(s, _)| *s == m.symbol);
            set.map(|(_, mode)| *mode)
        }),
    })
}
