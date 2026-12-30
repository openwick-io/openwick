//! Sending, moving and replacing orders, the leverage, and turning a position around.

use super::*;

impl Connection {
    /// One after another. The first one that is not accepted ends it.
    pub(super) async fn run_grid(
        &self,
        j: &mut Journal,
        m: &Market,
        orders: &[Order],
    ) -> Result<Done, String> {
        let id = sign::random_id()?;
        for (n, o) in orders.iter().enumerate() {
            if n > 0 {
                self.clock
                    .wait(Duration::from_millis(self.info().pace))
                    .await;
            }
            let so_far = |why: &str| format!("{n} of {} orders placed. {why}", orders.len());
            if self.stop.load(Ordering::SeqCst) {
                return Ok(Done::Accepted {
                    note: Some(so_far("Stopped.")),
                });
            }
            match self.send(j, m, o, Some(&id)).await {
                Ok(Submit::Accepted { .. }) => {}
                Ok(Submit::Rejected { reason }) if n == 0 => return Ok(Done::no(reason)),
                Ok(Submit::Rejected { reason }) => {
                    return Ok(Done::Accepted {
                        note: Some(so_far(&reason)),
                    })
                }
                Ok(Submit::Unknown { note }) => {
                    return Ok(Done::Unknown {
                        note: so_far(&format!("The next one is not clear: {note}")),
                    })
                }
                Err(e) if n == 0 => return Err(e),
                Err(e) => {
                    return Ok(Done::Accepted {
                        note: Some(so_far(&e)),
                    })
                }
            }
        }
        Ok(Done::ok())
    }

    /// A change says the final state, so repeating it does no harm, and the account itself shows whether it worked.
    /// `good` answers that; `None` = still the old state.
    pub(super) async fn confirm(
        &self,
        m: &Market,
        sent: Result<(), Sent>,
        good: impl Fn(&Snapshot) -> bool,
    ) -> Done {
        // A clear no: one look is enough, because "nothing to change" is an error at some exchanges.
        let (waits, said): (&[u64], _) = match &sent {
            Err(Sent::No(why)) => (&[0], Some(why.clone())),
            Err(Sent::Maybe(why)) => (&LOOKUPS, Some(why.clone())),
            Ok(()) => (&LOOKUPS, None),
        };
        let mut read = false;
        for ms in waits {
            self.clock.wait(Duration::from_millis(*ms)).await;
            if let Ok(s) = self.account(Some(m)).await {
                read = true;
                if good(&s) {
                    return Done::ok();
                }
            }
        }
        let who = self.info().name;
        match (read, said) {
            (true, Some(why)) => Done::no(why),
            (true, None) => Done::no(format!("{who} did not make this change.")),
            (false, _) => Done::Unknown {
                note: format!("{who} did not confirm this. Look at your account."),
            },
        }
    }

    pub(super) async fn amend(
        &self,
        m: &Market,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
    ) -> Result<Done, String> {
        let call = self.adapter.amend(o, units, price, m, self.stamp())?;
        let sent = match self.call(&call).await {
            Ok(v) => self.adapter.read_amended(&v).map_err(Sent::No),
            Err(e) => Err(e),
        };
        let qty = m.to_base(units);
        let refused = matches!(sent, Err(Sent::No(_)));
        let find = |s: &Snapshot| {
            // Some exchanges give a changed order a new number.
            let same = |x: &&OpenOrder| {
                x.venue_id == o.venue_id || (o.client_id.is_some() && x.client_id == o.client_id)
            };
            s.orders.iter().find(same).cloned()
        };
        let done = self
            .confirm(m, sent, |s| match find(s) {
                Some(x) => x.price == Some(price) && x.qty == qty,
                // Filled, or cancelled by the change. There is nothing left to wait for.
                None => !refused && !s.partial,
            })
            .await;
        if done == Done::ok() {
            let s = self.account(Some(m)).await;
            if s.is_ok_and(|s| find(&s).is_none()) {
                return Ok(Done::Accepted {
                    note: Some("The order is no longer open.".into()),
                });
            }
        }
        Ok(done)
    }

    /// For exchanges that cannot change an order. The new one is only sent when the old one is certainly gone.
    pub(super) async fn replace(
        &self,
        j: &mut Journal,
        m: &Market,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
    ) -> Result<Done, String> {
        let v = match self.call(&self.adapter.cancel(o)).await {
            Ok(v) => v,
            Err(Sent::No(why)) => return Ok(Done::no(why)),
            Err(Sent::Maybe(_)) => {
                return Ok(Done::Unknown {
                    note: "Not clear if the old order is cancelled. No new one was sent.".into(),
                })
            }
        };
        let gone = self.adapter.read_cancelled(&v);
        let (Ok(()), Some(filled)) = (gone, self.adapter.cancelled_fill(&v)) else {
            return Ok(Done::Unknown {
                note: "Not clear if the old order is cancelled. No new one was sent.".into(),
            });
        };
        // It may have filled a bit more on the way.
        let rest = m.to_units(m.to_base(units) - filled);
        let lost = |why: &str| Done::no(format!("The old order is cancelled. {why}"));
        if rest < m.min_qty || m.to_base(rest) * price < m.min_value || rest.is_zero() {
            return Ok(lost("The rest is too small for a new one."));
        }
        let new = Order {
            id: sign::random_id()?,
            dir: if m.product == Product::Spot || o.side == Side::Buy {
                Dir::Long
            } else {
                Dir::Short
            },
            action: if m.product == Product::Spot && o.side == Side::Sell {
                Action::Reduce
            } else {
                Action::Open
            },
            qty: m.to_base(rest),
            units: rest,
            kind: Kind::Limit { price },
            tif: if o.post { Tif::Post } else { Tif::Gtc },
            take_profit: None,
            stop_loss: None,
            last: price,
            hedge: false,
            margin: None,
            position: None,
        };
        Ok(match self.send(j, m, &new, o.grid.as_deref()).await? {
            Submit::Accepted { .. } => Done::ok(),
            Submit::Rejected { reason } => lost(&format!("The new one was refused: {reason}")),
            Submit::Unknown { note } => Done::Unknown {
                note: format!("The old order is cancelled. The new one is not clear: {note}"),
            },
        })
    }

    pub(super) async fn all(&self, calls: Vec<Call>) -> Result<(), Sent> {
        for c in &calls {
            self.call(c).await?;
        }
        Ok(())
    }

    pub(super) async fn set(
        &self,
        j: &Journal,
        m: &Market,
        x: Decimal,
        margin: Margin,
    ) -> Result<Done, String> {
        let acc = self.account(Some(m)).await?;
        let of = |s: &Snapshot| s.settings.iter().find(|s| s.symbol == m.symbol).cloned();
        let good =
            |s: &Snapshot| of(s).is_some_and(|s| s.leverage == Some(x) && s.margin == Some(margin));
        if good(&acc) {
            return Ok(Done::ok());
        }
        let calls = self
            .adapter
            .set_leverage(m, (x, margin), of(&acc).as_ref(), acc.hedge)?;
        let sent = self.all(calls).await;
        let before = self.choose_margin(j, &m.symbol, Some(margin));
        let done = self.confirm(m, sent, good).await;
        if done != Done::ok() {
            self.choose_margin(j, &m.symbol, before);
        }
        Ok(done)
    }

    pub(super) async fn turn(
        &self,
        j: &mut Journal,
        m: &Market,
        close: &Order,
        open: &Order,
    ) -> Result<Done, String> {
        let start = self.clock.now();
        // Read before closing: afterwards nothing shows any more that they belonged to the position.
        let before = self.account(Some(m)).await?;
        let p = position(&before, &m.symbol, close.dir)?;
        let guards: Vec<_> = before.orders.iter().filter(|o| o.guards(p)).collect();
        match self.send(j, m, close, None).await? {
            Submit::Accepted { .. } => {}
            other => return Ok(other.into()),
        }
        let mut flat = None;
        for ms in LOOKUPS {
            self.clock.wait(Duration::from_millis(ms)).await;
            if let Ok(s) = self.account(Some(m)).await {
                if position(&s, &m.symbol, close.dir).is_err() {
                    flat = Some(s);
                    break;
                }
            }
        }
        let Some(acc) = flat else {
            return Ok(Done::no(
                "The position is not fully closed, so no new one was opened.",
            ));
        };
        // A take profit or stop loss that was left behind would hit a later position.
        let left = acc
            .orders
            .iter()
            .filter(|o| o.trigger && guards.iter().any(|g| g.venue_id == o.venue_id));
        let closed = |why: String| format!("The position is closed. {why}");
        for o in left {
            let _ = self.call(&self.adapter.cancel(o)).await;
        }
        // For example when the computer slept in between.
        if self.clock.now() - start > TURN_AGE {
            return Ok(Done::no(closed(
                "That took too long, so no new one was opened.".into(),
            )));
        }
        Ok(match self.send(j, m, open, None).await? {
            Submit::Accepted { .. } => Done::ok(),
            Submit::Rejected { reason } => {
                Done::no(closed(format!("The new one was refused: {reason}")))
            }
            Submit::Unknown { note } => Done::Unknown {
                note: closed(format!("The new one is not clear: {note}")),
            },
        })
    }
}
