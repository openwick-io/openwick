use openwick_trade::futures::{Margin, Marks};
use openwick_trade::grid::{Grid, Total};
use openwick_trade::paper::{apply, Account, Command, GridQuote, Outcome, Quote, Role, Status};
use openwick_trade::types::{Instrument, Intent, Kind, Refused, Side, Size, Tif};
use rust_decimal::Decimal;

const M: &str = "bitget:BTCUSDT.P";
fn d(s: &str) -> Decimal {
    s.parse().unwrap()
}
fn ins(perp: bool) -> Instrument {
    Instrument {
        id: if perp { M } else { "bitget:BTCUSDT" }.into(),
        base: "BTC".into(),
        quote: "USDT".into(),
        tick: d("0.1"),
        step: d("0.0001"),
        min_notional: d("5"),
        perp,
    }
}
fn order(side: Side, size: Size, kind: Kind) -> Intent {
    Intent {
        instrument: ins(true),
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
fn grid(side: Side, from: &str, to: &str, count: u32, total: Total) -> Grid {
    Grid {
        instrument: ins(true),
        side,
        from: d(from),
        to: d(to),
        count,
        total,
        skew: Decimal::ONE,
        reduce_only: false,
        tif: Tif::Gtc,
        take_profit: None,
        stop_loss: None,
    }
}
fn limit(p: &str) -> Kind {
    Kind::Limit { price: d(p) }
}
fn base(q: &str) -> Size {
    Size::Base(d(q))
}

struct Desk {
    a: Account,
    last: Option<Outcome>,
}
impl Desk {
    fn new() -> Self {
        Desk {
            a: Account::default(),
            last: None,
        }
    }
    fn run(&mut self, c: Command) -> Result<Outcome, Refused> {
        let o = apply(&self.a, c, &Marks::new())?;
        assert!(o.account.cash.values().all(|v| *v >= Decimal::ZERO));
        assert!(o
            .account
            .positions
            .values()
            .all(|p| p.qty > Decimal::ZERO && p.margin >= Decimal::ZERO));
        self.a = o.account.clone();
        self.last = Some(o.clone());
        Ok(o)
    }
    fn place(&mut self, intent: Intent, price: &str) -> Result<Outcome, Refused> {
        self.run(Command::Place {
            intent,
            price: d(price),
            now: 1,
        })
    }
    fn price(&mut self, p: &str) -> Vec<(Role, &'static str)> {
        let o = self
            .run(Command::Price {
                market: M.into(),
                price: d(p),
                now: 2,
            })
            .unwrap();
        o.changed
            .iter()
            .map(|o| {
                let s = match o.status {
                    Status::Filled { .. } => "filled",
                    Status::Cancelled => "cancelled",
                    Status::Open => "open",
                    Status::Rejected { .. } => "rejected",
                };
                (o.role, s)
            })
            .collect()
    }
    fn leverage(&mut self, l: &str, cross: bool) -> Result<Outcome, Refused> {
        self.run(Command::SetMargin {
            market: M.into(),
            margin: Margin {
                leverage: d(l),
                cross,
            },
        })
    }
    fn preview(&mut self, intent: Intent, price: &str) -> Quote {
        let c = Command::Preview {
            intent,
            price: d(price),
        };
        self.run(c).unwrap().quote.unwrap()
    }
    fn preview_grid(&mut self, grid: Grid, price: &str) -> Result<GridQuote, Refused> {
        let c = Command::PreviewGrid {
            grid,
            price: d(price),
        };
        Ok(self.run(c)?.grid.unwrap())
    }
    fn place_grid(&mut self, grid: Grid, price: &str) -> Result<Outcome, Refused> {
        self.run(Command::PlaceGrid {
            grid,
            price: d(price),
            now: 1,
        })
    }
    fn cash(&self) -> Decimal {
        self.a.cash["USDT"]
    }
    fn free(&self) -> Decimal {
        self.last.as_ref().unwrap().free["USDT"]
    }
}

#[test]
fn a_short_with_10x_to_the_cent() {
    let mut a = Desk::new();
    a.place(order(Side::Sell, base("0.1"), limit("50000")), "49000")
        .unwrap();
    // 5000 / 10, plus the fee it may cost
    assert_eq!(a.free(), d("9497.5"));
    assert_eq!(a.price("50000.1"), [(Role::Entry, "filled")]);
    // 0.02 % because it waited
    assert_eq!(a.cash(), d("9999"));
    assert_eq!(a.free(), d("9499"));
    let p = &a.a.positions[M];
    assert_eq!((p.side, p.qty, p.margin), (Side::Sell, d("0.1"), d("500")));
    let mut close = order(Side::Buy, Size::Percent(d("100")), Kind::Market);
    close.reduce_only = true;
    let o = a.place(close, "45000").unwrap();
    // bought back at 45009: 499.1 profit, 2.25045 fee, 1 fee from the entry
    assert_eq!(o.changed[0].pnl, Some(d("495.84955")));
    assert_eq!(a.cash(), d("10495.84955"));
    assert!(a.a.positions.is_empty());
}

#[test]
fn the_grid_elias_asked_for() {
    let mut a = Desk::new();
    let g = grid(Side::Sell, "50000", "60000", 11, Total::Quote(d("1000")));
    let q = a.preview_grid(g.clone(), "48000").unwrap();
    assert_eq!(q.rungs.len(), 11);
    assert_eq!(
        (q.rungs[0].price, q.rungs[1].price, q.rungs[10].price),
        (d("50000"), d("51000"), d("60000"))
    );
    assert!(q.value <= d("1000") && q.value > d("930"), "{}", q.value);
    // a tenth of the value, and the fees
    let margin = q.margin.unwrap();
    assert!((margin - q.value * d("0.1005")).abs() < d("0.0001"));
    assert!(q.average > d("54000") && q.average < d("55000"));
    assert!(q.liquidation.unwrap() > d("59000"));
    assert_eq!(q.at_once, 0);
    a.place_grid(g, "48000").unwrap();
    assert_eq!(a.a.open.len(), 11);
    a.price("53500");
    assert_eq!(a.a.open.len(), 7);
    assert_eq!(a.a.positions[M].side, Side::Sell);
    let id = a.a.open[0].grid.unwrap();
    a.run(Command::CancelGrid { grid: id, now: 3 }).unwrap();
    assert!(a.a.open.is_empty() && a.a.positions.contains_key(M));
}

#[test]
fn grids_can_grow_and_close_a_position_completely() {
    let mut a = Desk::new();
    let mut g = grid(Side::Sell, "60000", "50000", 5, Total::Margin(d("1000")));
    g.skew = d("3");
    let q = a.preview_grid(g.clone(), "48000").unwrap();
    assert!(q.rungs[4].qty > q.rungs[0].qty * d("2"));
    assert!(q.value > d("9980") && q.value <= d("10000"));

    a.place(order(Side::Buy, base("0.0107"), Kind::Market), "48000")
        .unwrap();
    let mut out = grid(Side::Sell, "50000", "52000", 7, Total::Base(d("0.0107")));
    out.reduce_only = true;
    a.place_grid(out, "48000").unwrap();
    // the exit costs no margin
    assert_eq!(a.a.open.len(), 7);
    a.price("53000");
    assert!(a.a.positions.is_empty() && a.a.open.is_empty());
}

#[test]
fn grids_that_make_no_sense() {
    let mut a = Desk::new();
    let v = |s: &str| Total::Quote(d(s));
    let mut no = |g: Grid| a.preview_grid(g, "48000").unwrap_err();
    assert_eq!(
        no(grid(Side::Sell, "50000", "60000", 1, v("1000"))),
        Refused::GridCount
    );
    assert_eq!(
        no(grid(Side::Sell, "50000", "50000.5", 20, v("1000"))),
        Refused::GridRange
    );
    let mut bad_stop = grid(Side::Sell, "50000", "60000", 5, v("1000"));
    bad_stop.stop_loss = Some(d("55000"));
    assert_eq!(no(bad_stop), Refused::StopLoss(Side::Sell));
    assert!(matches!(
        no(grid(Side::Sell, "50000", "60000", 5, v("500000"))),
        Refused::Funds(f, _) if f == d("10000")
    ));
    // the minimum it names is enough
    let Refused::GridSize(min, _) = no(grid(Side::Sell, "50000", "60000", 50, v("100"))) else {
        panic!()
    };
    assert!(a
        .preview_grid(
            grid(Side::Sell, "50000", "60000", 50, Total::Quote(min)),
            "48000"
        )
        .is_ok());
    // part of it is behind the market: said before it is sent
    let q = a
        .preview_grid(grid(Side::Sell, "50000", "60000", 11, v("5000")), "54500")
        .unwrap();
    assert_eq!(q.at_once, 5);
}

#[test]
fn a_position_has_one_take_profit_and_one_stop() {
    let mut a = Desk::new();
    let mut i = order(Side::Sell, base("0.1"), Kind::Market);
    i.stop_loss = Some(d("52000"));
    a.place(i.clone(), "50000").unwrap();
    a.run(Command::Protect {
        market: M.into(),
        take_profit: Some(d("45000")),
        stop_loss: Some(d("51000")),
        price: d("50000"),
        now: 1,
    })
    .unwrap();
    // more of it: the stop follows the order, the take profit stays, both cover everything
    a.place(i, "50000").unwrap();
    let mut open: Vec<_> =
        a.a.open
            .iter()
            .map(|o| (o.role, o.kind.price().unwrap(), o.qty))
            .collect();
    open.sort_by_key(|o| o.1);
    assert_eq!(
        open,
        [
            (Role::TakeProfit, d("45000"), d("0.2")),
            (Role::StopLoss, d("52000"), d("0.2"))
        ]
    );
    let wrong = a.run(Command::Protect {
        market: M.into(),
        take_profit: None,
        stop_loss: Some(d("49000")),
        price: d("50000"),
        now: 1,
    });
    assert_eq!(wrong.unwrap_err(), Refused::StopLoss(Side::Sell));
    assert_eq!(
        a.price("52100"),
        [(Role::StopLoss, "filled"), (Role::TakeProfit, "cancelled")]
    );
    assert!(a.a.positions.is_empty());
}

#[test]
fn isolated_loses_its_margin_and_nothing_else() {
    let mut a = Desk::new();
    let q = a.preview(order(Side::Buy, base("0.1"), Kind::Market), "50000");
    a.place(order(Side::Buy, base("0.1"), Kind::Market), "50000")
        .unwrap();
    let before = a.cash();
    let l = a.last.as_ref().unwrap().liquidation[M];
    assert_eq!(q.liquidation, Some(l));
    // entry 50010, margin 500.1: (5001 - 500.1) / (0.1 * 0.995)
    assert_eq!(l.round_dp(2), d("45235.18"));
    assert!(a.price("45236").is_empty());
    // a gap far beyond it costs no more
    assert_eq!(a.price("30000"), [(Role::Liquidation, "filled")]);
    assert_eq!(before - a.cash(), d("500.1"));
}

#[test]
fn cross_uses_all_the_money() {
    let mut a = Desk::new();
    a.leverage("10", true).unwrap();
    a.place(order(Side::Buy, base("0.4"), Kind::Market), "50000")
        .unwrap();
    // 20004 of value on 10000: about half has to be lost
    let l = a.last.as_ref().unwrap().liquidation[M];
    assert!(l > d("25100") && l < d("25200"), "{l}");
    assert!(a.price("30000").is_empty());
    assert!(a.free() < Decimal::ONE);
    assert_eq!(a.price("20000"), [(Role::Liquidation, "filled")]);
    assert!(a.cash() < d("60"));
}

#[test]
fn leverage_is_checked() {
    let mut a = Desk::new();
    assert_eq!(a.leverage("200", false).unwrap_err(), Refused::Leverage);
    a.place(order(Side::Buy, base("1"), Kind::Market), "50000")
        .unwrap();
    assert!(matches!(
        a.leverage("2", false).unwrap_err(),
        Refused::Funds(..)
    ));
    assert_eq!(a.leverage("10", true).unwrap_err(), Refused::ModeInUse);
    a.price("49600");
    a.leverage("20", false).unwrap();
    assert_eq!(a.a.positions[M].margin, d("2500.5"));
    let r = apply(
        &a.a,
        Command::SetMargin {
            market: M.into(),
            margin: Margin {
                leverage: d("125"),
                cross: false,
            },
        },
        &Marks::from([(M.into(), d("49600"))]),
    );
    assert_eq!(r.unwrap_err(), Refused::LeverageLiquidates);
}

#[test]
fn one_order_can_close_and_turn() {
    let mut a = Desk::new();
    a.place(order(Side::Buy, base("0.1"), Kind::Market), "50000")
        .unwrap();
    let o = a
        .place(order(Side::Sell, base("0.3"), Kind::Market), "50000")
        .unwrap();
    assert!(o.changed[0].pnl.unwrap() < Decimal::ZERO);
    let p = &a.a.positions[M];
    assert_eq!((p.side, p.qty), (Side::Sell, d("0.2")));
    let mut r = order(Side::Sell, base("0.1"), Kind::Market);
    r.reduce_only = true;
    assert_eq!(a.place(r, "50000").unwrap_err(), Refused::NothingToReduce);
}

#[test]
fn how_long_orders_wait() {
    let mut a = Desk::new();
    let with = |tif, p| Intent {
        tif,
        ..order(Side::Buy, base("0.1"), limit(p))
    };
    assert_eq!(
        a.place(with(Tif::Post, "50100"), "50000").unwrap_err(),
        Refused::WouldFill
    );
    a.place(with(Tif::Post, "49000"), "50000").unwrap();
    assert_eq!(a.a.open.len(), 1);
    // moving it into the market is refused as well
    let c = Command::Amend {
        id: a.a.open[0].id,
        price: d("51000"),
        market_price: d("50000"),
        qty: None,
        now: 1,
    };
    assert_eq!(a.run(c).unwrap_err(), Refused::WouldFill);
    for tif in [Tif::Ioc, Tif::Fok] {
        let o = a.place(with(tif, "49000"), "50000").unwrap();
        assert_eq!(o.changed[0].status, Status::Cancelled);
        let o = a.place(with(tif, "50100"), "50000").unwrap();
        assert!(matches!(o.changed[0].status, Status::Filled { .. }));
    }
    assert_eq!(a.a.open.len(), 1);
}

#[test]
fn stop_limit_and_trailing_stop() {
    let mut a = Desk::new();
    a.place(
        order(
            Side::Sell,
            base("0.1"),
            Kind::StopLimit {
                trigger: d("49000"),
                price: d("48900"),
            },
        ),
        "50000",
    )
    .unwrap();
    // jumped over both prices: it waits as a limit order
    assert!(a.price("48000").is_empty());
    assert_eq!(a.a.open[0].kind, limit("48900"));
    assert_eq!(a.price("48901"), [(Role::Entry, "filled")]);

    let trail = |by: &str| Kind::Trail {
        by: d(by),
        trigger: Decimal::ZERO,
    };
    let mut i = order(Side::Buy, Size::Percent(d("100")), trail("2"));
    i.reduce_only = true;
    a.place(i, "48900").unwrap();
    let at = |a: &Desk| a.a.open[0].kind.price().unwrap();
    assert_eq!(at(&a), d("49878"));
    a.price("45000");
    a.price("45800");
    assert_eq!(at(&a), d("45900"), "it never goes back");
    // the line is moved: the distance changes with it
    a.run(Command::Amend {
        id: a.a.open[0].id,
        price: d("46258"),
        market_price: d("45800"),
        qty: None,
        now: 1,
    })
    .unwrap();
    assert!(matches!(a.a.open[0].kind, Kind::Trail { by, .. } if by == d("1")));
    assert_eq!(a.price("46300"), [(Role::Entry, "filled")]);
    assert!(a.a.positions.is_empty());
    assert_eq!(
        a.place(order(Side::Buy, base("1"), trail("80")), "50000")
            .unwrap_err(),
        Refused::Distance
    );
}

#[test]
fn spot_and_futures_share_the_money() {
    let mut a = Desk::new();
    let mut spot = order(Side::Buy, Size::Percent(d("100")), limit("49000"));
    spot.instrument = ins(false);
    a.place(spot, "50000").unwrap();
    assert!(matches!(
        a.place(order(Side::Buy, base("0.1"), Kind::Market), "50000")
            .unwrap_err(),
        Refused::Funds(..)
    ));
}

/// Whatever is traded: every cent is explained by results and fees, and a quiet price really changes nothing.
#[test]
fn the_books_always_add_up() {
    let mut seed = 11u64;
    let mut rnd = |n: u64| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    let mut liquidated = 0;
    for round in 0..60 {
        let mut a = Desk::new();
        a.leverage(["3", "20", "100"][round % 3], round % 2 == 0)
            .unwrap();
        let mut p = 50_000i64;
        for _ in 0..120 {
            p = (p + rnd(2001) as i64 - 1000).max(20_000);
            let near = |r: u64| Decimal::from(p + r as i64 - 1500);
            let side = if rnd(2) == 0 { Side::Buy } else { Side::Sell };
            let kind = match rnd(5) {
                0 => Kind::Market,
                1 => Kind::Limit {
                    price: near(rnd(3000)),
                },
                2 => Kind::Stop {
                    trigger: near(rnd(3000)),
                },
                3 => Kind::StopLimit {
                    trigger: near(rnd(3000)),
                    price: near(rnd(3000)),
                },
                _ => Kind::Trail {
                    by: Decimal::from(1 + rnd(3)),
                    trigger: Decimal::ZERO,
                },
            };
            let mut i = order(side, Size::Percent(Decimal::from(rnd(101))), kind);
            i.reduce_only = rnd(3) == 0;
            if rnd(2) == 0 && !i.reduce_only {
                i.stop_loss = Some(near(rnd(3000)));
            }
            let _ = a.place(i, &p.to_string());
            if rnd(6) == 0 {
                let g = grid(
                    side,
                    &(p - 700).to_string(),
                    &(p + 900).to_string(),
                    6,
                    Total::Quote(d("900")),
                );
                let _ = a.place_grid(g, &p.to_string());
            }
            if let Some((low, high)) = a.last.as_ref().and_then(|o| o.quiet.get(M).copied()) {
                let next = Decimal::from(p + 13);
                if low.is_none_or(|l| next > l) && high.is_none_or(|h| next < h) {
                    let before = a.a.clone();
                    a.price(&next.to_string());
                    assert_eq!(before, a.a);
                }
            }
            a.price(&p.to_string());
            for o in &a.a.open {
                assert!(!o.reduce_only || a.a.positions.contains_key(M));
            }
            let gone = |o: &openwick_trade::paper::Order| o.role == Role::Liquidation;
            liquidated += a.a.history.iter().filter(|o| gone(o)).count();
            if a.a.history.len() < 500 {
                let pnl: Decimal = a.a.history.iter().filter_map(|o| o.pnl).sum();
                let fees: Decimal = a.a.positions.values().map(|p| p.fees).sum();
                let cash = a.a.cash.get("USDT").copied().unwrap_or(d("10000"));
                assert!(
                    (cash + fees - pnl - d("10000")).abs() < d("0.0001"),
                    "{cash} {fees} {pnl}"
                );
            }
        }
    }
    assert!(liquidated > 0);
}

/// One slip of the mouse may not close a position.
#[test]
fn a_take_profit_cannot_be_dragged_across_the_price() {
    for perp in [true, false] {
        let mut a = Desk::new();
        let mut i = order(Side::Buy, base("0.05"), Kind::Market);
        i.instrument = ins(perp);
        i.take_profit = Some(d("55000"));
        a.place(i, "50000").unwrap();
        let tp = a.a.open[0].clone();
        assert_eq!(tp.role, Role::TakeProfit);
        let mut amend = |to: &str| {
            a.run(Command::Amend {
                id: tp.id,
                price: d(to),
                market_price: d("50000"),
                qty: None,
                now: 2,
            })
        };
        assert_eq!(
            amend("49000").unwrap_err(),
            Refused::TakeProfit(Side::Buy),
            "perp: {perp}"
        );
        amend("51000").unwrap();
        assert_eq!(a.a.open[0].kind, limit("51000"));
        assert_eq!(a.a.positions.len() + a.a.holdings.len(), 1);
    }
}
