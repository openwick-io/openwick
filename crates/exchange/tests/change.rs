//! Changing what is already there: orders, protection, leverage, grids. With exchanges that remember.
mod common;
use common::{journal_path, params, Now};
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
            return Some(*how);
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
            Some(Fail::Gone) => Ok(Value::Null),
            _ => (self.answer)(&mut b, r.method.name(), path, body),
        };
        let out = match fail {
            Some(Fail::Lost | Fail::Gone) => Err(SendError::Lost("timeout".into())),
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
            "market/tickers" => json!([{ "lastPrice": "50000" }]),
            "account/settings" => json!({ "holdMode": "one_way_mode", "symbolConfigList": [{
                "category": "USDT-FUTURES", "symbol": "BTCUSDT",
                "marginMode": b.leverage.1, "leverage": b.leverage.0,
            }]}),
            "account/assets" => json!({ "assets": [
                { "coin": "USDT", "balance": "10000", "available": "9000" } ]}),
            "account/set-leverage" => {
                b.leverage = (
                    v["leverage"].as_str().unwrap().into(),
                    v["marginMode"].as_str().unwrap().into(),
                );
                json!("success")
            }
            "position/current-position" => {
                json!({ "list": b.position.clone().into_iter().collect::<Vec<_>>() })
            }
            "trade/unfilled-orders" if spot => json!({ "list": [] }),
            "trade/unfilled-orders" => json!({ "list": b.orders }),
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
                    b.guards.clear();
                } else {
                    let long = o["side"] == "buy";
                    b.position = Some(position(if long { "long" } else { "short" }));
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
                let mut o = v;
                o["orderId"] = b.id().into();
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
                serde_json::from_str(include_str!("fixtures/binance_markets.json")).unwrap()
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
    Connection::new(
        a,
        Keys::new("key", "secret", "words"),
        Options {
            env: Env::Demo,
            max_value: max.map(d),
            live_orders: false,
        },
        net.clone(),
        Arc::new(Now),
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
        // The new one first, then the old one goes.
        assert_eq!(
            b.paths(),
            [
                "place-strategy-order",
                "place-strategy-order",
                "cancel-strategy-order"
            ]
        );
        assert_eq!(b.sent[0].1["reduceOnly"], "yes");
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
