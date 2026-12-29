//! What must hold for every exchange: an order is sent once, whatever happens.
mod common;
use common::*;
use openwick_exchange::{adapters::Bitget, *};
use openwick_trade::{Kind, Size, Tif};
use rust_decimal::Decimal;
use std::{
    path::Path,
    sync::{atomic::Ordering, Arc},
};

fn d(s: &str) -> Decimal {
    s.parse().unwrap()
}

fn connect(
    net: &Arc<FakeBitget>,
    path: &Path,
    env: Env,
    live: bool,
    max: Option<&str>,
) -> Connection {
    at(net, path, env, live, max, Arc::new(Now))
}
fn at(
    net: &Arc<FakeBitget>,
    path: &Path,
    env: Env,
    live: bool,
    max: Option<&str>,
    clock: Arc<dyn Clock>,
) -> Connection {
    Connection::new(
        Box::new(Bitget),
        Keys::new("key", "secret", "words"),
        Options {
            env,
            max_value: max.map(d),
            live_orders: live,
            trading: true,
        },
        net.clone(),
        clock,
        Journal::open(path).unwrap(),
    )
    .unwrap()
}
fn demo(net: &Arc<FakeBitget>, path: &Path) -> Connection {
    connect(net, path, Env::Demo, false, None)
}
fn buy() -> Ask {
    Ask {
        market: MarketKey {
            symbol: "BTCUSDT".into(),
            product: Product::Linear,
        },
        dir: Dir::Long,
        action: Action::Open,
        size: Size::Base(d("0.1")),
        kind: Kind::Market,
        tif: Tif::Gtc,
        take_profit: None,
        stop_loss: None,
    }
}
fn accepted(s: &Submit) -> bool {
    matches!(s, Submit::Accepted { venue_id } if venue_id == "77")
}

#[tokio::test]
async fn a_lost_answer_is_looked_up_and_the_order_is_not_sent_again() {
    for mood in [
        Mood::Ok,
        Mood::TakesAndTimesOut,
        Mood::ShowsUpLate,
        Mood::Garbage,
    ] {
        let net = FakeBitget::new(mood);
        let c = demo(&net, &journal_path());
        assert!(accepted(&c.place(&buy()).await.unwrap()));
        assert_eq!(net.count("place-order"), 1);
        assert!(c.questions().await.unwrap().is_empty());
    }
}

#[tokio::test]
async fn an_order_that_cannot_be_found_blocks_its_market_until_the_user_decides() {
    let net = FakeBitget::new(Mood::Loses);
    let clock = Arc::new(Later::default());
    let c = at(&net, &journal_path(), Env::Demo, false, None, clock.clone());
    assert!(matches!(
        c.place(&buy()).await.unwrap(),
        Submit::Unknown { .. }
    ));
    *net.mood.lock().unwrap() = Mood::Ok;
    let e = c.place(&buy()).await.unwrap_err();
    assert_eq!(e, "Not clear yet if this went through: Buy 0.1 BTC");
    assert_eq!(net.count("place-order"), 1);
    // Another market is free.
    let mut spot = buy();
    spot.market.product = Product::Spot;
    assert!(accepted(&c.place(&spot).await.unwrap()));

    let q = c.questions().await.unwrap();
    assert_eq!(q.len(), 1);
    // It may still arrive.
    assert!(c.dismiss(&q[0].id).await.is_err());
    clock.0.fetch_add(75_000, Ordering::SeqCst);
    c.dismiss(&q[0].id).await.unwrap();
    assert!(accepted(&c.place(&buy()).await.unwrap()));
}

#[tokio::test]
async fn a_crash_while_sending_is_an_open_question_after_the_restart() {
    let path = journal_path();
    let entry = Entry {
        id: "a".repeat(32),
        at: 1,
        env: Env::Demo,
        market: buy().market,
        what: "Buy 0.1 BTC".into(),
        grid: None,
        state: State::Sending,
    };
    Journal::open(&path).unwrap().write(entry.clone()).unwrap();
    // Half a line: the power went out while writing, so nothing was sent for it.
    let mut torn = std::fs::read(&path).unwrap();
    torn.extend(b"{\"id\":\"bbb");
    std::fs::write(&path, torn).unwrap();

    let net = FakeBitget::new(Mood::Ok);
    let c = demo(&net, &path);
    assert!(c.place(&buy()).await.is_err());
    assert_eq!(net.count("place-order"), 0);
    // It did arrive after all: found, and the market is free again.
    net.placed
        .lock()
        .unwrap()
        .push(serde_json::json!({ "clientOid": entry.id }));
    assert!(accepted(&c.place(&buy()).await.unwrap()));
    drop(c);
    assert!(Journal::open(&path).unwrap().open_questions().is_empty());
}

#[tokio::test]
async fn a_clear_no_is_final() {
    for (mood, text) in [
        (Mood::Poor, "Not enough funds."),
        (Mood::Offline, "Bitget cannot be reached."),
    ] {
        let net = FakeBitget::new(mood);
        let c = demo(&net, &journal_path());
        let r = c.place(&buy()).await.unwrap();
        assert_eq!(
            r,
            Submit::Rejected {
                reason: text.into()
            }
        );
        assert_eq!(net.count("order-info"), 0);
        *net.mood.lock().unwrap() = Mood::Ok;
        assert!(accepted(&c.place(&buy()).await.unwrap()));
    }
}

#[tokio::test]
async fn real_money_needs_the_switch_and_a_limit() {
    let net = FakeBitget::new(Mood::Ok);
    let refused = [(false, Some("100000")), (true, None), (true, Some("4999"))];
    for (live, max) in refused {
        let c = connect(&net, &journal_path(), Env::Live, live, max);
        assert!(c.place(&buy()).await.is_err());
    }
    assert_eq!(net.count("place-order"), 0);
    let c = connect(&net, &journal_path(), Env::Live, true, Some("5000"));
    assert!(accepted(&c.place(&buy()).await.unwrap()));
}

#[tokio::test]
async fn demo_and_real_requests_never_mix() {
    for (env, marked) in [(Env::Demo, true), (Env::Live, false)] {
        let net = FakeBitget::new(Mood::Ok);
        let c = connect(&net, &journal_path(), env, true, Some("100000"));
        c.place(&buy()).await.unwrap();
        let seen = net.seen.lock().unwrap();
        let private: Vec<_> = seen
            .iter()
            .filter(|r| !r.url.contains("/market/"))
            .collect();
        assert!(private.len() > 5);
        assert!(private.iter().all(|r| Bitget.is_demo(r) == marked));
    }
    // An exchange without a demo account must not quietly become a real one.
    for a in adapters::all().into_iter().filter(|a| !a.info().demo) {
        let c = Connection::new(
            a,
            Keys::new("k", "s", ""),
            Options {
                env: Env::Demo,
                max_value: None,
                live_orders: false,
                trading: true,
            },
            FakeBitget::new(Mood::Ok),
            Arc::new(Now),
            Journal::open(&journal_path()).unwrap(),
        );
        assert!(c.is_err());
    }
}

#[tokio::test]
async fn sizes_and_prices_follow_the_exchanges_rules() {
    let net = FakeBitget::with(Mood::Ok, false, Some("long"));
    let c = demo(&net, &journal_path());
    let check = |change: fn(&mut Ask)| {
        let (c, mut a) = (&c, buy());
        change(&mut a);
        async move { c.check(&a).await.map(|(_, o)| o) }
    };
    let err = |r: Result<Order, String>| r.unwrap_err();
    assert_eq!(
        check(|a| a.size = Size::Base(d("0.12345")))
            .await
            .unwrap()
            .qty,
        d("0.1234")
    );
    assert_eq!(
        check(|a| a.size = Size::Quote(d("1000")))
            .await
            .unwrap()
            .qty,
        d("0.02")
    );
    assert_eq!(
        err(check(|a| a.size = Size::Base(d("0.00001"))).await),
        "Enter a size."
    );
    assert_eq!(
        err(check(|a| a.size = Size::Base(d("300"))).await),
        "Maximum 220 BTC"
    );
    assert_eq!(
        err(check(|a| a.kind = Kind::Limit {
            price: d("49000.05")
        })
        .await),
        "Price step is 0.1"
    );
    assert_eq!(
        err(check(|a| a.stop_loss = Some(d("51000"))).await),
        "Stop loss must be below the price"
    );
    // Closing: never more than there is, and all of it with 100 %.
    assert_eq!(
        err(check(|a| {
            a.action = Action::Reduce;
            a.size = Size::Base(d("0.3"))
        })
        .await),
        "You hold 0.2 BTC"
    );
    let all = check(|a| {
        a.action = Action::Reduce;
        a.size = Size::Percent(d("100"))
    })
    .await;
    assert_eq!(all.unwrap().qty, d("0.2"));
    assert_eq!(
        err(check(|a| {
            a.action = Action::Reduce;
            a.dir = Dir::Short
        })
        .await),
        "There is nothing to close."
    );
    assert_eq!(
        err(check(|a| {
            a.market.product = Product::Spot;
            a.dir = Dir::Short
        })
        .await),
        "Spot can only be bought and sold."
    );
}
