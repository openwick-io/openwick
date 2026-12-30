//! What each exchange is sent, and how its answers are read.
mod common;
use common::params;
use openwick_exchange::{adapters::*, *};
use openwick_trade::{Kind, Side, Tif};
use rust_decimal::Decimal;
use serde_json::{json, Value};

const AT: Stamp = Stamp {
    ms: 1_616_492_376_594,
    nonce: 1_616_492_376_594,
};

fn d(s: &str) -> Decimal {
    s.parse().unwrap()
}
fn fixture(id: &str) -> Vec<Value> {
    let one = |s: &str| vec![serde_json::from_str(s).unwrap()];
    match id {
        "bitget" => serde_json::from_str(include_str!("fixtures/bitget_markets.json")).unwrap(),
        "binance" => one(include_str!("fixtures/binance_markets.json")),
        "binance-futures" => one(include_str!("fixtures/binance_futures_markets.json")),
        "bybit" => serde_json::from_str(include_str!("fixtures/bybit_markets.json")).unwrap(),
        "bitunix" => one(include_str!("fixtures/bitunix_markets.json")),
        "kraken" => one(include_str!("fixtures/kraken_markets.json")),
        "kraken-futures" => one(include_str!("fixtures/kraken_futures_markets.json")),
        _ => panic!("Add the recorded markets of {id}."),
    }
}
fn btc(a: &dyn Adapter, product: Product) -> Market {
    let all = a.read_markets(&fixture(a.info().id));
    all.into_iter()
        .find(|m| m.base == "BTC" && m.product == product)
        .unwrap()
}
fn order(dir: Dir, action: Action, hedge: bool) -> Order {
    Order {
        id: "0123456789abcdef0123456789abcdef".into(),
        dir,
        action,
        qty: d("0.1"),
        units: d("0.1"),
        kind: Kind::Market,
        tif: Tif::Gtc,
        take_profit: None,
        stop_loss: None,
        last: d("50000"),
        hedge,
        margin: Some(Margin::Isolated),
        position: Some("555".into()),
    }
}
const ALL: [(Dir, Action, Side); 4] = [
    (Dir::Long, Action::Open, Side::Buy),
    (Dir::Short, Action::Open, Side::Sell),
    (Dir::Long, Action::Reduce, Side::Sell),
    (Dir::Short, Action::Reduce, Side::Buy),
];

/// Rules for every exchange, present and future.
#[test]
fn every_adapter_keeps_the_common_rules() {
    let secret = "c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0"; // base64, as some want it
    let keys = Keys::new(" my-key ", secret, "my-words");
    let mut ids = std::collections::HashSet::new();
    for a in all() {
        let info = a.info();
        assert!(ids.insert(info.id), "{} twice", info.id);
        assert!(by_id(info.id).is_some());

        let markets = a.read_markets(&fixture(info.id));
        assert!(!markets.is_empty(), "{}", info.id);
        for m in &markets {
            assert!(m.tick > Decimal::ZERO && m.step > Decimal::ZERO && m.contract > Decimal::ZERO);
            assert!(m.open && !m.base.is_empty() && !m.quote.is_empty());
            assert_eq!(
                m.to_units(m.to_base(m.step)),
                m.step,
                "{} {}",
                info.id,
                m.symbol
            );
        }
        assert_eq!(
            markets.iter().any(|m| m.product == Product::Spot),
            info.spot
        );
        assert_eq!(
            markets.iter().any(|m| m.product == Product::Linear),
            info.futures
        );

        // Nothing unreadable may look like a "no".
        for body in [
            "",
            "null",
            "{}",
            "[]",
            "<html>",
            r#"{"code":"1","error":["EService:Busy"]}"#,
        ] {
            for status in [200, 400, 500, 503] {
                let r = a.open(status, body);
                let calm = match r {
                    Err(Fault::Unclear(_)) => true,
                    // An empty list can be a good answer, but never one that confirms an order.
                    Ok(v) => status == 200 && matches!(a.read_placed(&v), Submit::Unknown { .. }),
                    Err(Fault::Refused(_)) => false,
                };
                assert!(calm, "{} {status} {body}", info.id);
            }
        }
        // An unreadable account is an error, never an empty account.
        let blank = vec![json!({}); a.account(markets.first()).len()];
        assert!(a.read_account(&blank, &markets).is_err(), "{}", info.id);
        assert!(matches!(a.read_placed(&json!({})), Submit::Unknown { .. }));

        for m in &markets {
            let o = order(Dir::Long, Action::Open, false);
            let place = a.place(&o, m, AT).unwrap();
            let mut calls = a.account(markets.first());
            calls.extend(a.find(&o.id, m));
            calls.extend(a.rights());
            calls.push(place.clone());
            for env in [Env::Demo, Env::Live] {
                for c in &calls {
                    assert!(c.private, "{} {}", info.id, c.path);
                    let r = a.request(c, Some(&keys), AT, env).unwrap();
                    assert!(r.url.starts_with("https://"));
                    // The secret itself never leaves, and the log line shows no key.
                    let sent = format!("{}{}{:?}", r.url, r.body, r.headers);
                    assert!(!sent.contains(secret) && sent.contains("my-key"));
                    assert!(!format!("{r:?}{keys:?}").contains("my-"));
                    assert_eq!(a.is_demo(&r), info.demo && env == Env::Demo, "{}", info.id);
                }
                // Our own id goes with the order.
                let r = a.request(&place, Some(&keys), AT, env).unwrap();
                assert!(r.body.contains(&o.id) && r.body.contains(&m.symbol));
            }
            // Public requests carry no key.
            let r = a.request(&a.price(m), None, AT, Env::Live).unwrap();
            assert!(r.headers.iter().all(|(_, v)| !v.contains("my-")));
        }
    }
}

#[test]
fn kraken_signs_like_its_official_example() {
    let keys = Keys::new(
        "key",
        "kQH5HW/8p1uGOVjbgWA7FunAmGO8lsSUXNsu3eow76sz84Q18fWxnyRzBHCd3pd5nE9qa99HAZtuZuj6F1huXg==",
        "",
    );
    let call = Call::post(
        "/0/private/AddOrder",
        &[
            ("ordertype", "limit"),
            ("pair", "XBTUSD"),
            ("price", "37500"),
            ("type", "buy"),
            ("volume", "1.25"),
        ],
    )
    .private();
    let r = Kraken.request(&call, Some(&keys), AT, Env::Live).unwrap();
    let sig = &r.headers.iter().find(|(k, _)| *k == "API-Sign").unwrap().1;
    assert_eq!(
        sig,
        "4/dpxb3iT4tp/ZCVEwSnEsLxx0bqyhLpdfOpc6fn7OR8+UClSV5n9E6aSS8MPtnRfp32bAb0nmbRn6H8ndwLUQ=="
    );
}

#[test]
fn bitget_opens_and_closes_the_right_side() {
    let m = btc(&Bitget, Product::Linear);
    for (dir, action, side) in ALL {
        let want = if side == Side::Buy { "buy" } else { "sell" };
        let one = Bitget
            .place(&order(dir, action, false), &m, AT)
            .unwrap()
            .json
            .unwrap();
        assert_eq!(one["side"], want);
        assert_eq!(one["reduceOnly"] == "yes", action == Action::Reduce);
        assert!(one["posSide"].is_null());

        let two = Bitget
            .place(&order(dir, action, true), &m, AT)
            .unwrap()
            .json
            .unwrap();
        assert_eq!(two["side"], want);
        assert_eq!(
            two["posSide"],
            if dir == Dir::Long { "long" } else { "short" }
        );
        assert!(two["reduceOnly"].is_null());
        assert_eq!(two["marginMode"], "isolated");
    }
    // The margin mode is never chosen for the user.
    let mut o = order(Dir::Long, Action::Open, false);
    o.margin = None;
    assert!(Bitget.place(&o, &m, AT).is_err());
}

#[test]
fn bitget_counts_a_market_buy_on_spot_in_dollars() {
    let m = btc(&Bitget, Product::Spot);
    let mut o = order(Dir::Long, Action::Open, false);
    let qty = |o: &Order| Bitget.place(o, &m, AT).unwrap().json.unwrap()["qty"].clone();
    assert_eq!(qty(&o), "5000");
    o.kind = Kind::Limit { price: d("49000") };
    assert_eq!(qty(&o), "0.1");
    assert_eq!(qty(&order(Dir::Long, Action::Reduce, false)), "0.1");
}

#[test]
fn kraken_futures_reduces_without_turning_the_position() {
    let m = btc(&KrakenFutures, Product::Linear);
    for (dir, action, side) in ALL {
        let c = KrakenFutures
            .place(&order(dir, action, false), &m, AT)
            .unwrap();
        let p = params(&encode(&c.params));
        assert_eq!(p["side"], if side == Side::Buy { "buy" } else { "sell" });
        assert_eq!(p["reduceOnly"], (action == Action::Reduce).to_string());
        assert_eq!(p["size"], "0.1");
    }
    // Some contracts only trade in thousands.
    let all = KrakenFutures.read_markets(&fixture("kraken-futures"));
    let coarse = all.iter().find(|m| m.step == d("1000")).unwrap();
    assert_eq!(coarse.to_units(d("2999")), d("2000"));
}

#[test]
fn errors_are_final_only_when_documented() {
    let kraken = |e: Value| {
        Kraken
            .open(200, &json!({ "error": e }).to_string())
            .unwrap_err()
    };
    assert_eq!(
        kraken(json!(["EOrder:Insufficient funds"])),
        Fault::Refused("Not enough funds.".into())
    );
    assert!(matches!(
        kraken(json!(["EService:Timeout"])),
        Fault::Unclear(_)
    ));
    let mixed = kraken(json!(["EOrder:Insufficient funds", "EService:Unavailable"]));
    assert!(matches!(mixed, Fault::Unclear(_)));

    let bitget = |code: &str| Bitget.open(400, &json!({ "code": code, "msg": "m" }).to_string());
    assert!(matches!(bitget("25225"), Err(Fault::Refused(_))));
    // Timed out, busy, duplicate id: an order may exist.
    for code in [
        "25000", "25001", "25003", "25212", "25239", "40010", "40725", "45001",
    ] {
        assert!(matches!(bitget(code), Err(Fault::Unclear(_))), "{code}");
    }

    let status = |s: &str| {
        KrakenFutures.read_placed(&json!({ "sendStatus": { "status": s, "order_id": "1" } }))
    };
    assert!(matches!(status("placed"), Submit::Accepted { .. }));
    assert!(matches!(
        status("insufficientAvailableFunds"),
        Submit::Rejected { .. }
    ));
    assert!(matches!(
        status("clientOrderIdAlreadyExist"),
        Submit::Unknown { .. }
    ));
}

#[test]
fn kraken_accounts_are_read() {
    let markets = Kraken.read_markets(&fixture("kraken"));
    let s = Kraken
        .read_account(
            &[
                json!({ "XXBT": { "balance": "1.5", "hold_trade": "0.5" }, "ZUSD": { "balance": "0", "hold_trade": "0" } }),
                json!({ "open": { "OQCLML-BW3P3-BUCMWZ": {
                    "vol": "1.25", "vol_exec": "0.375",
                    "descr": { "pair": "XBTUSD", "type": "buy", "ordertype": "limit", "price": "30010.0" }
                }}}),
            ],
            &markets,
        )
        .unwrap();
    assert_eq!(
        s.balances,
        [Balance {
            asset: "BTC".into(),
            total: d("1.5"),
            free: d("1")
        }]
    );
    assert_eq!(
        (s.orders[0].qty, s.orders[0].price),
        (d("1.25"), Some(d("30010")))
    );

    let markets = KrakenFutures.read_markets(&fixture("kraken-futures"));
    let s = KrakenFutures
        .read_account(
            &[
                json!({ "accounts": { "flex": { "portfolioValue": 1000.5, "availableMargin": 900 } } }),
                json!({ "openPositions": [{ "side": "short", "symbol": "PF_XBTUSD", "price": 48000.5, "size": 0.25 }] }),
                json!({ "openOrders": [] }),
                json!({ "leveragePreferences": [] }),
            ],
            &markets,
        )
        .unwrap();
    assert_eq!(
        (s.positions[0].dir, s.positions[0].qty),
        (Dir::Short, d("0.25"))
    );
}

#[test]
fn dates_are_written_as_iso() {
    assert_eq!(sign::iso(0), "1970-01-01T00:00:00.000Z");
    assert_eq!(sign::iso(1_709_210_096_789), "2024-02-29T12:34:56.789Z");
    assert_eq!(sign::iso(1_798_761_599_999), "2026-12-31T23:59:59.999Z");
}

#[test]
fn binance_and_bitunix_sign_like_their_official_examples() {
    // Binance prints the whole parameter string; the order of the fields is ours, so only the last step is compared.
    let sig =
        |secret: &str, text: &str| sign::hex(&sign::hmac256(secret.as_bytes(), text.as_bytes()));
    assert_eq!(
        sig(
            "NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j",
            "symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559"
        ),
        "c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71"
    );
    let call = Call::get("/api/v3/order", &[("symbol", "LTCBTC")]).private();
    let at = Stamp {
        ms: 1499827319559,
        nonce: 0,
    };
    let r = Binance
        .request(&call, Some(&Keys::new("k", "s", "")), at, Env::Live)
        .unwrap();
    let text = "symbol=LTCBTC&recvWindow=5000&timestamp=1499827319559";
    assert_eq!(
        r.url,
        format!(
            "https://api.binance.com/api/v3/order?{text}&signature={}",
            sig("s", text)
        )
    );

    let keys = Keys::new("11111111111111111", "22222222222222222", "");
    assert_eq!(
        bitunix_signature(
            &keys,
            "33333333333333333",
            "1747104711262",
            "marginCoinUSDT",
            ""
        ),
        "40e87256554e263e39201a3979469b7fbb640d1c7c41759abf5c6a18f937f922"
    );
}

#[test]
fn binance_futures_never_sends_reduce_only_in_hedge_mode() {
    let m = btc(&BinanceFutures, Product::Linear);
    for (dir, action, side) in ALL {
        let send = |hedge| {
            let c = BinanceFutures
                .place(&order(dir, action, hedge), &m, AT)
                .unwrap();
            params(&encode(&c.params))
        };
        let (one, two) = (send(false), send(true));
        let want = if side == Side::Buy { "BUY" } else { "SELL" };
        assert_eq!((one["side"].as_str(), two["side"].as_str()), (want, want));
        assert_eq!(one.contains_key("reduceOnly"), action == Action::Reduce);
        assert!(!one.contains_key("positionSide") && !two.contains_key("reduceOnly"));
        assert_eq!(
            two["positionSide"],
            if dir == Dir::Long { "LONG" } else { "SHORT" }
        );
    }
}

#[test]
fn bybit_names_the_position_it_means() {
    let m = btc(&Bybit, Product::Linear);
    for (dir, action, side) in ALL {
        let send = |hedge| {
            Bybit
                .place(&order(dir, action, hedge), &m, AT)
                .unwrap()
                .json
                .unwrap()
        };
        let (one, two) = (send(false), send(true));
        let want = if side == Side::Buy { "Buy" } else { "Sell" };
        assert_eq!((&one["side"], &two["side"]), (&json!(want), &json!(want)));
        assert_eq!(one["positionIdx"], 0);
        assert_eq!(two["positionIdx"], if dir == Dir::Long { 1 } else { 2 });
        assert_eq!(one["reduceOnly"], action == Action::Reduce);
        assert_eq!(two["reduceOnly"], action == Action::Reduce);
    }
    let spot = btc(&Bybit, Product::Spot);
    let mut o = order(Dir::Long, Action::Open, false);
    let b = Bybit.place(&o, &spot, AT).unwrap().json.unwrap();
    assert_eq!(
        (&b["marketUnit"], &b["qty"]),
        (&json!("baseCoin"), &json!("0.1"))
    );
    o.stop_loss = Some(d("40000"));
    assert!(Bybit.place(&o, &spot, AT).is_err());
}

#[test]
fn bitunix_side_is_the_position_in_hedge_mode() {
    let m = btc(&Bitunix, Product::Linear);
    for (dir, action, side) in ALL {
        let send = |hedge| {
            Bitunix
                .place(&order(dir, action, hedge), &m, AT)
                .unwrap()
                .json
                .unwrap()
        };
        let (one, two) = (send(false), send(true));
        assert_eq!(one["side"], if side == Side::Buy { "BUY" } else { "SELL" });
        assert_eq!(one["reduceOnly"] == true, action == Action::Reduce);
        assert!(one["tradeSide"].is_null());
        assert_eq!(two["side"], if dir == Dir::Long { "BUY" } else { "SELL" });
        assert_eq!(
            two["tradeSide"],
            if action == Action::Open {
                "OPEN"
            } else {
                "CLOSE"
            }
        );
        assert_eq!(two["positionId"] == "555", action == Action::Reduce);
    }
    let all = Bitunix.read_markets(&fixture("bitunix"));
    assert!(all.iter().any(|m| m.base == "1000PEPE"));
    assert!(Bitunix
        .read_cancelled(&json!({ "failureList": [{ "errorMsg": "no" }] }))
        .is_err());
    assert!(Bitunix
        .read_cancelled(&json!({ "failureList": [] }))
        .is_ok());
}

#[test]
fn duplicates_and_timeouts_are_never_a_no() {
    let refused = |a: &dyn Adapter, status, body: Value| match a.open(status, &body.to_string()) {
        Err(Fault::Refused(_)) => true,
        Err(Fault::Unclear(_)) => false,
        Ok(v) => panic!("{v}"),
    };
    let binance =
        |code: i64, msg: &str| refused(&Binance, 400, json!({ "code": code, "msg": msg }));
    assert!(binance(
        -2010,
        "Account has insufficient balance for requested action."
    ));
    assert!(binance(-2019, "Margin is insufficient."));
    assert!(!binance(-2010, "Duplicate order sent."));
    for code in [-1000, -1001, -1006, -1007, -4116] {
        assert!(!binance(code, "x"), "{code}");
    }
    let bybit = |code: i64| refused(&Bybit, 200, json!({ "retCode": code, "retMsg": "x" }));
    assert!(bybit(110007) && bybit(170131));
    for code in [10000, 10014, 10016, 110072, 110079, 170007, 170032] {
        assert!(!bybit(code), "{code}");
    }
    let bitunix = |code: i64| refused(&Bitunix, 200, json!({ "code": code, "msg": "x" }));
    assert!(bitunix(20003));
    for code in [10001, 10009, 30042] {
        assert!(!bitunix(code), "{code}");
    }
}

#[test]
fn futures_accounts_are_read() {
    let s = BinanceFutures
        .read_account(
            &[
                json!({ "dualSidePosition": false }),
                json!({ "assets": [{ "asset": "USDT", "walletBalance": "100", "availableBalance": "80" }] }),
                json!([{ "symbol": "BTCUSDT", "positionSide": "BOTH", "positionAmt": "-0.2", "entryPrice": "48000",
                    "markPrice": "47000", "unRealizedProfit": "200", "liquidationPrice": "0" }]),
                json!([{ "symbol": "BTCUSDT", "marginType": "CROSSED", "leverage": 20 }]),
                json!([]),
                json!([{ "algoId": 9, "symbol": "BTCUSDT", "side": "BUY", "orderType": "STOP_MARKET",
                    "triggerPrice": "50000", "closePosition": true }]),
            ],
            &[],
        )
        .unwrap();
    let p = &s.positions[0];
    assert_eq!(
        (p.dir, p.qty, p.leverage),
        (Dir::Short, d("0.2"), Some(d("20")))
    );
    assert_eq!((p.margin, p.liquidation), (Some(Margin::Cross), None));
    assert_eq!(
        (s.orders[0].stop_loss, s.orders[0].trigger),
        (Some(d("50000")), true)
    );

    let empty = json!({ "list": [] });
    let mut a = vec![
        json!({ "marginMode": "ISOLATED_MARGIN" }),
        empty.clone(),
        empty.clone(),
    ];
    a.push(json!({ "list": [{ "symbol": "BTCUSDT", "side": "Buy", "size": "0.1", "avgPrice": "48000", "liqPrice": "" }] }));
    a.extend([empty.clone(), empty.clone(), empty]);
    a.push(
        json!({ "list": [{ "positionIdx": 1, "size": "0.1" }, { "positionIdx": 2, "size": "0" }] }),
    );
    let s = Bybit.read_account(&a, &[]).unwrap();
    assert!(s.hedge && s.positions[0].margin == Some(Margin::Isolated));

    // The examples of the Bitunix documentation.
    let s = Bitunix
        .read_account(
            &[
                json!([{ "marginCoin": "USDT", "available": "1000", "frozen": "0", "margin": "10", "positionMode": "HEDGE" }]),
                json!([{ "positionId": "12345678", "symbol": "BTCUSDT", "qty": "0.5", "side": "LONG", "marginMode": "ISOLATION",
                    "leverage": 100, "unrealizedPNL": "1.5", "liqPrice": "22209", "avgOpenPrice": "1.0" }]),
                json!({ "orderList": [], "total": 0 }),
                json!([{ "id": "123", "positionId": "12345678", "symbol": "BTCUSDT", "tpPrice": "70000", "slPrice": "50000", "slQty": "0.01" }]),
            ],
            &Bitunix.read_markets(&fixture("bitunix")),
        )
        .unwrap();
    assert!(s.hedge && s.orders[0].side == Side::Sell && s.orders[0].stop_loss == Some(d("50000")));
}

/// Bitunix counts contracts in USD in dollars. "1000 DOGE" would become 1000 dollars.
#[test]
fn contracts_with_another_size_and_stock_tokens_are_left_out() {
    let mut all = fixture("bitunix");
    let list = all[0].as_array_mut().unwrap();
    let mut coin = list[0].clone();
    (coin["symbol"], coin["quote"]) = ("BTCUSD".into(), "USD".into());
    list.push(coin);
    let markets = Bitunix.read_markets(&all);
    assert!(!markets.is_empty() && markets.iter().all(|m| m.quote == "USDT"));
    // A position in one of them is not shown with a wrong size, and the account says that it is not complete.
    let s = Bitunix
        .read_account(
            &[
                json!([{ "marginCoin": "USDT", "available": "1", "frozen": "0", "margin": "0", "positionMode": "HEDGE" }]),
                json!([{ "positionId": "1", "symbol": "BTCUSD", "qty": "100", "side": "LONG", "avgOpenPrice": "1" }]),
                json!({ "orderList": [], "total": 0 }),
                json!([]),
            ],
            &markets,
        )
        .unwrap();
    assert!(s.positions.is_empty() && s.partial);

    let mut all = fixture("bitget");
    for v in all[0].as_array_mut().unwrap() {
        v["isReality"] = "yes".into();
    }
    let left = Bitget.read_markets(&all);
    assert!(!left.is_empty() && left.iter().all(|m| m.product == Product::Linear));
}

#[test]
fn an_order_that_was_refused_later_is_not_found_as_accepted() {
    let kraken = |status: &str, filled: f64, error: &str| {
        json!({ "orders": [{ "status": status, "error": error,
            "order": { "cliOrdId": "a", "orderId": "7", "filled": filled } }] })
    };
    let dead = |a: &dyn Adapter, v: Value| a.read_found(&v, "a").unwrap().dead;
    let k = &KrakenFutures;
    assert!(dead(k, kraken("REJECTED", 0.0, "INSUFFICIENT_MARGIN")));
    // A part was filled, or nobody says how much.
    assert!(!dead(k, kraken("CANCELLED", 0.5, "")));
    assert!(!dead(
        k,
        kraken("REJECTED", 0.0, "REJECTED_AFTER_EXECUTION")
    ));
    assert!(!dead(
        k,
        json!({ "orders": [{ "status": "REJECTED", "order": { "cliOrdId": "a" } }] })
    ));
    // Long after it was filled only the list of trades still knows it.
    assert!(!dead(
        k,
        json!({ "fills": [{ "cliOrdId": "a", "order_id": "7" }] })
    ));
    let one = |s: &str, f: &str| json!({ "list": [{ "orderLinkId": "a", "orderStatus": s, "cumExecQty": f }] });
    assert!(dead(&Bybit, one("Rejected", "0")) && !dead(&Bybit, one("Filled", "1")));
    assert!(!dead(&Bybit, one("Cancelled", "0.1")) && !dead(&Bybit, one("New", "0")));
    let b = |s: &str, f: &str| json!({ "clientOrderId": "a", "status": s, "executedQty": f });
    assert!(dead(&Binance, b("EXPIRED", "0")) && !dead(&Binance, b("CANCELED", "0.1")));
}

#[test]
fn a_stop_belongs_to_its_own_side_in_hedge_mode() {
    let pos = |side: &str, total: &str| json!({ "symbol": "BTCUSDT", "posSide": side, "total": total, "avgPrice": "1", "marginMode": "isolated" });
    // Smaller than the long, larger than the short.
    let stop = json!([{ "orderId": "1", "category": "USDT-FUTURES", "symbol": "BTCUSDT", "side": "sell", "qty": "0.2",
        "stopLoss": "40000" }]);
    let s = Bitget
        .read_account(
            &[
                json!({ "holdMode": "hedge_mode", "symbolConfigList": [] }),
                json!({ "assets": [] }),
                json!({ "list": [pos("long", "1"), pos("short", "0.1")] }),
                json!({ "list": [] }),
                json!({ "list": [] }),
                json!([]),
                stop,
            ],
            &[],
        )
        .unwrap();
    assert!(s.orders.len() == 1 && !s.orders[0].whole);
}

#[test]
fn bybit_does_not_call_the_margin_of_positions_free() {
    let free = |mode: &str| {
        let empty = json!({ "list": [] });
        let mut a = vec![
            json!({ "marginMode": mode }),
            json!({ "list": [{ "totalAvailableBalance": "50", "coin": [{ "coin": "USDT", "walletBalance": "1000",
                "locked": "0", "totalPositionIM": "850", "totalOrderIM": "50", "bonus": "" }] }] }),
        ];
        a.extend(vec![empty; 5]);
        Bybit.read_account(&a, &[]).unwrap().balances[0].free
    };
    assert_eq!(free("ISOLATED_MARGIN"), d("100"));
    // Losses of open positions count too.
    assert_eq!(free("REGULAR_MARGIN"), d("50"));
}

#[test]
fn bitget_counts_what_waiting_orders_hold_and_sets_both_sides_at_once() {
    // From a demo account with a futures order waiting.
    let assets = json!({ "assets": [{ "coin": "USDT", "balance": "49912.1796276", "available": "49912.1796276",
        "locked": "86.516", "equity": "49912.1796276" }] });
    let empty = || json!({ "list": [] });
    let s = Bitget
        .read_account(
            &[
                json!({ "holdMode": "hedge_mode", "symbolConfigList": [] }),
                assets,
                empty(),
                empty(),
                empty(),
                json!([]),
                json!([]),
            ],
            &[],
        )
        .unwrap();
    let b = &s.balances[0];
    assert_eq!((b.total, b.free), (d("49998.6956276"), d("49912.1796276")));

    let m = btc(&Bitget, Product::Linear);
    let set = |margin, hedge| {
        let calls = Bitget.set_leverage(&m, (d("5"), margin), None, hedge);
        calls
            .unwrap()
            .into_iter()
            .map(|c| c.json.unwrap())
            .collect::<Vec<_>>()
    };
    let both = set(Margin::Isolated, true);
    assert_eq!(both.len(), 1);
    assert_eq!(
        (&both[0]["longLeverage"], &both[0]["shortLeverage"]),
        (&json!("5"), &json!("5"))
    );
    assert!(both[0].get("posSide").is_none());
    assert_eq!(set(Margin::Isolated, false).len(), 2);
    assert_eq!(set(Margin::Cross, true).len(), 1);
}

#[test]
fn a_key_without_a_list_of_rights_is_not_called_safe() {
    let r = Bitget.read_rights(&json!({ "permType": "unknown", "permissions": [], "ips": "" }));
    assert_eq!((r.trade, r.withdraw), (None, None));
    let r =
        Bitget.read_rights(&json!({ "permType": "read-and-write", "permissions": ["uta_trade"] }));
    assert_eq!((r.trade, r.withdraw), (Some(true), Some(false)));
}
