use openwick_trade::futures::Marks;
use openwick_trade::paper::{apply, apply_json, Account, Command, Outcome, Role, Status};
use openwick_trade::types::{Instrument, Intent, Kind, Refused, Side, Size, Tif};
use rust_decimal::Decimal;

fn d(s: &str) -> Decimal {
    s.parse().unwrap()
}
fn btc() -> Instrument {
    Instrument {
        id: "binance:BTCUSDT".into(),
        base: "BTC".into(),
        quote: "USDT".into(),
        tick: d("0.1"),
        step: d("0.001"),
        min_notional: d("5"),
        perp: false,
    }
}
fn order(side: Side, size: Size, kind: Kind) -> Intent {
    Intent {
        instrument: btc(),
        side,
        size,
        kind,
        take_profit: None,
        stop_loss: None,
        close: false,
        reduce_only: false,
        tif: Tif::Gtc,
    }
}
fn limit(p: &str) -> Kind {
    Kind::Limit { price: d(p) }
}
fn stop(p: &str) -> Kind {
    Kind::Stop { trigger: d(p) }
}
struct Desk(Account, i64);
impl Desk {
    fn new() -> Self {
        Desk(Account::default(), 0)
    }
    fn run(&mut self, c: Command) -> Result<Outcome, Refused> {
        let before = self.0.clone();
        let r = apply(&self.0, c, &Marks::new());
        match &r {
            Ok(o) => self.0 = o.account.clone(),
            Err(_) => assert_eq!(self.0, before),
        }
        self.sound();
        r
    }
    fn place(&mut self, intent: Intent, price: &str) -> Result<Outcome, Refused> {
        self.1 += 1;
        self.run(Command::Place {
            intent,
            price: d(price),
            now: self.1,
        })
    }
    fn price(&mut self, p: &str) -> Vec<(Role, String)> {
        self.1 += 1;
        let c = Command::Price {
            market: btc().id,
            price: d(p),
            now: self.1,
        };
        let o = self.run(c).unwrap();
        o.changed
            .iter()
            .map(|o| (o.role, state(&o.status)))
            .collect()
    }
    fn cash(&self) -> Decimal {
        self.0.cash.get("USDT").copied().unwrap_or(d("10000"))
    }
    fn held(&self) -> Decimal {
        self.0
            .holdings
            .get(&btc().id)
            .map_or(Decimal::ZERO, |h| h.qty)
    }
    /// Whatever happens: no debt, no coins from nowhere.
    fn sound(&self) {
        assert!(
            self.0.cash.values().all(|v| *v >= Decimal::ZERO),
            "{:?}",
            self.0.cash
        );
        assert!(self
            .0
            .holdings
            .values()
            .all(|h| h.qty > Decimal::ZERO && h.cost >= Decimal::ZERO));
    }
}
fn state(s: &Status) -> String {
    match s {
        Status::Open => "open",
        Status::Filled { .. } => "filled",
        Status::Cancelled => "cancelled",
        Status::Rejected { .. } => "rejected",
    }
    .into()
}
fn filled(o: &Outcome) -> (Decimal, Decimal) {
    match o.changed[0].status {
        Status::Filled { price, fee } => (price, fee),
        ref s => panic!("{s:?}"),
    }
}

#[test]
fn market_orders_pay_slippage_and_fees_to_the_cent() {
    let mut a = Desk::new();
    let o = a
        .place(
            order(Side::Buy, Size::Base(d("0.1")), Kind::Market),
            "50000",
        )
        .unwrap();
    assert_eq!(filled(&o), (d("50010"), d("5.001")));
    assert_eq!(a.cash(), d("4993.999"));
    let o = a
        .place(
            order(Side::Sell, Size::Base(d("0.1")), Kind::Market),
            "51000",
        )
        .unwrap();
    // 0.1 * 50989.8 = 5098.98, fee 5.09898, cost 5006.001
    assert_eq!(o.changed[0].pnl, Some(d("87.88002")));
    assert_eq!(a.cash(), d("10087.88002"));
    assert!(a.0.holdings.is_empty());
}

#[test]
fn a_limit_waits_until_the_price_goes_through_it() {
    let mut a = Desk::new();
    a.place(
        order(Side::Buy, Size::Base(d("0.1")), limit("49000")),
        "50000",
    )
    .unwrap();
    assert!(a.price("49000").is_empty(), "touching is not enough");
    assert_eq!(a.price("48999.9"), [(Role::Entry, "filled".into())]);
    assert_eq!(a.0.holdings[&btc().id].cost, d("4904.9"));
    assert!(a.price("48000").is_empty());
}

#[test]
fn a_limit_beyond_the_market_fills_at_once_and_not_worse_than_its_price() {
    let mut a = Desk::new();
    let o = a
        .place(
            order(Side::Buy, Size::Base(d("0.1")), limit("50001")),
            "50000",
        )
        .unwrap();
    assert_eq!(filled(&o).0, d("50001"));
    let o = a
        .place(
            order(Side::Buy, Size::Base(d("0.05")), limit("52000")),
            "50000",
        )
        .unwrap();
    assert_eq!(filled(&o).0, d("50010"));
}

#[test]
fn stops_fill_at_the_price_after_a_gap() {
    let mut a = Desk::new();
    a.place(
        order(Side::Buy, Size::Base(d("0.1")), Kind::Market),
        "50000",
    )
    .unwrap();
    a.place(
        order(Side::Sell, Size::Base(d("0.1")), stop("49000")),
        "50000",
    )
    .unwrap();
    assert!(a.price("49000.1").is_empty());
    a.price("45000");
    assert_eq!(a.held(), Decimal::ZERO);
    assert_eq!(
        a.0.history[0].status,
        Status::Filled {
            price: d("44991"),
            fee: d("4.4991")
        }
    );
}

#[test]
fn take_profit_and_stop_loss_cancel_each_other() {
    for (price, first) in [("52000.1", Role::TakeProfit), ("48000", Role::StopLoss)] {
        let mut a = Desk::new();
        let mut i = order(Side::Buy, Size::Base(d("0.1")), Kind::Market);
        (i.take_profit, i.stop_loss) = (Some(d("52000")), Some(d("48000")));
        a.place(i, "50000").unwrap();
        assert_eq!(a.0.open.len(), 2);
        let got = a.price(price);
        assert_eq!(got[0], (first, "filled".into()));
        assert_eq!(got[1].1, "cancelled");
        assert!(a.0.open.is_empty() && a.0.holdings.is_empty());
    }
}

#[test]
fn protection_waits_for_the_entry() {
    let mut a = Desk::new();
    let mut i = order(Side::Buy, Size::Base(d("0.1")), limit("49000"));
    i.stop_loss = Some(d("48000"));
    a.place(i, "50000").unwrap();
    // One price that is through the entry and the stop: the stop only counts from the next price on.
    assert_eq!(a.price("47000"), [(Role::Entry, "filled".into())]);
    assert_eq!(a.price("47500"), [(Role::StopLoss, "filled".into())]);
}

#[test]
fn closing_makes_room_and_shrinks_the_protection() {
    let mut a = Desk::new();
    let mut i = order(Side::Buy, Size::Base(d("0.1")), Kind::Market);
    (i.take_profit, i.stop_loss) = (Some(d("60000")), Some(d("40000")));
    a.place(i, "50000").unwrap();
    let sell = order(Side::Sell, Size::Percent(d("50")), Kind::Market);
    assert!(
        matches!(a.place(sell.clone(), "50000"), Err(Refused::Funds(..))),
        "all is reserved"
    );
    let close = Intent {
        close: true,
        ..sell
    };
    a.place(close.clone(), "50000").unwrap();
    assert_eq!(a.held(), d("0.05"));
    assert!(a.0.open.iter().all(|o| o.qty == d("0.05")));
    a.place(
        Intent {
            size: Size::Percent(d("100")),
            ..close
        },
        "50000",
    )
    .unwrap();
    assert!(a.0.open.is_empty() && a.0.holdings.is_empty());
}

#[test]
fn money_in_open_orders_cannot_be_spent_twice() {
    let mut a = Desk::new();
    a.place(
        order(Side::Buy, Size::Base(d("0.15")), limit("49000")),
        "50000",
    )
    .unwrap();
    let r = a.place(
        order(Side::Buy, Size::Base(d("0.1")), Kind::Market),
        "50000",
    );
    assert_eq!(r.unwrap_err().to_string(), "Not enough USDT. Free: 2642.65");
    let o = a
        .place(
            order(Side::Buy, Size::Percent(d("100")), Kind::Market),
            "50000",
        )
        .unwrap();
    assert_eq!(o.changed[0].qty, d("0.052"));
    a.price("48000");
    assert_eq!(a.held(), d("0.202"));
}

#[test]
fn everything_can_be_bought_and_sold_with_100_percent() {
    for p in ["0.7", "3", "97.3", "50000", "99999.9"] {
        for kind in [Kind::Market, limit("0.5")] {
            let mut a = Desk::new();
            a.place(order(Side::Buy, Size::Percent(d("100")), kind), p)
                .unwrap();
            a.price("0.4");
            a.place(
                order(Side::Sell, Size::Percent(d("100")), Kind::Market),
                "0.4",
            )
            .unwrap();
            assert!(a.0.holdings.is_empty());
        }
    }
}

#[test]
fn refuses_what_makes_no_sense() {
    let mut a = Desk::new();
    let buy = |k| order(Side::Buy, Size::Base(d("0.01")), k);
    let mut say = |i: Intent, p: &str| a.place(i, p).unwrap_err().to_string();
    assert_eq!(say(buy(limit("49000.05")), "50000"), "Price step is 0.1");
    assert_eq!(say(buy(Kind::Market), "0"), "Waiting for a price.");
    assert_eq!(
        say(buy(stop("49000")), "50000"),
        "The stop must be above the market price"
    );
    assert_eq!(
        say(order(Side::Buy, Size::Base(d("0")), Kind::Market), "50000"),
        "Enter a size."
    );
    assert_eq!(
        say(order(Side::Buy, Size::Base(d("-1")), Kind::Market), "50000"),
        "Enter a size."
    );
    assert_eq!(
        say(order(Side::Buy, Size::Quote(d("4")), Kind::Market), "50000"),
        "Minimum 5 USDT"
    );
    let mut i = buy(Kind::Market);
    i.stop_loss = Some(d("50000"));
    assert_eq!(say(i.clone(), "50000"), "Stop loss must be below the price");
    (i.stop_loss, i.take_profit) = (None, Some(d("49000")));
    assert_eq!(say(i, "50000"), "Take profit must be above the price");
    let s = order(Side::Sell, Size::Base(d("0.01")), Kind::Market);
    assert_eq!(say(s, "50000"), "Not enough BTC. Free: 0");
}

#[test]
fn orders_can_be_moved_and_cancelled() {
    let mut a = Desk::new();
    let mut i = order(Side::Buy, Size::Base(d("0.1")), Kind::Market);
    (i.take_profit, i.stop_loss) = (Some(d("52000")), Some(d("48000")));
    a.place(i, "50000").unwrap();
    let sl =
        a.0.open
            .iter()
            .find(|o| o.role == Role::StopLoss)
            .unwrap()
            .id;
    let mv = |id, p| Command::Amend {
        id,
        price: d(p),
        market_price: d("50000"),
        qty: None,
        now: 9,
    };
    a.run(mv(sl, "49500")).unwrap();
    assert_eq!(
        a.run(mv(sl, "50500")).unwrap_err(),
        Refused::StopSide(Side::Sell)
    );
    assert_eq!(a.run(mv(999, "1")).unwrap_err(), Refused::Gone);
    a.run(Command::Cancel { id: sl, now: 10 }).unwrap();
    assert_eq!(
        a.run(Command::Cancel { id: sl, now: 11 }).unwrap_err(),
        Refused::Gone
    );
    assert_eq!(a.0.open.len(), 1);
    a.run(Command::CancelAll { now: 12 }).unwrap();
    assert!(a.0.open.is_empty());
    assert_eq!(a.held(), d("0.1"));
    let last = a.0.next_id;
    a.run(Command::Reset).unwrap();
    assert_eq!((a.cash(), a.0.next_id), (d("10000"), last));
}

/// Many random orders and prices: `Desk::run` checks after each that there is no debt, and that a refusal changes
/// nothing. At the end the books have to add up.
#[test]
fn the_books_always_add_up() {
    let mut seed = 7u64;
    let mut rnd = |n: u64| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    for _ in 0..60 {
        let mut a = Desk::new();
        let mut p = 50_000i64;
        for _ in 0..150 {
            p = (p + rnd(2001) as i64 - 1000).max(1000);
            let price = p.to_string();
            let near = |r: u64| Decimal::from(p + r as i64 - 1500);
            let side = if rnd(2) == 0 { Side::Buy } else { Side::Sell };
            let kind = match rnd(3) {
                0 => Kind::Market,
                1 => Kind::Limit {
                    price: near(rnd(3000)),
                },
                _ => Kind::Stop {
                    trigger: near(rnd(3000)),
                },
            };
            let mut i = order(side, Size::Percent(Decimal::from(rnd(101))), kind);
            i.close = rnd(3) == 0;
            if rnd(2) == 0 {
                i.take_profit = Some(near(rnd(3000)));
                i.stop_loss = Some(near(rnd(3000)));
            }
            let _ = a.place(i, &price);
            if rnd(4) == 0 {
                if let Some(id) = a.0.open.first().map(|o| o.id) {
                    let _ = a.run(Command::Amend {
                        id,
                        price: near(rnd(3000)),
                        market_price: Decimal::from(p),
                        qty: None,
                        now: 1,
                    });
                }
            }
            a.price(&price);
            assert!(!a
                .0
                .history
                .iter()
                .any(|o| o.side == Side::Sell && state(&o.status) == "rejected"));
        }
        if a.0.history.len() < 500 {
            let pnl: Decimal = a.0.history.iter().filter_map(|o| o.pnl).sum();
            let cost = a.0.holdings.values().map(|h| h.cost).sum::<Decimal>();
            assert!((a.cash() + cost - pnl - d("10000")).abs() < d("0.000001"));
        }
    }
}

#[test]
fn json_in_and_out() {
    let place = r#"{"do":"place","price":"50000","now":1,"intent":{"side":"buy","size":{"unit":"quote","value":"1000"},
        "kind":{"type":"limit","price":"49000"},"instrument":{"id":"binance:BTCUSDT","base":"BTC","quote":"USDT",
        "tick":"0.1","step":"0.00001","min_notional":"5"}}}"#;
    let out: serde_json::Value = serde_json::from_str(&apply_json("", place)).unwrap();
    assert_eq!(out["ok"]["account"]["open"][0]["qty"], "0.0204");
    let next = apply_json(
        &out["ok"]["account"].to_string(),
        r#"{"do":"cancel","id":1,"now":2}"#,
    );
    let next: serde_json::Value = serde_json::from_str(&next).unwrap();
    assert_eq!(next["ok"]["account"]["history"][0]["state"], "cancelled");
    assert!(apply_json("junk", place).contains("could not be read"));
    assert!(apply_json("", "{}").contains("error"));
}
