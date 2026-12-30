//! Take profit and stop loss of a position.

use super::*;

impl Connection {
    /// Take profit and stop loss of a position.
    pub(super) async fn guard(
        &self,
        m: &Market,
        dir: Dir,
        tp: Option<Decimal>,
        sl: Option<Decimal>,
    ) -> Result<Done, String> {
        let acc = self.account(Some(m)).await?;
        let p = position(&acc, &m.symbol, dir)?;
        let have: Vec<OpenOrder> = acc.orders.iter().filter(|o| o.guards(p)).cloned().collect();
        let good = |s: &Snapshot| match position(s, &m.symbol, dir) {
            Ok(p) => {
                // Every one of them, so that no old one stays behind.
                let all = || s.orders.iter().filter(|o| o.guards(p));
                (p.take_profit, p.stop_loss) == (tp, sl)
                    && all().all(|o| o.take_profit.is_none() || o.take_profit == tp)
                    && all().all(|o| o.stop_loss.is_none() || o.stop_loss == sl)
            }
            Err(_) => true,
        };
        if good(&acc) {
            return Ok(Done::ok());
        }
        let calls = |tp, sl, have: &[OpenOrder]| -> Result<Vec<Call>, String> {
            self.adapter.protect(&Protect {
                market: m,
                position: p,
                hedge: acc.hedge,
                take_profit: tp,
                stop_loss: sl,
                have,
                id: &sign::random_id()?,
            })
        };
        let sent = match self.info().guard {
            Guard::None => return Err("This is not built yet.".into()),
            Guard::Set => self.all(calls(tp, sl, &have)?).await,
            Guard::Swap => {
                let sent = self.all(calls(tp, sl, &have)?).await;
                if sent.is_ok() && (tp.is_some() || sl.is_some()) {
                    self.drop_old_guards(m, dir, (tp, sl)).await
                } else {
                    sent
                }
            }
            Guard::Replace => {
                let mut sent = Ok(());
                // The stop loss first: if something fails, it fails while the rest is still as it was.
                for (is_sl, want) in [(true, sl), (false, tp)] {
                    let of = |o: &&OpenOrder| {
                        if is_sl {
                            o.stop_loss.is_some()
                        } else {
                            o.take_profit.is_some()
                        }
                    };
                    let old: Vec<&OpenOrder> = have.iter().filter(of).collect();
                    let was = old
                        .first()
                        .and_then(|o| if is_sl { o.stop_loss } else { o.take_profit });
                    if was == want && old.len() < 2 {
                        continue;
                    }
                    let put = |x: Option<Decimal>| match (x, is_sl) {
                        (None, _) => Ok(vec![]),
                        (x, true) => calls(None, x, &[]),
                        (x, false) => calls(x, None, &[]),
                    };
                    let (new, back) = (put(want)?, put(was)?);
                    sent = self
                        .all(old.iter().map(|o| self.adapter.cancel(o)).collect())
                        .await;
                    if sent.is_ok() {
                        sent = self.all(new).await;
                        if matches!(sent, Err(Sent::No(_))) {
                            // Better the old one than none.
                            let _ = self.all(back).await;
                        }
                    }
                    if sent.is_err() {
                        break;
                    }
                }
                sent
            }
        };
        let done = self.confirm(m, sent, good).await;
        if done == Done::ok() || (sl.is_none() && p.stop_loss.is_none()) {
            return Ok(done);
        }
        // The one thing nobody may overlook.
        let now = self.account(Some(m)).await;
        Ok(match now {
            Ok(s) if position(&s, &m.symbol, dir).is_ok_and(|p| p.stop_loss.is_none()) => {
                let why = match done {
                    Done::Rejected { reason } => reason,
                    Done::Unknown { note } => note,
                    Done::Accepted { note } => note.unwrap_or_default(),
                };
                if sl.is_some() && self.stop_again(m, dir, [sl, p.stop_loss]).await {
                    // Which one it is, is read from the account.
                    let now = self.account(Some(m)).await;
                    return Ok(if now.is_ok_and(|s| good(&s)) {
                        Done::ok()
                    } else {
                        Done::no(format!("{why} The position still has a stop loss."))
                    });
                }
                Done::no(format!("This position has no stop loss now. {why}"))
            }
            _ => done,
        })
    }

    /// The stop loss got lost on the way, for whatever reason. Tries these prices until one is there.
    async fn stop_again(&self, m: &Market, dir: Dir, prices: [Option<Decimal>; 2]) -> bool {
        for x in prices.into_iter().flatten() {
            let Ok(acc) = self.account(Some(m)).await else {
                return false;
            };
            let Ok(p) = position(&acc, &m.symbol, dir) else {
                return false;
            };
            if p.stop_loss.is_some() {
                return true;
            }
            let have: Vec<OpenOrder> = acc.orders.iter().filter(|o| o.guards(p)).cloned().collect();
            let Ok(id) = sign::random_id() else {
                return false;
            };
            // Where each has its own order, the take profit is not touched.
            let alone = matches!(self.info().guard, Guard::Replace);
            let calls = self.adapter.protect(&Protect {
                market: m,
                position: p,
                hedge: acc.hedge,
                take_profit: if alone { None } else { p.take_profit },
                stop_loss: Some(x),
                have: &have,
                id: &id,
            });
            let Ok(calls) = calls else {
                return false;
            };
            let sent = self.all(calls).await;
            let there =
                |s: &Snapshot| position(s, &m.symbol, dir).is_ok_and(|p| p.stop_loss.is_some());
            if self.confirm(m, sent, there).await == Done::ok() {
                return true;
            }
        }
        false
    }

    /// Cancels what is left of the old take profit and stop loss, but never before the new one is there.
    async fn drop_old_guards(
        &self,
        m: &Market,
        dir: Dir,
        want: (Option<Decimal>, Option<Decimal>),
    ) -> Result<(), Sent> {
        for ms in LOOKUPS {
            self.clock.wait(Duration::from_millis(ms)).await;
            let Ok(s) = self.account(Some(m)).await else {
                continue;
            };
            let Ok(p) = position(&s, &m.symbol, dir) else {
                return Ok(());
            };
            let all: Vec<_> = s.orders.iter().filter(|o| o.guards(p)).collect();
            let new = all.iter().find(|o| (o.take_profit, o.stop_loss) == want);
            if let Some(new) = new {
                let old = all.iter().filter(|o| o.venue_id != new.venue_id);
                return self
                    .all(old.map(|o| self.adapter.cancel(o)).collect())
                    .await;
            }
        }
        Ok(())
    }
}
