//! Changing what is already there: orders, protection, leverage, grids. With exchanges that remember.
mod common;
use common::{journal_path, params, Later, Now};
use openwick_exchange::{adapters::*, *};
use openwick_trade::{Kind, Size, Tif, Total};
use rust_decimal::Decimal;
use serde_json::{json, Value};
use std::{collections::HashMap, path::Path, sync::Arc, sync::Mutex};

fn d(s: &str) -> Decimal {
    s.parse().unwrap()
}

#[derive(Clone, Copy, PartialEq)]
enum Fail {
    /// Clear no.
    No,
    /// Done, but the answer is lost.
    Lost,
    /// Not done, and the answer is lost.
    Gone,
    /// The same, but only once.
    Hiccup,
}

#[derive(Default)]
struct Books {
    orders: Vec<Value>,
    guards: Vec<Value>,
    position: Option<Value>,
    leverage: (String, String),
    next: u64,
    /// Path and how often it still works before it fails.
    fail: HashMap<&'static str, (usize, Fail)>,
    /// Fills just before a cancellation arrives.
    fill: Option<&'static str>,
    /// Leverage and mode, when both modes were used before.
    modes: Vec<(String, String)>,
    /// Other than 50,000.
    price: Option<&'static str>,
    /// The clock jumps when a position is closed.
    sleep: Option<Arc<Later>>,
    sent: Vec<(String, Value)>,
}

impl Books {
    fn id(&mut self) -> String {
        self.next += 1;
        self.next.to_string()
    }
    fn failing(&mut self, path: &str) -> Option<Fail> {
        let (left, how) = self.fail.iter_mut().find(|(p, _)| path.ends_with(**p))?.1;
        if *left == 0 {
            let how = *how;
            if matches!(how, Fail::Hiccup) {
                *left = usize::MAX;
            }
            return Some(how);
        }
        *left -= 1;
        None
    }
    fn paths(&self) -> Vec<&str> {
        self.sent
            .iter()
            .map(|(p, _)| p.rsplit('/').next().unwrap())
            .collect()
    }
}

struct Exchange {
    books: Mutex<Books>,
    answer: fn(&mut Books, &str, &str, Value) -> Result<Value, String>,
    /// Puts the answer in the exchange's envelope.
    wrap: fn(Result<Value, String>) -> (u16, Value),
}

impl Transport for Exchange {
    fn send(&self, r: Request) -> Sending<'_> {
        let mut b = self.books.lock().unwrap();
        let path = r.url.split_once(".com").unwrap().1;
        let (path, query) = path.split_once('?').unwrap_or((path, ""));
        let body = serde_json::from_str(&r.body).unwrap_or_else(|_| {
            let q = if r.body.is_empty() { query } else { &r.body };
            json!(params(q))
        });
        let write = r.method != Method::Get;
        let fail = write.then(|| b.failing(path)).flatten();
        if write {
            b.sent.push((path.into(), body.clone()));
        }
        let done = match fail {
            Some(Fail::No) => Err("no".into()),
            Some(Fail::Gone | Fail::Hiccup) => Ok(Value::Null),
            _ => (self.answer)(&mut b, r.method.name(), path, body),
        };
        let out = match fail {
            Some(Fail::Lost | Fail::Gone | Fail::Hiccup) => Err(SendError::Lost("timeout".into())),
            _ => {
                let (status, v) = (self.wrap)(done);
                Ok(Reply {
                    status,
                    body: v.to_string(),
                })
            }
        };
        Box::pin(std::future::ready(out))
    }
}

fn bitget() -> Arc<Exchange> {
    fn answer(b: &mut Books, _: &str, path: &str, v: Value) -> Result<Value, String> {
        let all: Vec<Value> =
            serde_json::from_str(include_str!("fixtures/bitget_markets.json")).unwrap();
        let spot = v["category"] == "SPOT";
        Ok(match path.trim_start_matches("/api/v3/") {
            "market/instruments" => all[usize::from(!spot)].clone(),
            "market/tickers" => json!([{ "lastPrice": b.price.unwrap_or("50000") }]),
            "account/settings" => {
                let one = |x: &(String, String)| {
                    json!({ "category": "USDT-FUTURES", "symbol": "BTCUSDT",
                    "marginMode": x.1, "leverage": x.0 })
                };
                // As seen at Bitget: one for cross and one for isolated, side by side.
                let one_only = b.modes.is_empty().then_some(&b.leverage);
                let all: Vec<_> = b.modes.iter().chain(one_only).map(one).collect();
                json!({ "holdMode": "one_way_mode", "symbolConfigList": all })
            }
            "account/assets" => json!({ "assets": [
                { "coin": "USDT", "balance": "10000", "available": "9000" } ]}),
            "account/set-leverage" => {
                b.leverage = (
                    v["leverage"].as_str().unwrap().into(),
                    v["marginMode"].as_str().unwrap().into(),
                );
                let new = b.leverage.clone();
                for x in b.modes.iter_mut().filter(|x| x.1 == new.1) {
                    *x = new.clone();
                }
                json!("success")
            }
            "position/current-position" => {
                json!({ "list": b.position.clone().into_iter().collect::<Vec<_>>() })
            }
            "trade/unfilled-orders" if spot => json!({ "list": [] }),
            // Never more than one page.
            "trade/unfilled-orders" => {
                json!({ "list": b.orders.iter().take(100).collect::<Vec<_>>() })
            }
            "trade/unfilled-strategy-orders" if spot => json!([]),
            "trade/unfilled-strategy-orders" => json!(b.guards),
            "trade/order-info" => {
                let o = b.orders.iter().find(|o| o["clientOid"] == v["clientOid"]);
                o.cloned().ok_or("Order does not exist")?
            }
            "trade/place-order" => {
                let mut o = v;
                o["orderId"] = b.id().into();
                if o["orderType"] == "limit" {
                    b.orders.push(o.clone());
                } else if o["reduceOnly"] == "yes" {
                    b.position = None;
                    if let Some(c) = &b.sleep {
                        c.0.fetch_add(3_600_000, std::sync::atomic::Ordering::SeqCst);
                    }
                    b.guards.clear();
                } else {
                    let long = o["side"] == "buy";
                    b.position = Some(position(if long { "long" } else { "short" }));
                    if o.get("stopLoss").is_some() {
                        // It stays when another one is sent.
                        let id = b.id();
                        b.guards.push(
                            json!({ "orderId": id, "category": "USDT-FUTURES", "symbol": "BTCUSDT",
                            "side": "sell", "stopLoss": o["stopLoss"], "came": true }),
                        );
                    }
                }
                o
            }
            "trade/modify-order" => {
                assert_eq!(v["autoCancel"], "no");
                let o = b.orders.iter_mut().find(|o| o["orderId"] == v["orderId"]);
                let o = o.ok_or("gone")?;
                o["price"] = v["price"].clone();
                o["qty"] = v["qty"].clone();
                o.clone()
            }
            "trade/cancel-order" => {
                b.orders.retain(|o| o["orderId"] != v["orderId"]);
                json!({})
            }
            "trade/place-strategy-order" => {
                // As seen at Bitget: one per position. Another one changes it and removes what is left out.
                let mut o = v;
                let old = b
                    .guards
                    .iter()
                    .position(|g| g["side"] == o["side"] && g["came"] != true);
                o["orderId"] = match old {
                    Some(i) => b.guards.remove(i)["orderId"].clone(),
                    None => b.id().into(),
                };
                b.guards.push(o.clone());
                o
            }
            "trade/cancel-strategy-order" => {
                b.guards.retain(|o| o["orderId"] != v["orderId"]);
                json!({})
            }
            other => panic!("unexpected request {other}"),
        })
    }
    exchange(answer, |r| match r {
        Ok(v) => (200, json!({ "code": "00000", "data": v })),
        Err(e) => (400, json!({ "code": "25202", "msg": e })),
    })
}

fn position(side: &str) -> Value {
    json!({ "symbol": "BTCUSDT", "posSide": side, "total": "0.2", "avgPrice": "48000",
        "markPrice": "50000", "leverage": "10", "marginMode": "isolated" })
}

fn exchange(
    answer: fn(&mut Books, &str, &str, Value) -> Result<Value, String>,
    wrap: fn(Result<Value, String>) -> (u16, Value),
) -> Arc<Exchange> {
    Arc::new(Exchange {
        books: Mutex::new(Books {
            leverage: ("10".into(), "isolated".into()),
            ..Books::default()
        }),
        answer,
        wrap,
    })
}

fn binance_wrap(r: Result<Value, String>) -> (u16, Value) {
    match r {
        Ok(v) => (200, v),
        Err(e) => (400, json!({ "code": -2010, "msg": e })),
    }
}

/// Spot: no way to change an order.
fn binance() -> Arc<Exchange> {
    fn answer(b: &mut Books, method: &str, path: &str, v: Value) -> Result<Value, String> {
        Ok(match (method, path) {
            (_, "/api/v3/exchangeInfo") => {
                let mut v: Value =
                    serde_json::from_str(include_str!("fixtures/binance_markets.json")).unwrap();
                let mut m = v["symbols"][0].clone();
                m["symbol"] = "BTCETH".into();
                m["quoteAsset"] = "ETH".into();
                v["symbols"].as_array_mut().unwrap().push(m);
                v
            }
            (_, "/api/v3/ticker/price") => json!({ "price": "50000" }),
            (_, "/api/v3/account") => json!({ "balances": [
                { "asset": "USDT", "free": "9000", "locked": "0" } ]}),
            (_, "/api/v3/openOrders") => json!(b.orders),
            ("DELETE", "/api/v3/order") => {
                let id = v["orderId"].as_str().unwrap().to_string();
                let i = b
                    .orders
                    .iter()
                    .position(|o| o["orderId"].as_u64() == id.parse().ok());
                let mut o = b.orders.remove(i.ok_or("Unknown order sent.")?);
                if let Some(f) = b.fill {
                    o["executedQty"] = f.into();
                }
                o["status"] = "CANCELED".into();
                o
            }
            ("POST", "/api/v3/order") => {
                let id = b.id().parse::<u64>().unwrap();
                b.orders.push(json!({
                    "orderId": id, "clientOrderId": v["newClientOrderId"], "symbol": v["symbol"],
                    "side": v["side"], "type": v["type"], "origQty": v["quantity"],
                    "executedQty": "0", "price": v["price"],
                }));
                json!({ "orderId": id })
            }
            ("GET", "/api/v3/order") => {
                let id = &v["origClientOrderId"];
                let o = b.orders.iter().find(|o| o["clientOrderId"] == *id);
                o.cloned().ok_or("Order does not exist.")?
            }
            other => panic!("unexpected request {other:?}"),
        })
    }
    exchange(answer, binance_wrap)
}

/// Futures: only one stop loss for the whole position may exist.
fn binance_futures() -> Arc<Exchange> {
    fn answer(b: &mut Books, method: &str, path: &str, v: Value) -> Result<Value, String> {
        Ok(match (method, path) {
            (_, "/fapi/v1/exchangeInfo") => {
                serde_json::from_str(include_str!("fixtures/binance_futures_markets.json")).unwrap()
            }
            (_, "/fapi/v1/ticker/price") => json!({ "price": "50000" }),
            (_, "/fapi/v1/positionSide/dual") => json!({ "dualSidePosition": false }),
            (_, "/fapi/v3/account") => json!({ "assets": [
                { "asset": "USDT", "walletBalance": "9000", "availableBalance": "9000" } ]}),
            (_, "/fapi/v3/positionRisk") => json!([{ "symbol": "BTCUSDT", "positionSide": "BOTH",
                "positionAmt": "0.2", "entryPrice": "48000" }]),
            (_, "/fapi/v1/symbolConfig") => json!([{ "symbol": "BTCUSDT",
                "marginType": b.leverage.1, "leverage": b.leverage.0 }]),
            (_, "/fapi/v1/openOrders") => json!([]),
            (_, "/fapi/v1/openAlgoOrders") => json!(b.guards),
            ("POST", "/fapi/v1/marginType") if b.leverage.1 == v["marginType"] => {
                return Err("No need to change margin type.".into())
            }
            ("POST", "/fapi/v1/marginType") => {
                b.leverage.1 = v["marginType"].as_str().unwrap().into();
                json!({ "code": 200 })
            }
            ("POST", "/fapi/v1/leverage") => {
                b.leverage.0 = v["leverage"].as_str().unwrap().into();
                json!({})
            }
            ("DELETE", "/fapi/v1/algoOrder") => {
                let id = v["algoId"].as_str().unwrap();
                b.guards.retain(|o| o["algoId"].as_u64() != id.parse().ok());
                json!({ "code": "200" })
            }
            ("POST", "/fapi/v1/algoOrder") => {
                assert!(v["quantity"].is_null() && v["reduceOnly"].is_null());
                if b.guards.iter().any(|o| o["orderType"] == v["type"]) {
                    return Err("one exists".into());
                }
                let id = b.id().parse::<u64>().unwrap();
                b.guards.push(json!({ "algoId": id, "symbol": v["symbol"], "side": v["side"],
                    "orderType": v["type"], "triggerPrice": v["triggerPrice"], "closePosition": true }));
                json!({ "algoId": id })
            }
            other => panic!("unexpected request {other:?}"),
        })
    }
    let e = exchange(answer, binance_wrap);
    e.books.lock().unwrap().leverage.1 = "ISOLATED".into();
    e
}

fn open(a: Box<dyn Adapter>, net: &Arc<Exchange>, path: &Path, max: Option<&str>) -> Connection {
    open_at(a, net, path, max, Arc::new(Now))
}
fn open_at(
    a: Box<dyn Adapter>,
    net: &Arc<Exchange>,
    path: &Path,
    max: Option<&str>,
    clock: Arc<dyn Clock>,
) -> Connection {
    Connection::new(
        a,
        Keys::new("key", "secret", "words"),
        Options {
            env: Env::Demo,
            max_value: max.map(d),
            live_orders: false,
            trading: true,
        },
        net.clone(),
        clock,
        Journal::open(path).unwrap(),
    )
    .unwrap()
}
async fn act(c: &Connection, cmd: Command) -> Result<Done, String> {
    let p = c.plan(&cmd).await?;
    c.run(p).await
}
fn market(product: Product) -> MarketKey {
    MarketKey {
        symbol: "BTCUSDT".into(),
        product,
    }
}
fn limit(product: Product, price: &str, qty: &str) -> Command {
    Command::Place {
        ask: Ask {
            market: market(product),
            dir: Dir::Long,
            action: Action::Open,
            size: Size::Base(d(qty)),
            kind: Kind::Limit { price: d(price) },
            tif: Tif::Gtc,
            take_profit: None,
            stop_loss: None,
        },
    }
}
/// The one from the request: short from 50k to 60k, 1,000 at 10x.
fn grid(count: u32) -> Command {
    Command::Grid {
        grid: GridAsk {
            market: market(Product::Linear),
            dir: Dir::Short,
            action: Action::Open,
            from: d("50100"),
            to: d("60000"),
            count,
            total: Total::Margin(d("1000")),
            skew: d("1"),
            tif: Tif::Gtc,
            take_profit: None,
            stop_loss: None,
        },
    }
}
fn amend(price: &str) -> Command {
    Command::Amend {
        id: "1".into(),
        price: Some(d(price)),
        qty: None,
    }
}
fn protect(tp: Option<&str>, sl: Option<&str>) -> Command {
    Command::Protect {
        symbol: "BTCUSDT".into(),
        dir: Dir::Long,
        take_profit: tp.map(d),
        stop_loss: sl.map(d),
    }
}
fn note(r: Done) -> String {
    match r {
        Done::Accepted { note } => note.unwrap_or_else(|| "ok".into()),
        Done::Rejected { reason } => format!("NO {reason}"),
        Done::Unknown { note } => format!("? {note}"),
    }
}

#[tokio::test]
async fn an_order_is_moved_and_the_account_has_the_last_word() {
    for (fail, want) in [
        (None, "ok"),
        // It worked, only the answer was lost.
        (Some(Fail::Lost), "ok"),
        (Some(Fail::Gone), "NO timeout"),
        (Some(Fail::No), "NO Not enough funds."),
    ] {
        let net = bitget();
        let c = open(Box::new(Bitget), &net, &journal_path(), None);
        act(&c, limit(Product::Linear, "45000", "0.1"))
            .await
            .unwrap();
        if let Some(f) = fail {
            let mut b = net.books.lock().unwrap();
            b.fail.insert("modify-order", (0, f));
        }
        assert_eq!(note(act(&c, amend("46000")).await.unwrap()), want);
        let o = &c.snapshot(None).await.unwrap().orders[0];
        let price = if want == "ok" { "46000" } else { "45000" };
        assert_eq!((o.price, o.qty), (Some(d(price)), d("0.1")));
        assert_eq!(net.books.lock().unwrap().paths().len(), 2);
    }
}

#[tokio::test]
async fn changes_follow_the_rules_too() {
    let net = bitget();
    let c = open(Box::new(Bitget), &net, &journal_path(), Some("5000"));
    act(&c, limit(Product::Linear, "45000", "0.1"))
        .await
        .unwrap();
    net.books.lock().unwrap().orders[0]["cumExecQty"] = "0.05".into();
    let err = |price: Option<&str>, qty: Option<&str>| {
        let cmd = Command::Amend {
            id: "1".into(),
            price: price.map(d),
            qty: qty.map(d),
        };
        let c = &c;
        async move { c.plan(&cmd).await.err().unwrap() }
    };
    assert_eq!(err(Some("45000.05"), None).await, "Price step is 0.1");
    assert_eq!(err(None, Some("0.05")).await, "0.05 BTC is filled already");
    assert_eq!(
        err(None, Some("0.2")).await,
        "Your limit per order is 5000 USDT"
    );
}

#[tokio::test]
async fn binance_spot_replaces_only_after_a_sure_cancellation() {
    let start = |fill, fail: Option<(&'static str, usize, Fail)>| async move {
        let net = binance();
        let c = open(Box::new(Binance), &net, &journal_path(), None);
        act(&c, limit(Product::Spot, "45000", "0.1")).await.unwrap();
        {
            let mut b = net.books.lock().unwrap();
            b.fill = fill;
            if let Some((p, n, f)) = fail {
                b.fail.insert(p, (n, f));
            }
        }
        let r = note(act(&c, amend("46000")).await.unwrap());
        let b = net.books.lock().unwrap();
        (r, b.orders.clone(), b.sent.len())
    };
    let (r, orders, _) = start(None, None).await;
    assert_eq!((r.as_str(), orders.len()), ("ok", 1));
    assert_eq!(
        (&orders[0]["price"], &orders[0]["origQty"]),
        (&json!("46000"), &json!("0.1"))
    );
    // Part of it filled on the way: only the rest is placed again.
    let (r, orders, _) = start(Some("0.04"), None).await;
    assert_eq!((r.as_str(), &orders[0]["origQty"]), ("ok", &json!("0.06")));
    let (r, orders, _) = start(Some("0.1"), None).await;
    assert!(r.contains("The rest is too small") && orders.is_empty());
    // Not clear whether it is cancelled: nothing new.
    let (r, _, sent) = start(None, Some(("order", 0, Fail::Lost))).await;
    assert!(r.starts_with("? Not clear") && sent == 2, "{r}");
    let (r, orders, _) = start(None, Some(("order", 1, Fail::No))).await;
    assert!(r.starts_with("NO The old order is cancelled. The new one was refused"));
    assert!(orders.is_empty());
}

#[tokio::test]
async fn a_grid_stops_at_the_first_problem() {
    let path = journal_path();
    let net = bitget();
    let c = open(Box::new(Bitget), &net, &path, None);
    let plan = c.plan(&grid(10)).await.unwrap();
    assert_eq!(plan.show.rungs.len(), 10);
    // 10,000 at 10x: never more than asked for.
    let (value, margin) = (plan.show.value.unwrap(), plan.show.margin.unwrap());
    assert!(value <= d("10000") && value > d("9950") && margin <= d("1000"));
    assert_eq!(c.run(plan).await.unwrap(), Done::Accepted { note: None });
    let s = c.snapshot(None).await.unwrap();
    let id = s.orders[0].grid.clone().unwrap();
    assert!(s.orders.len() == 10 && s.orders.iter().all(|o| o.grid.as_ref() == Some(&id)));
    // Still known after a restart, and cancelled together.
    drop(c);
    let c = open(Box::new(Bitget), &net, &path, None);
    act(&c, limit(Product::Linear, "45000", "0.1"))
        .await
        .unwrap();
    act(&c, Command::CancelGrid { grid: id }).await.unwrap();
    assert_eq!(c.snapshot(None).await.unwrap().orders.len(), 1);

    for (how, want, placed) in [
        (Fail::No, "3 of 10 orders placed. Not enough funds.", 3),
        (
            Fail::Gone,
            "? 3 of 10 orders placed. The next one is not clear: timeout",
            3,
        ),
        (Fail::Lost, "ok", 10),
    ] {
        let net = bitget();
        let c = open(Box::new(Bitget), &net, &journal_path(), None);
        net.books
            .lock()
            .unwrap()
            .fail
            .insert("place-order", (3, how));
        assert_eq!(note(act(&c, grid(10)).await.unwrap()), want);
        assert_eq!(net.books.lock().unwrap().orders.len(), placed);
        // The unclear one blocks the market.
        assert_eq!(act(&c, amend("51000")).await.is_err(), how == Fail::Gone);
    }
}

#[tokio::test]
async fn a_grid_is_checked_before_the_first_order() {
    let net = bitget();
    let c = open(Box::new(Bitget), &net, &journal_path(), Some("9000"));
    let why = |cmd| {
        let c = &c;
        async move { c.plan(&cmd).await.err().unwrap() }
    };
    // The limit counts for all of them together.
    assert_eq!(why(grid(10)).await, "Your limit per order is 9000 USDT");
    let c2 = open(Box::new(Bitget), &net, &journal_path(), None);
    let Command::Grid { mut grid } = grid(10) else {
        panic!()
    };
    grid.total = Total::Margin(d("9500"));
    let e = c2.plan(&Command::Grid { grid }).await.err().unwrap();
    assert_eq!(e, "You have 9000 USDT free");
    assert!(net.books.lock().unwrap().sent.is_empty());
}

#[tokio::test]
async fn bitget_protection_never_has_a_gap() {
    let net = bitget();
    net.books.lock().unwrap().position = Some(position("long"));
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    let set = |tp, sl| {
        let c = &c;
        async move { note(act(c, protect(tp, sl)).await.unwrap()) }
    };
    assert_eq!(set(Some("60000"), Some("45000")).await, "ok");
    assert_eq!(set(Some("60000"), Some("46000")).await, "ok");
    {
        let b = net.books.lock().unwrap();
        assert_eq!(b.guards.len(), 1);
        // Nothing is cancelled: that would take the new one away.
        assert_eq!(b.paths(), ["place-strategy-order"; 2]);
        assert_eq!(b.sent[0].1["reduceOnly"], "yes");
        assert_eq!(b.sent[0].1["posSide"], "long");
    }
    // Refused: the old one is untouched.
    net.books
        .lock()
        .unwrap()
        .fail
        .insert("place-strategy-order", (0, Fail::No));
    assert_eq!(
        set(Some("60000"), Some("47000")).await,
        "NO Not enough funds."
    );
    let p = &c.snapshot(None).await.unwrap().positions[0];
    assert_eq!(
        (p.take_profit, p.stop_loss),
        (Some(d("60000")), Some(d("46000")))
    );
    net.books.lock().unwrap().fail.clear();
    assert_eq!(set(None, Some("46000")).await, "ok");
    let p = &c.snapshot(None).await.unwrap().positions[0];
    assert_eq!((p.take_profit, p.stop_loss), (None, Some(d("46000"))));
    assert_eq!(set(None, None).await, "ok");
    assert!(net.books.lock().unwrap().guards.is_empty());

    let e = c.plan(&protect(Some("49000"), None)).await.err().unwrap();
    assert_eq!(e, "Take profit must be above the price");
}

#[tokio::test]
async fn binance_futures_protection_comes_back_when_the_new_one_is_refused() {
    let run = |fail: Option<(usize, Fail)>| async move {
        let net = binance_futures();
        let c = open(Box::new(BinanceFutures), &net, &journal_path(), None);
        let r = act(&c, protect(Some("60000"), Some("45000"))).await;
        assert_eq!(note(r.unwrap()), "ok");
        if let Some((n, f)) = fail {
            let mut b = net.books.lock().unwrap();
            b.fail.insert("algoOrder", (n, f));
        }
        let r = note(
            act(&c, protect(Some("60000"), Some("46000")))
                .await
                .unwrap(),
        );
        let p = c.snapshot(None).await.unwrap().positions[0].clone();
        assert_eq!(p.take_profit, Some(d("60000")));
        (r, p.stop_loss)
    };
    assert_eq!(run(None).await, ("ok".into(), Some(d("46000"))));
    // The cancellation itself is refused.
    let (r, sl) = run(Some((0, Fail::No))).await;
    assert!(r.starts_with("NO ") && sl == Some(d("45000")));
    // Cancelled, then the connection breaks for a moment: the new one is sent again.
    assert_eq!(
        run(Some((1, Fail::Hiccup))).await,
        ("ok".into(), Some(d("46000")))
    );
    // Cancelled, then everything fails: said loudly.
    let (r, sl) = run(Some((1, Fail::No))).await;
    assert!(r.contains("This position has no stop loss now."), "{r}");
    assert_eq!(sl, None);
}

#[tokio::test]
async fn leverage_is_set_and_read_back() {
    let cmd = |x: &str, margin| Command::Leverage {
        symbol: "BTCUSDT".into(),
        leverage: d(x),
        margin,
    };
    let net = binance_futures();
    let c = open(Box::new(BinanceFutures), &net, &journal_path(), None);
    assert_eq!(
        note(act(&c, cmd("20", Margin::Isolated)).await.unwrap()),
        "ok"
    );
    assert_eq!(net.books.lock().unwrap().paths(), ["leverage"]);
    assert_eq!(note(act(&c, cmd("5", Margin::Cross)).await.unwrap()), "ok");
    net.books
        .lock()
        .unwrap()
        .fail
        .insert("leverage", (0, Fail::Gone));
    assert_eq!(
        note(act(&c, cmd("50", Margin::Cross)).await.unwrap()),
        "NO timeout"
    );

    let net = bitget();
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    assert_eq!(note(act(&c, cmd("3", Margin::Cross)).await.unwrap()), "ok");
    assert_eq!(net.books.lock().unwrap().sent[0].1["marginMode"], "crossed");
    assert!(c.plan(&cmd("500", Margin::Cross)).await.is_err());
}

#[tokio::test]
async fn reversing_opens_only_after_the_old_position_is_gone() {
    let cmd = || Command::Reverse {
        symbol: "BTCUSDT".into(),
        dir: Dir::Long,
    };
    let net = bitget();
    net.books.lock().unwrap().position = Some(position("long"));
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    assert_eq!(note(act(&c, cmd()).await.unwrap()), "ok");
    assert_eq!(c.snapshot(None).await.unwrap().positions[0].dir, Dir::Short);
    // Not clear whether it is closed: nothing is opened.
    let net = bitget();
    {
        let mut b = net.books.lock().unwrap();
        b.position = Some(position("long"));
        b.fail.insert("place-order", (0, Fail::Gone));
    }
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    assert!(note(act(&c, cmd()).await.unwrap()).starts_with("? "));
    assert_eq!(net.books.lock().unwrap().sent.len(), 1);
}

#[tokio::test]
async fn cancel_all_leaves_the_protection_alone() {
    let net = bitget();
    net.books.lock().unwrap().position = Some(position("long"));
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    act(&c, protect(None, Some("45000"))).await.unwrap();
    act(&c, limit(Product::Linear, "45000", "0.1"))
        .await
        .unwrap();
    net.books
        .lock()
        .unwrap()
        .fail
        .insert("cancel-order", (0, Fail::Lost));
    // The answer is lost, but the order is gone.
    assert_eq!(note(act(&c, Command::CancelAll).await.unwrap()), "ok");
    let s = c.snapshot(None).await.unwrap();
    assert_eq!(
        (s.orders.len(), s.positions[0].stop_loss),
        (1, Some(d("45000")))
    );
    let id = s.orders[0].venue_id.clone();
    let p = c.plan(&Command::Cancel { id }).await.unwrap();
    assert_eq!(p.show.weight, Weight::Order);
}

#[test]
fn each_exchange_gets_the_change_it_documents() {
    let at = Stamp {
        ms: 1_616_492_376_594,
        nonce: 1,
    };
    let m = |product| Market {
        symbol: "BTCUSDT".into(),
        product,
        base: "BTC".into(),
        quote: "USDT".into(),
        tick: d("0.1"),
        contract: d("1"),
        step: d("0.0001"),
        min_qty: d("0.0001"),
        max_qty: None,
        max_market_qty: None,
        min_value: d("5"),
        max_leverage: None,
        open: true,
    };
    let mut o = OpenOrder {
        venue_id: "77".into(),
        client_id: None,
        market: market(Product::Linear),
        side: openwick_trade::Side::Sell,
        qty: d("0.1"),
        filled: d("0"),
        price: Some(d("50000")),
        take_profit: Some(d("40000")),
        stop_loss: None,
        reduce: true,
        trigger: false,
        plain: true,
        post: true,
        whole: false,
        grid: None,
    };
    let send = |a: &dyn Adapter, o: &OpenOrder| {
        let c = a
            .amend(o, d("0.2"), d("51000"), &m(o.market.product), at)
            .unwrap();
        let v = c.json.clone().unwrap_or(json!(params(&encode(&c.params))));
        (c.method, v)
    };
    let (_, k) = send(&KrakenFutures, &o);
    assert_eq!(
        (&k["qtyMode"], &k["size"]),
        (&json!("ABSOLUTE"), &json!("0.2"))
    );
    let (method, b) = send(&BinanceFutures, &o);
    assert_eq!(method, Method::Put);
    assert_eq!(
        b,
        json!({ "symbol": "BTCUSDT", "orderId": "77", "side": "SELL", "quantity": "0.2",
            "price": "51000", "reduceOnly": "true" })
    );
    assert_eq!(send(&Kraken, &o).1["post_only"], "true");
    // Its own take profit goes along at Bitunix.
    assert_eq!(send(&Bitunix, &o).1["tpPrice"], "40000");
    o.filled = d("0.01");
    assert!(Bitunix
        .amend(&o, d("0.2"), d("51000"), &m(Product::Linear), at)
        .is_err());

    // Kraken would otherwise turn cross into isolated.
    let lev = |a: &dyn Adapter, now: Option<&Setting>| {
        let m = m(Product::Linear);
        a.set_leverage(&m, (d("5"), Margin::Cross), now, false)
    };
    let c = &lev(&KrakenFutures, None).unwrap()[0];
    let p = params(&encode(&c.params));
    assert_eq!(
        (p["maxLeverage"].as_str(), p["marginMode"].as_str()),
        ("5", "cross")
    );
    // One mode for the whole account at Bybit.
    assert!(lev(&Bybit, None).is_err());

    let pos = |dir| Position {
        venue_id: Some("555".into()),
        symbol: "BTCUSDT".into(),
        dir,
        qty: d("0.1"),
        entry: d("48000"),
        mark: None,
        pnl: None,
        leverage: None,
        margin: Some(Margin::Cross),
        liquidation: None,
        take_profit: None,
        stop_loss: None,
    };
    let guard = |a: &dyn Adapter, dir, hedge, sl: Option<&str>, have: &[OpenOrder]| {
        a.protect(&Protect {
            market: &m(Product::Linear),
            position: &pos(dir),
            hedge,
            take_profit: None,
            stop_loss: sl.map(d),
            have,
            id: "x",
        })
    };
    let b = guard(&Bybit, Dir::Short, true, Some("52000"), &[]).unwrap();
    let b = b[0].json.clone().unwrap();
    assert_eq!(
        (&b["positionIdx"], &b["takeProfit"]),
        (&json!(2), &json!("0"))
    );
    let b = guard(&BinanceFutures, Dir::Short, true, Some("52000"), &[]).unwrap();
    let b = params(&encode(&b[0].params));
    assert_eq!(
        (b["side"].as_str(), b["positionSide"].as_str()),
        ("BUY", "SHORT")
    );
    let b = guard(&Bitunix, Dir::Long, false, Some("45000"), &[]).unwrap();
    assert!(
        b[0].path.ends_with("place_order") && b[0].json.clone().unwrap()["positionId"] == "555"
    );
    // Removing one of two is not documented there.
    assert!(guard(&Bitunix, Dir::Long, false, Some("45000"), &[o.clone()]).is_err());
}

#[test]
fn only_as_maker_is_said_the_way_each_exchange_wants_it() {
    let o = |a: &dyn Adapter, product| {
        let m = Market {
            symbol: "X".into(),
            product,
            base: "BTC".into(),
            quote: "USDT".into(),
            tick: d("0.1"),
            contract: d("1"),
            step: d("0.0001"),
            min_qty: d("0"),
            max_qty: None,
            max_market_qty: None,
            min_value: d("0"),
            max_leverage: None,
            open: true,
        };
        let o = Order {
            id: "a".into(),
            dir: Dir::Long,
            action: Action::Open,
            qty: d("1"),
            units: d("1"),
            kind: Kind::Limit { price: d("10") },
            tif: Tif::Post,
            take_profit: None,
            stop_loss: None,
            last: d("11"),
            hedge: false,
            margin: Some(Margin::Cross),
            position: None,
        };
        let c = a.place(&o, &m, Stamp { ms: 1, nonce: 1 }).unwrap();
        c.json.clone().unwrap_or(json!(params(&encode(&c.params))))
    };
    let (spot, fut) = (Product::Spot, Product::Linear);
    assert_eq!(o(&Bitget, fut)["timeInForce"], "post_only");
    assert_eq!(o(&Bybit, fut)["timeInForce"], "PostOnly");
    assert_eq!(o(&BinanceFutures, fut)["timeInForce"], "GTX");
    assert_eq!(o(&Bitunix, fut)["effect"], "POST_ONLY");
    assert_eq!(o(&KrakenFutures, fut)["orderType"], "post");
    assert_eq!(o(&Kraken, spot)["oflags"], "post");
    let b = o(&Binance, spot);
    assert_eq!(
        (&b["type"], &b["timeInForce"]),
        (&json!("LIMIT_MAKER"), &Value::Null)
    );
}

// ---------------------------------------------------------------- found in the security review, 2026-12

#[tokio::test]
async fn a_move_that_is_as_good_as_a_new_order_asks_like_one() {
    let net = bitget();
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    act(&c, limit(Product::Linear, "49000", "0.1"))
        .await
        .unwrap();
    let id = net.books.lock().unwrap().orders[0]["orderId"]
        .as_str()
        .unwrap()
        .to_string();
    for (price, qty, want) in [
        ("49100", "0.1", Weight::Move),
        ("49100", "0.05", Weight::Move),
        // Bigger, at once, far away.
        ("49000", "0.2", Weight::Order),
        ("50000", "0.1", Weight::Order),
        ("40000", "0.1", Weight::Order),
    ] {
        let cmd = Command::Amend {
            id: id.clone(),
            price: Some(d(price)),
            qty: Some(d(qty)),
        };
        assert_eq!(
            c.plan(&cmd).await.unwrap().show.weight,
            want,
            "{price} {qty}"
        );
    }
}

#[tokio::test]
async fn protection_only_gets_weaker_after_a_question() {
    let net = bitget();
    net.books.lock().unwrap().position = Some(position("long"));
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    let weight = |tp, sl| {
        let c = &c;
        async move { c.plan(&protect(tp, sl)).await.unwrap().show.weight }
    };
    assert_eq!(weight(None, Some("45000")).await, Weight::Move);
    act(&c, protect(Some("60000"), Some("45000")))
        .await
        .unwrap();
    assert_eq!(weight(Some("60000"), Some("46000")).await, Weight::Move);
    assert_eq!(weight(Some("61000"), Some("45000")).await, Weight::Move);
    // Useless, gone, or so close that it closes the position now.
    assert_eq!(weight(Some("60000"), Some("0.1")).await, Weight::Order);
    assert_eq!(weight(Some("60000"), None).await, Weight::Order);
    assert_eq!(weight(None, Some("45000")).await, Weight::Order);
    assert_eq!(weight(Some("60000"), Some("49900")).await, Weight::Order);
    assert_eq!(weight(Some("50100"), Some("45000")).await, Weight::Order);
}

#[tokio::test]
async fn a_stop_loss_on_spot_is_not_just_an_order() {
    let net = binance();
    let c = open(Box::new(Binance), &net, &journal_path(), None);
    act(&c, limit(Product::Spot, "45000", "0.1")).await.unwrap();
    net.books.lock().unwrap().orders.push(json!({
        "orderId": 99, "clientOrderId": "x", "symbol": "BTCUSDT", "side": "SELL", "type": "STOP_LOSS_LIMIT",
        "origQty": "1", "executedQty": "0", "price": "44000", "stopPrice": "44500",
    }));
    assert_eq!(note(act(&c, Command::CancelAll).await.unwrap()), "ok");
    let s = c.snapshot(None).await.unwrap();
    assert_eq!((s.orders.len(), s.orders[0].venue_id.as_str()), (1, "99"));
    let p = c.plan(&Command::Cancel { id: "99".into() }).await.unwrap();
    assert_eq!(p.show.weight, Weight::Order);
    assert_eq!(p.show.warnings, ["This removes a stop loss."]);
}

#[tokio::test]
async fn cancel_all_also_catches_a_grid_that_is_being_placed() {
    // Before the first order, in the middle, and at the end.
    for after in [0, 1, 7, 38] {
        let net = bitget();
        let clock = Arc::new(Later::default());
        let c = open_at(Box::new(Bitget), &net, &journal_path(), None, clock);
        let plan = c.plan(&grid(40)).await.unwrap();
        let placing = c.run(plan);
        let cancel = async {
            while net.books.lock().unwrap().orders.len() < after {
                tokio::task::yield_now().await;
            }
            act(&c, Command::CancelAll).await
        };
        let (_, done) = tokio::join!(placing, cancel);
        assert_eq!(note(done.unwrap()), "ok", "{after}");
        assert!(net.books.lock().unwrap().orders.is_empty(), "{after}");
    }
}

#[tokio::test]
async fn cancel_all_goes_on_until_nothing_is_left() {
    let net = bitget();
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    act(&c, grid(100)).await.unwrap();
    act(&c, grid(60)).await.unwrap();
    // The exchange only shows a hundred of them.
    assert_eq!(c.snapshot(None).await.unwrap().orders.len(), 100);
    assert_eq!(note(act(&c, Command::CancelAll).await.unwrap()), "ok");
    assert!(net.books.lock().unwrap().orders.is_empty());

    // And never says it is done when it is not.
    act(&c, grid(3)).await.unwrap();
    net.books
        .lock()
        .unwrap()
        .fail
        .insert("cancel-order", (1, Fail::No));
    let n = note(act(&c, Command::CancelAll).await.unwrap());
    assert!(n.starts_with("NO 2 orders are still open."), "{n}");
}

#[tokio::test]
async fn nothing_leaves_late_or_under_old_settings() {
    let net = bitget();
    let clock = Arc::new(Later::default());
    let c = open_at(
        Box::new(Bitget),
        &net,
        &journal_path(),
        Some("100000"),
        clock.clone(),
    );
    // Waits behind something that takes longer than a plan may be old.
    let (first, second) = (
        c.plan(&grid(100)).await.unwrap(),
        c.plan(&limit(Product::Linear, "49000", "0.1"))
            .await
            .unwrap(),
    );
    let slow = async {
        while net.books.lock().unwrap().orders.is_empty() {
            tokio::task::yield_now().await;
        }
        clock.wait(std::time::Duration::from_secs(61)).await;
    };
    let (a, b, ()) = tokio::join!(c.run(first), c.run(second), slow);
    assert!(a.is_ok());
    assert_eq!(b.unwrap_err(), "This took too long. Try again.");

    // The limit was lowered, then trading switched off.
    let p = c
        .plan(&limit(Product::Linear, "49000", "0.1"))
        .await
        .unwrap();
    c.set_options(Some(d("10")), true);
    assert!(c
        .run(p)
        .await
        .unwrap_err()
        .starts_with("Your limit per order"));
    c.set_options(Some(d("100000")), true);
    let p = c.plan(&grid(50)).await.unwrap();
    let before = net.books.lock().unwrap().orders.len();
    let off = async {
        while net.books.lock().unwrap().orders.len() < before + 5 {
            tokio::task::yield_now().await;
        }
        c.set_options(Some(d("100000")), false);
    };
    let (a, ()) = tokio::join!(c.run(p), off);
    assert!(note(a.unwrap()).contains("Turn on trading"));
    assert!(net.books.lock().unwrap().orders.len() < before + 8);
}

#[tokio::test]
async fn a_limit_is_an_amount_of_money() {
    let net = binance();
    let c = open(Box::new(Binance), &net, &journal_path(), Some("6000"));
    assert!(c.plan(&limit(Product::Spot, "45000", "0.1")).await.is_ok());
    let Command::Place { mut ask } = limit(Product::Spot, "45000", "0.1") else {
        unreachable!()
    };
    ask.market.symbol = "BTCETH".into();
    let e = c.plan(&Command::Place { ask }).await.err().unwrap();
    assert!(e.contains("priced in ETH"), "{e}");
}

#[tokio::test]
async fn an_account_cannot_be_used_by_two_at_once() {
    let (net, path) = (bitget(), journal_path());
    let c = open(Box::new(Bitget), &net, &path, None);
    assert!(Journal::open(&path)
        .err()
        .unwrap()
        .contains("another Openwick"));
    // Replacing the key lets go of it, also while something old is still around.
    c.close().await;
    assert!(Journal::open(&path).is_ok());
}

#[tokio::test]
async fn a_question_says_exactly_what_will_happen() {
    let net = bitget();
    net.books.lock().unwrap().position = Some(position("short"));
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    let Command::Place { mut ask } = limit(Product::Linear, "49000", "0.1") else {
        unreachable!()
    };
    // Opening against a position.
    let p = c.plan(&Command::Place { ask: ask.clone() }).await.unwrap();
    assert!(p.show.lines.contains(&("Market", "BTCUSDT Futures".into())));
    assert!(p
        .show
        .warnings
        .iter()
        .any(|w| w == "You are short 0.2 BTC. This closes that first."));
    (ask.dir, ask.action) = (Dir::Short, Action::Reduce);
    let p = c.plan(&Command::Place { ask }).await.unwrap();
    assert_eq!(p.show.title, "Close short 0.1 BTC");
}

#[tokio::test]
async fn a_closing_grid_is_cancelled_completely() {
    let net = bitget();
    net.books.lock().unwrap().position = Some(position("short"));
    let clock = Arc::new(Later::default());
    let c = open_at(Box::new(Bitget), &net, &journal_path(), None, clock);
    let Command::Grid { grid: mut g } = grid(20) else {
        unreachable!()
    };
    (g.action, g.from, g.to) = (Action::Reduce, d("40000"), d("49000"));
    g.total = Total::Base(d("0.2"));
    let plan = c.plan(&Command::Grid { grid: g }).await.unwrap();
    // The plan only knows the first orders; the rest is placed while the question is open.
    let cancel = async {
        while net.books.lock().unwrap().orders.len() < 3 {
            tokio::task::yield_now().await;
        }
        let s = c.snapshot(None).await.unwrap();
        let id = s.orders[0].grid.clone().unwrap();
        let p = c.plan(&Command::CancelGrid { grid: id }).await.unwrap();
        while net.books.lock().unwrap().orders.len() < 12 {
            tokio::task::yield_now().await;
        }
        c.run(p).await
    };
    let (_, done) = tokio::join!(c.run(plan), cancel);
    assert_eq!(note(done.unwrap()), "ok");
    assert!(net.books.lock().unwrap().orders.is_empty());
}

#[tokio::test]
async fn a_market_order_is_not_sent_at_another_price_than_shown() {
    let net = bitget();
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    let Command::Place { mut ask } = limit(Product::Linear, "49000", "0.1") else {
        unreachable!()
    };
    ask.kind = Kind::Market;
    let cmd = Command::Place { ask };
    let p = c.plan(&cmd).await.unwrap();
    net.books.lock().unwrap().price = Some("50600");
    assert_eq!(
        c.run(p).await.unwrap_err(),
        "The price moved from 50000 to 50600. Try again."
    );
    assert!(net.books.lock().unwrap().sent.is_empty());
    net.books.lock().unwrap().price = Some("50000");
    let p = c.plan(&cmd).await.unwrap();
    net.books.lock().unwrap().price = Some("50400");
    assert_eq!(note(c.run(p).await.unwrap()), "ok");
}

#[tokio::test]
async fn reversing_does_not_open_after_the_computer_slept() {
    let net = bitget();
    let clock = Arc::new(Later::default());
    {
        let mut b = net.books.lock().unwrap();
        b.position = Some(position("long"));
        b.sleep = Some(clock.clone());
    }
    let c = open_at(Box::new(Bitget), &net, &journal_path(), None, clock);
    let cmd = Command::Reverse {
        symbol: "BTCUSDT".into(),
        dir: Dir::Long,
    };
    assert_eq!(
        note(act(&c, cmd).await.unwrap()),
        "NO The position is closed. That took too long, so no new one was opened."
    );
    assert_eq!(net.books.lock().unwrap().sent.len(), 1);
}

#[tokio::test]
async fn a_stop_loss_that_came_with_the_order_goes_when_the_new_one_is_there() {
    let net = bitget();
    let c = open(Box::new(Bitget), &net, &journal_path(), None);
    let Command::Place { mut ask } = limit(Product::Linear, "49000", "0.1") else {
        unreachable!()
    };
    ask.kind = Kind::Market;
    ask.stop_loss = Some(d("45000"));
    assert_eq!(note(act(&c, Command::Place { ask }).await.unwrap()), "ok");
    for sl in ["46000", "44000"] {
        let r = act(&c, protect(None, Some(sl))).await;
        assert_eq!(note(r.unwrap()), "ok");
        let b = net.books.lock().unwrap();
        assert_eq!((b.guards.len(), &b.guards[0]["stopLoss"]), (1, &json!(sl)));
    }
    assert_eq!(
        net.books.lock().unwrap().paths()[1..],
        [
            "place-strategy-order",
            "cancel-strategy-order",
            "place-strategy-order"
        ]
    );
}

#[tokio::test]
async fn cross_and_isolated_are_never_mixed_up() {
    let net = bitget();
    net.books.lock().unwrap().modes = vec![
        ("10".into(), "crossed".into()),
        ("5".into(), "isolated".into()),
    ];
    let path = journal_path();
    let mode =
        |net: &Exchange| net.books.lock().unwrap().sent.last().unwrap().1["marginMode"].clone();
    let order = || limit(Product::Linear, "49000", "0.1");
    let set = |x: &str, margin| Command::Leverage {
        symbol: "BTCUSDT".into(),
        leverage: d(x),
        margin,
    };
    let c = open(Box::new(Bitget), &net, &path, None);
    // Both are there and nobody chose: not guessed.
    assert_eq!(
        c.plan(&order()).await.err().unwrap(),
        "Choose cross or isolated for this market first."
    );
    for (x, margin, word) in [
        ("5", Margin::Isolated, "isolated"),
        ("10", Margin::Cross, "crossed"),
        ("7", Margin::Isolated, "isolated"),
    ] {
        assert_eq!(note(act(&c, set(x, margin)).await.unwrap()), "ok");
        assert_eq!(note(act(&c, order()).await.unwrap()), "ok");
        assert_eq!(mode(&net), word);
        let s = c.snapshot(None).await.unwrap().settings;
        assert_eq!(
            (s.len(), s[0].leverage, s[0].margin),
            (1, Some(d(x)), Some(margin))
        );
    }
    // A change that is refused does not change the choice.
    net.books
        .lock()
        .unwrap()
        .fail
        .insert("set-leverage", (0, Fail::No));
    assert_ne!(note(act(&c, set("20", Margin::Cross)).await.unwrap()), "ok");
    drop(c);
    // Remembered after a restart.
    let c = open(Box::new(Bitget), &net, &path, None);
    assert_eq!(note(act(&c, order()).await.unwrap()), "ok");
    assert_eq!(mode(&net), "isolated");
}
