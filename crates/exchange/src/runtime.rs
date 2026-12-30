use crate::{rules::prepare, *};
use openwick_trade::Side;
use rust_decimal::Decimal;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, RwLock,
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

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Fixed when the connection is made.
    pub env: Env,
    /// The largest order, in the quote currency. Without it nothing is sent to a real account.
    pub max_value: Option<Decimal>,
    /// Real accounts are read-only until this is set.
    pub live_orders: bool,
    /// The user's own switch.
    pub trading: bool,
}

/// Limits are amounts of money: "500" must not mean 500 BTC. Everything here is worth about a dollar, or less.
const MONEY: [&str; 25] = [
    "USD", "USDT", "USDC", "FDUSD", "TUSD", "USDE", "USD1", "USDG", "USDP", "PYUSD", "RLUSD",
    "DAI", "EUR", "EURC", "EURI", "GBP", "CHF", "CAD", "AUD", "JPY", "TRY", "BRL", "MXN", "ARS",
    "PLN",
];

/// So long an order can still turn up at the exchange, with room for clocks that are not the same. Bitunix takes
/// requests that are up to a minute old. Milliseconds.
const SETTLE: i64 = 75_000;

/// Times to look for an order whose answer got lost.
pub(crate) const LOOKUPS: [u64; 4] = [300, 1000, 2500, 5000];

/// One account at one exchange. Orders go through one at a time.
pub struct Connection {
    pub(crate) adapter: Box<dyn Adapter>,
    keys: Keys,
    opts: RwLock<Options>,
    env: Env,
    /// The keys were replaced or removed. Nothing leaves any more.
    closed: AtomicBool,
    net: Arc<dyn Transport>,
    pub(crate) clock: Arc<dyn Clock>,
    nonce: AtomicU64,
    markets: Mutex<Vec<Market>>,
    /// Kept for the whole time of a private request where the exchange wants them in order.
    private: Mutex<()>,
    pub(crate) journal: Mutex<Journal>,
    /// Our order id to its grid. A copy, readable while orders are being sent.
    grids: std::sync::Mutex<HashMap<String, String>>,
    /// Cross or isolated per futures market, as the user chose it here.
    margins: std::sync::Mutex<BTreeMap<String, Margin>>,
    /// Set by a cancellation: a grid that is being placed ends early.
    pub(crate) stop: AtomicBool,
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
            env: opts.env,
            opts: RwLock::new(opts),
            closed: AtomicBool::new(false),
            net,
            clock,
            nonce: AtomicU64::new(0),
            markets: Mutex::new(Vec::new()),
            private: Mutex::new(()),
            grids: std::sync::Mutex::new(
                journal
                    .grids()
                    .map(|(id, g)| (id.into(), g.into()))
                    .collect(),
            ),
            stop: AtomicBool::new(false),
            margins: std::sync::Mutex::new(journal.margins()),
            journal: Mutex::new(journal),
        })
    }

    pub fn info(&self) -> Info {
        self.adapter.info()
    }

    pub(crate) fn stamp(&self) -> Stamp {
        let ms = self.clock.now();
        // Always higher than the one before, also when two ask at once. A loop, because `fetch_update` has another name
        // in newer versions of Rust.
        let mut last = self.nonce.load(Ordering::SeqCst);
        let nonce = loop {
            let next = (last + 1).max(ms.max(0) as u64);
            match self
                .nonce
                .compare_exchange(last, next, Ordering::SeqCst, Ordering::SeqCst)
            {
                Ok(_) => break next,
                Err(now) => last = now,
            }
        };
        Stamp { ms, nonce }
    }

    /// Sends once. An error says whether it can have arrived.
    pub(crate) async fn call(&self, call: &Call) -> Result<Value, Sent> {
        let _turn = if call.private && self.info().serial {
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
                self.env,
            )
            .map_err(Sent::No)?;
        // The environment is part of the connection, and no request may leave it.
        if call.private && self.adapter.is_demo(&r) != (self.env == Env::Demo) {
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
        if !self.info().serial {
            let all = futures_util::future::join_all(calls.iter().map(|c| self.call(c))).await;
            return all.into_iter().map(|r| r.map_err(Sent::text)).collect();
        }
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
            Err(_) if self.env == Env::Demo => Ok(Rights::default()),
            Err(e) => Err(e.text()),
        }
    }

    /// `focus`: also read the settings of this market, where the exchange keeps them apart.
    pub async fn snapshot(&self, focus: Option<&MarketKey>) -> Result<Snapshot, String> {
        let m = match focus {
            Some(k) => self.market(k).await.ok(),
            None => None,
        };
        self.account(m.as_ref()).await
    }

    pub(crate) async fn account(&self, m: Option<&Market>) -> Result<Snapshot, String> {
        let markets = self.markets().await?;
        let answers = self.read(self.adapter.account(m)).await?;
        let mut s = self.adapter.read_account(&answers, &markets)?;
        for p in &mut s.positions {
            let (mut tp, mut sl) = (None, None);
            for o in s.orders.iter().filter(|o| o.guards(p)) {
                tp = tp.or(o.take_profit);
                sl = sl.or(o.stop_loss);
            }
            (p.take_profit, p.stop_loss) = (tp, sl);
        }
        self.one_setting(&mut s);
        if let Ok(grids) = self.grids.lock() {
            for o in &mut s.orders {
                o.grid = o.client_id.as_ref().and_then(|id| grids.get(id).cloned());
            }
        }
        Ok(s)
    }

    /// Bitget keeps one setting for cross and one for isolated, and takes the mode from each order. So the one that counts
    /// is that of the open position, or the one chosen here. Without either there is none: it must not be guessed.
    fn one_setting(&self, s: &mut Snapshot) {
        let all = std::mem::take(&mut s.settings);
        let chosen = self.margins.lock().map(|m| m.clone()).unwrap_or_default();
        for x in &all {
            if s.settings.iter().any(|y| y.symbol == x.symbol) {
                continue;
            }
            let same: Vec<_> = all.iter().filter(|y| y.symbol == x.symbol).collect();
            if same.len() < 2 {
                s.settings.push(x.clone());
                continue;
            }
            let held = s.positions.iter().find(|p| p.symbol == x.symbol);
            let want = held
                .and_then(|p| p.margin)
                .or_else(|| chosen.get(&x.symbol).copied());
            if let Some(y) = same.iter().find(|y| want.is_some() && y.margin == want) {
                s.settings.push((*y).clone());
            }
        }
    }

    /// Returns what was chosen before.
    pub(crate) fn choose_margin(
        &self,
        j: &Journal,
        symbol: &str,
        margin: Option<Margin>,
    ) -> Option<Margin> {
        let mut all = self.margins.lock().ok()?;
        let old = match margin {
            Some(m) => all.insert(symbol.into(), m),
            None => all.remove(symbol),
        };
        j.save_margins(&all);
        old
    }

    pub async fn price(&self, key: &MarketKey) -> Result<Decimal, String> {
        self.price_of(&self.market(key).await?).await
    }

    pub(crate) async fn price_of(&self, m: &Market) -> Result<Decimal, String> {
        let v = self
            .call(&self.adapter.price(m))
            .await
            .map_err(Sent::text)?;
        self.adapter
            .read_price(&v)
            .filter(|p| *p > Decimal::ZERO)
            .ok_or_else(|| "Waiting for a price.".into())
    }

    pub(crate) async fn market(&self, key: &MarketKey) -> Result<Market, String> {
        self.markets()
            .await?
            .into_iter()
            .find(|m| m.symbol == key.symbol && m.product == key.product)
            .filter(|m| m.open)
            .ok_or_else(|| "This market cannot be traded.".into())
    }

    /// Whether this account may be changed at all.
    pub(crate) fn may_send(&self) -> Result<(), String> {
        if self.closed.load(Ordering::SeqCst) {
            return Err("This account was changed. Try again.".into());
        }
        let opts = self.options();
        if !opts.trading {
            return Err("Turn on trading for this account first.".into());
        }
        if self.env == Env::Live {
            if !opts.live_orders {
                return Err("Orders with real money are switched off.".into());
            }
            if opts.max_value.is_none() {
                return Err("Set a limit per order first.".into());
            }
        }
        Ok(())
    }

    fn options(&self) -> Options {
        match self.opts.read() {
            Ok(o) => *o,
            Err(e) => *e.into_inner(),
        }
    }

    /// The user changed the limit or the switch. Counts from the next order on, also inside a grid.
    pub fn set_options(&self, max_value: Option<Decimal>, trading: bool) {
        let mut o = match self.opts.write() {
            Ok(o) => o,
            Err(e) => e.into_inner(),
        };
        o.max_value = max_value;
        o.trading = trading;
    }

    /// Waits for a running order, then lets nothing out any more.
    pub async fn close(&self) {
        self.stop.store(true, Ordering::SeqCst);
        let journal = self.journal.lock().await;
        self.closed.store(true, Ordering::SeqCst);
        journal.release();
    }

    /// The orders that were sent from here, newest first.
    pub async fn history(&self, count: usize) -> Vec<Entry> {
        let j = self.journal.lock().await;
        let mut all: Vec<Entry> = j.entries().cloned().collect();
        all.sort_by_key(|e| std::cmp::Reverse(e.at));
        all.truncate(count);
        all
    }

    /// The user's own limit. A grid counts as one order.
    pub(crate) fn within_limit(&self, value: Decimal, m: &Market) -> Result<(), String> {
        match self.options().max_value {
            Some(_) if !MONEY.contains(&m.quote.to_uppercase().as_str()) => Err(format!(
                "Your limit per order is an amount of money, but this market is priced in {}.",
                m.quote
            )),
            Some(max) if value > max => Err(format!(
                "Your limit per order is {} {}",
                max.normalize(),
                m.quote
            )),
            _ => Ok(()),
        }
    }

    /// Market, last price and account, for checking an order.
    pub(crate) async fn around(
        &self,
        key: &MarketKey,
    ) -> Result<(Market, Decimal, Snapshot), String> {
        let m = self.market(key).await?;
        let last = self.price_of(&m).await?;
        let acc = self.account(Some(&m)).await?;
        Ok((m, last, acc))
    }

    /// Checks an order against the exchange's rules, the account and the user's own limit. Sends nothing.
    pub async fn check(&self, ask: &Ask) -> Result<(Market, Order), String> {
        let (m, last, acc) = self.around(&ask.market).await?;
        let order = prepare(self.adapter.info(), &m, ask, last, &acc)?;
        if order.action == Action::Open {
            self.within_limit(worth(&order), &m)?;
        }
        Ok((m, order))
    }

    /// Places an order: checked, written down, sent once. An unclear answer is looked up, never sent again.
    pub async fn place(&self, ask: &Ask) -> Result<Submit, String> {
        self.may_send()?;
        // Held until the end, so there is never a second order while the first one is open.
        let mut journal = self.journal.lock().await;
        self.no_questions(&mut journal, &ask.market).await?;
        let (m, order) = self.check(ask).await?;
        self.send(&mut journal, &m, &order, None).await
    }

    /// An order with an unknown outcome blocks its market.
    pub(crate) async fn no_questions(
        &self,
        journal: &mut Journal,
        market: &MarketKey,
    ) -> Result<(), String> {
        for q in journal.open_questions() {
            if q.market == *market && !self.settle_one(journal, &q, &[0]).await? {
                return Err(format!("Not clear yet if this went through: {}", q.what));
            }
        }
        Ok(())
    }

    /// The only place where an order leaves.
    pub(crate) async fn send(
        &self,
        journal: &mut Journal,
        m: &Market,
        order: &Order,
        grid: Option<&str>,
    ) -> Result<Submit, String> {
        self.may_send()?;
        let call = self.adapter.place(order, m, self.stamp())?;
        let entry = |state| Entry {
            id: order.id.clone(),
            at: self.clock.now(),
            env: self.env,
            market: m.key(),
            what: describe(order, m),
            grid: grid.map(Into::into),
            state,
        };
        journal.write(entry(State::Sending))?;
        if let (Some(g), Ok(mut all)) = (grid, self.grids.lock()) {
            all.insert(order.id.clone(), g.into());
        }

        let result = match self.call(&call).await {
            Ok(v) => self.adapter.read_placed(&v),
            Err(Sent::No(reason)) => Submit::Rejected { reason },
            Err(Sent::Maybe(note)) => Submit::Unknown { note },
        };
        let saved = journal.write(entry(match &result {
            Submit::Accepted { venue_id } => State::Accepted {
                venue_id: venue_id.clone(),
            },
            Submit::Rejected { reason } => State::Rejected {
                reason: reason.clone(),
            },
            Submit::Unknown { note } => State::Unknown { note: note.clone() },
        }));
        // It was sent. "Not saved" would sound like "not sent". The first line stays, so the market is locked.
        if let Err(e) = saved {
            return Ok(Submit::Unknown { note: e });
        }
        if !matches!(result, Submit::Unknown { .. }) {
            return Ok(result);
        }
        self.settle_one(journal, &entry(State::Sending), &LOOKUPS)
            .await?;
        Ok(match journal.get(&order.id).map(|e| &e.state) {
            Some(State::Accepted { venue_id }) => Submit::Accepted {
                venue_id: venue_id.clone(),
            },
            Some(State::Rejected { reason }) => Submit::Rejected {
                reason: reason.clone(),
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
                        state: if f.dead {
                            State::Rejected {
                                reason: format!("{} did not take this order.", self.info().name),
                            }
                        } else {
                            State::Accepted {
                                venue_id: f.venue_id,
                            }
                        },
                        ..e.clone()
                    })?;
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    /// The same without asking the exchange. `None` while an order is on its way.
    pub fn questions_now(&self) -> Option<Vec<Entry>> {
        self.journal.try_lock().ok().map(|j| j.open_questions())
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
        // It can still arrive.
        if self.clock.now() - e.at < SETTLE {
            return Err("Wait a minute, it may still arrive.".into());
        }
        j.write(Entry {
            state: State::Dismissed,
            ..e
        })
    }
}

pub(crate) enum Sent {
    /// Certainly without effect.
    No(String),
    Maybe(String),
}
impl Sent {
    pub(crate) fn text(self) -> String {
        match self {
            Sent::No(s) | Sent::Maybe(s) => s,
        }
    }
}

pub(crate) fn describe(o: &Order, m: &Market) -> String {
    let side = match o.side() {
        Side::Buy => "Buy",
        Side::Sell => "Sell",
    };
    format!("{side} {} {}", o.qty.normalize(), m.base)
}

/// In the quote currency.
pub(crate) fn worth(o: &Order) -> Decimal {
    o.qty * o.kind.price().unwrap_or(o.last).max(o.last)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::{journal_path, FakeBitget, Mood, Now};
    use openwick_trade::{Kind, Size, Tif};

    #[tokio::test]
    async fn an_order_that_was_sent_but_not_saved_is_unclear_and_locks_the_market() {
        let net = FakeBitget::new(Mood::Ok);
        let mut journal = Journal::open(&journal_path()).unwrap();
        // Room for "sending", none for the answer.
        journal.room = Some(1);
        let c = Connection::new(
            Box::new(adapters::Bitget),
            Keys::new("key", "secret", "words"),
            Options {
                env: Env::Demo,
                max_value: None,
                live_orders: false,
                trading: true,
            },
            net.clone(),
            Arc::new(Now),
            journal,
        )
        .unwrap();
        let ask = Ask {
            market: MarketKey {
                symbol: "BTCUSDT".into(),
                product: Product::Linear,
            },
            dir: Dir::Long,
            action: Action::Open,
            size: Size::Base(Decimal::new(1, 1)),
            kind: Kind::Market,
            tif: Tif::Gtc,
            take_profit: None,
            stop_loss: None,
        };
        assert!(matches!(
            c.place(&ask).await.unwrap(),
            Submit::Unknown { .. }
        ));
        assert_eq!(c.questions_now().unwrap().len(), 1);
        assert!(c.place(&ask).await.is_err());
        assert_eq!(net.count("place-order"), 1);
    }
}
