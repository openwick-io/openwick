//! What each exchange is sent, and how its answers are read.
mod common;
use common::params;
use openwick_broker::{adapters::*, *};
use openwick_trade::{Kind, Side};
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
        take_profit: None,
        stop_loss: None,
        last: d("50000"),
        hedge,
        margin: Some(Margin::Isolated),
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
                assert!(
                    matches!(r, Err(Fault::Unclear(_))),
                    "{} {status} {body}",
                    info.id
                );
            }
        }
        // An unreadable account is an error, never an empty account.
        let blank = vec![json!({}); a.account().len()];
        assert!(a.read_account(&blank, &markets).is_err(), "{}", info.id);
        assert!(matches!(a.read_placed(&json!({})), Submit::Unknown { .. }));

        for m in &markets {
            let o = order(Dir::Long, Action::Open, false);
            let place = a.place(&o, m, AT).unwrap();
            let mut calls = a.account();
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
