//! Checking a command and saying in words what it will do. Nothing here changes anything at the exchange.

use super::*;

impl Connection {
    pub(super) async fn plan_place(&self, ask: &Ask) -> Result<(Show, Step), String> {
        let (m, last, acc) = self.around(&ask.market).await?;
        let o = prepare(self.info(), &m, ask, last, &acc)?;
        // Only built, not sent: what the exchange cannot do is said before the question.
        self.adapter.place(&o, &m, self.stamp())?;
        let open = o.action == Action::Open;
        if open {
            self.within_limit(worth(&o), &m)?;
        }
        let mut s = Show::new(
            format!("{} {} {}", name(&o, &m), num(o.qty), m.base),
            Weight::Order,
        );
        s.market(&m);
        s.qty = Some(o.qty);
        s.price = o.kind.price().or(Some(last));
        s.line(
            "Price",
            match o.kind.price() {
                Some(p) => num(p),
                None => format!("Market, now {}", num(last)),
            },
        );
        match o.tif {
            Tif::Gtc => {}
            Tif::Ioc => s.line("Waits", "No, fills at once"),
            Tif::Fok => s.line("Waits", "No, all or nothing"),
            Tif::Post => s.line("Waits", "Only as maker"),
        }
        let value = o.qty * o.kind.price().unwrap_or(last);
        if open {
            opening(&mut s, &m, &acc, value, (o.stop_loss, o.margin));
        } else {
            s.value = Some(value);
            s.line("Value", format!("{} {}", value.round_dp(2), m.quote));
        }
        guards_line(&mut s, o.take_profit, o.stop_loss);
        if open && m.product == Product::Linear {
            let held = |d| position(&acc, &m.symbol, d).ok().map(|p| num(p.qty));
            let (same, other) = match o.dir {
                Dir::Long => (held(Dir::Long), held(Dir::Short).map(|q| ("short", q))),
                Dir::Short => (held(Dir::Short), held(Dir::Long).map(|q| ("long", q))),
            };
            if let (Some((word, q)), false) = (other, acc.hedge) {
                s.warnings.push(format!(
                    "You are {word} {q} {}. This closes that first.",
                    m.base
                ));
            }
            if same.is_some() && (o.take_profit.is_some() || o.stop_loss.is_some()) {
                s.warnings
                    .push("This can replace the take profit and stop loss you have.".into());
            }
        }
        if let Some(p) = o.kind.price() {
            far(&mut s, p, last);
        }
        Ok((s, Step::Place(m, o)))
    }

    pub(super) async fn plan_grid(&self, g: &GridAsk) -> Result<(Show, Step), String> {
        let (m, last, acc) = self.around(&g.market).await?;
        let orders = grid(self.info(), &m, g, last, &acc)?;
        let price = |o: &Order| o.kind.price().unwrap_or(last);
        let value: Decimal = orders.iter().map(|o| o.qty * price(o)).sum();
        let qty: Decimal = orders.iter().map(|o| o.qty).sum();
        let first = orders.first().ok_or("Enter a size.")?;
        self.adapter.place(first, &m, self.stamp())?;
        let open = g.action == Action::Open;
        if open {
            self.within_limit(orders.iter().map(worth).sum(), &m)?;
        }
        let mut s = Show::new(
            format!(
                "{} {} {} in {} orders",
                name(first, &m),
                num(qty),
                m.base,
                orders.len()
            ),
            Weight::Order,
        );
        s.market(&m);
        let ends = (g.from.min(g.to), g.from.max(g.to));
        s.line("Prices", format!("{} to {}", num(ends.0), num(ends.1)));
        s.qty = Some(qty);
        s.price = (!qty.is_zero()).then(|| value / qty);
        s.rungs = orders.iter().map(|o| (price(o), o.qty)).collect();
        if open {
            opening(&mut s, &m, &acc, value, (g.stop_loss, first.margin));
            let (cost, have) = (s.margin.unwrap_or(value), free(&acc, &m.quote));
            let known = m.product == Product::Spot || s.margin.is_some();
            if known && cost > have {
                return Err(format!("You have {} {} free", have.round_dp(2), m.quote));
            }
        } else {
            s.value = Some(value);
            s.line("Value", format!("{} {}", value.round_dp(2), m.quote));
        }
        guards_line(&mut s, g.take_profit, g.stop_loss);
        let buy = first.side() == Side::Buy;
        let now = orders
            .iter()
            .filter(|o| {
                if buy {
                    price(o) >= last
                } else {
                    price(o) <= last
                }
            })
            .count();
        if now > 0 {
            s.warnings.push(if g.tif == Tif::Post {
                format!("{now} would fill at once and be refused.")
            } else {
                format!("{now} will fill at once.")
            });
        }
        Ok((s, Step::Grid(m, orders)))
    }

    pub(super) async fn plan_amend(
        &self,
        id: &str,
        price: Option<Decimal>,
        qty: Option<Decimal>,
    ) -> Result<(Show, Step), String> {
        let acc = self.snapshot(None).await?;
        let o = acc.orders.iter().find(|o| o.venue_id == id);
        let o = o.ok_or("This order is no longer open.")?.clone();
        let old = match o.price {
            Some(p) if o.plain => p,
            _ => return Err("This order can only be cancelled.".into()),
        };
        let (m, last, acc) = self.around(&o.market).await?;
        let price = price.unwrap_or(old);
        on_tick(&m, price)?;
        let units = m.to_units(qty.unwrap_or(o.qty));
        let qty = m.to_base(units);
        if qty <= o.filled {
            return Err(format!("{} {} is filled already", num(o.filled), m.base));
        }
        if units < m.min_qty || (!o.reduce && qty * price < m.min_value) {
            return Err("This size is too small.".into());
        }
        if let Some(x) = m.max_qty.filter(|x| units > *x) {
            return Err(format!("Maximum {} {}", num(m.to_base(x)), m.base));
        }
        if !o.reduce {
            // Selling coins on spot is an exit.
            if m.product == Product::Linear || o.side == Side::Buy {
                self.within_limit(qty * price.max(last), &m)?;
            }
            // Moving an order may not leave its own protection on the wrong side.
            let dir = if o.side == Side::Buy {
                Dir::Long
            } else {
                Dir::Short
            };
            sides(dir, price, o.take_profit, o.stop_loss)?;
        }
        let mut s = Show::new(
            format!(
                "Change {} order for {}",
                side(o.side).to_lowercase(),
                m.base
            ),
            Weight::Move,
        );
        s.market(&m);
        let change = |a: Decimal, b: Decimal| {
            if a == b {
                num(b)
            } else {
                format!("{} to {}", num(a), num(b))
            }
        };
        s.line("Price", change(old, price));
        s.line("Size", format!("{} {}", change(o.qty, qty), m.base));
        s.qty = Some(qty);
        s.price = Some(price);
        s.value = Some(qty * price);
        s.line(
            "Value",
            format!("{} {}", (qty * price).round_dp(2), m.quote),
        );
        far(&mut s, price, last);
        let crosses = if o.side == Side::Buy {
            price >= last
        } else {
            price <= last
        };
        if crosses {
            s.warnings.push(if o.post {
                "This price is not possible for an order that only waits.".into()
            } else {
                "This fills at once.".into()
            });
        }
        // Bigger, filled at once or far away: that is as good as a new order.
        if qty > o.qty || !s.warnings.is_empty() {
            s.weight = Weight::Order;
        }
        if acc.partial {
            s.warnings
                .push("You have more orders than Openwick can read.".into());
        }
        Ok((
            s,
            Step::Amend {
                market: m,
                order: o,
                units,
                price,
            },
        ))
    }

    pub(super) async fn plan_protect(
        &self,
        symbol: &str,
        dir: Dir,
        tp: Option<Decimal>,
        sl: Option<Decimal>,
    ) -> Result<(Show, Step), String> {
        let key = MarketKey {
            symbol: symbol.into(),
            product: Product::Linear,
        };
        let (m, last, acc) = self.around(&key).await?;
        let p = position(&acc, symbol, dir)?;
        if self.info().guard == Guard::None {
            return Err(format!("This is not built for {} yet.", self.info().name));
        }
        for p in [tp, sl].into_iter().flatten() {
            on_tick(&m, p)?;
        }
        sides(dir, last, tp, sl)?;
        let mut s = Show::new(
            format!(
                "{} {} {}",
                if dir == Dir::Long { "Long" } else { "Short" },
                num(p.qty),
                m.base
            ),
            Weight::Move,
        );
        s.market(&m);
        for (n, old, new) in [
            ("Take profit", p.take_profit, tp),
            ("Stop loss", p.stop_loss, sl),
        ] {
            match (old, new) {
                (None, None) => {}
                (Some(o), None) => {
                    s.line(n, format!("{} removed", num(o)));
                    s.weight = Weight::Order;
                    if n == "Stop loss" {
                        s.warnings.push("No stop loss.".into());
                    }
                }
                (Some(o), Some(x)) if o != x => s.line(n, format!("{} to {}", num(o), num(x))),
                (_, Some(x)) => s.line(n, num(x)),
            }
            let Some(x) = new.filter(|_| new != old) else {
                continue;
            };
            if (x - last).abs() * Decimal::from(200) < last {
                s.weight = Weight::Order;
                s.warnings
                    .push(format!("{n} is very close to {}.", num(last)));
            }
            let weaker = old.is_some_and(|o| if dir == Dir::Long { x < o } else { x > o });
            if n == "Stop loss" && weaker {
                s.weight = Weight::Order;
                s.warnings.push("This allows a bigger loss.".into());
            }
        }
        Ok((
            s,
            Step::Protect {
                market: m,
                dir,
                tp,
                sl,
            },
        ))
    }

    pub(super) async fn plan_leverage(
        &self,
        symbol: &str,
        x: Decimal,
        margin: Margin,
    ) -> Result<(Show, Step), String> {
        let info = self.info();
        if !info.leverage {
            return Err(format!("This is not built for {} yet.", info.name));
        }
        let key = MarketKey {
            symbol: symbol.into(),
            product: Product::Linear,
        };
        let (m, _, acc) = self.around(&key).await?;
        if x < Decimal::ONE || m.max_leverage.is_some_and(|max| x > max) {
            let max = m.max_leverage.map_or("the maximum".into(), num);
            return Err(format!("Leverage must be between 1 and {max}"));
        }
        let now = acc.settings.iter().find(|s| s.symbol == symbol);
        // Says no here already when the exchange cannot do it.
        self.adapter.set_leverage(&m, (x, margin), now, acc.hedge)?;
        let mut s = Show::new(format!("Leverage for {}", m.symbol), Weight::Order);
        if let Some(n) = now {
            let old = n.leverage.map_or("?".into(), num);
            s.line("Now", format!("{old}x {}", n.margin.map_or("", mode)));
        }
        s.line("New", format!("{}x {}", num(x), mode(margin)));
        if acc.positions.iter().any(|p| p.symbol == symbol) {
            s.warnings
                .push("This also changes your open position.".into());
        }
        Ok((s, Step::Leverage(m, x, margin)))
    }

    pub(super) async fn plan_reverse(
        &self,
        symbol: &str,
        dir: Dir,
    ) -> Result<(Show, Step), String> {
        let key = MarketKey {
            symbol: symbol.into(),
            product: Product::Linear,
        };
        let (m, last, acc) = self.around(&key).await?;
        let p = position(&acc, symbol, dir)?;
        let ask = |dir, action, size| Ask {
            market: key.clone(),
            dir,
            action,
            size,
            kind: Kind::Market,
            tif: Tif::Gtc,
            take_profit: None,
            stop_loss: None,
        };
        let other = if dir == Dir::Long {
            Dir::Short
        } else {
            Dir::Long
        };
        let all = Size::Percent(Decimal::ONE_HUNDRED);
        let close = prepare(self.info(), &m, &ask(dir, Action::Reduce, all), last, &acc)?;
        let open = prepare(
            self.info(),
            &m,
            &ask(other, Action::Open, Size::Base(p.qty)),
            last,
            &acc,
        )?;
        self.within_limit(worth(&open), &m)?;
        let mut s = Show::new(format!("Reverse {} {}", num(p.qty), m.base), Weight::Order);
        let word = |d| if d == Dir::Long { "Long" } else { "Short" };
        s.line("Position", format!("{} to {}", word(dir), word(other)));
        s.line("Price", format!("Market, now {}", num(last)));
        s.qty = Some(open.qty);
        s.price = Some(last);
        opening(&mut s, &m, &acc, open.qty * last, (None, open.margin));
        Ok((
            s,
            Step::Reverse {
                market: m,
                close,
                open,
            },
        ))
    }

    pub(super) async fn plan_cancel(
        &self,
        title: &str,
        all: Pick,
        pick: impl Fn(&OpenOrder) -> bool,
    ) -> Result<(Show, Step), String> {
        let acc = self.snapshot(None).await?;
        let orders: Vec<_> = acc.orders.into_iter().filter(pick).collect();
        // While a grid is being placed there may be nothing to see yet, and stopping it is the point.
        let placing = !matches!(all, Pick::These) && self.journal.try_lock().is_err();
        if orders.is_empty() && !placing {
            return Err("This order is no longer open.".into());
        }
        let mut s = Show::new(title.into(), Weight::Cancel);
        s.line("Orders", orders.len().to_string());
        let markets: std::collections::BTreeSet<_> =
            orders.iter().map(|o| o.market.symbol.as_str()).collect();
        s.line(
            if markets.len() == 1 {
                "Market"
            } else {
                "Markets"
            },
            markets.into_iter().collect::<Vec<_>>().join(", "),
        );
        // Everything that is not surely a waiting order may protect a position. Exchanges have more kinds of those than
        // are known here.
        if orders.iter().any(|o| !o.waits()) {
            s.weight = Weight::Order;
            let what = if orders.iter().any(|o| !o.plain && o.stop_loss.is_some()) {
                "This removes a stop loss."
            } else if orders.iter().any(|o| !o.plain && o.take_profit.is_some()) {
                "This removes a take profit."
            } else {
                "This removes an order that can close a position."
            };
            s.warnings.push(what.into());
        }
        Ok((s, Step::Cancel(orders, all)))
    }
}
