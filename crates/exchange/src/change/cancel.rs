//! Cancelling orders.

use super::*;

impl Connection {
    /// Cancels until the exchange shows none of them any more: more may have come since the plan, and some exchanges only
    /// show a part of a long list.
    pub(super) async fn clear(&self, planned: &[OpenOrder], pick: &Pick) -> Result<Done, String> {
        // What protects a position is only cancelled when the user was told.
        let told = |o: &OpenOrder| planned.iter().any(|p| p.venue_id == o.venue_id);
        let who = self.info().name;
        let (mut why, mut left, mut stuck) = (String::new(), 0, 0);
        for round in 0..40 {
            if round > 0 {
                let ms = LOOKUPS[stuck.min(LOOKUPS.len() - 1)];
                self.clock.wait(Duration::from_millis(ms)).await;
            }
            let s = self.snapshot(None).await.map_err(|e| {
                format!("{who} did not confirm this. Look at your open orders there. {e}")
            })?;
            let (all, kept): (Vec<_>, Vec<_>) = s
                .orders
                .into_iter()
                .filter(|o| pick.takes(o))
                // Our own number says that a waiting order is part of the grid, also when it closes something.
                .partition(|o| o.plain && !o.trigger || told(o));
            if all.is_empty() {
                return Ok(if s.partial || !kept.is_empty() {
                    Done::Unknown {
                        note: format!("Not all orders could be checked. Look at {who}."),
                    }
                } else {
                    Done::ok()
                });
            }
            left = all.len();
            let mut gone = 0;
            for (n, o) in all.iter().enumerate() {
                if n > 0 {
                    self.clock
                        .wait(Duration::from_millis(self.info().pace))
                        .await;
                }
                let sent = match self.call(&self.adapter.cancel(o)).await {
                    Ok(v) => self.adapter.read_cancelled(&v).map_err(Sent::No),
                    Err(e) => Err(e),
                };
                match sent {
                    Ok(()) => gone += 1,
                    Err(e) => why = e.text(),
                }
            }
            // One that is already gone can stay in the list for a moment.
            stuck = if gone > 0 { 0 } else { stuck + 1 };
            if stuck == LOOKUPS.len() {
                break;
            }
        }
        Ok(Done::no(format!("{left} orders are still open. {why}")))
    }

    pub(super) async fn cancel(&self, orders: &[OpenOrder]) -> Result<Done, String> {
        let mut failed = vec![];
        for (n, o) in orders.iter().enumerate() {
            if n > 0 {
                self.clock
                    .wait(Duration::from_millis(self.info().pace))
                    .await;
            }
            let sent = match self.call(&self.adapter.cancel(o)).await {
                Ok(v) => self.adapter.read_cancelled(&v).map_err(Sent::No),
                Err(e) => Err(e),
            };
            if let Err(e) = sent {
                failed.push((o, e.text()));
            }
        }
        let Some((_, why)) = failed.first() else {
            return Ok(Done::ok());
        };
        // An order that is gone cannot be cancelled, which is just as good.
        let still = match self.snapshot(None).await {
            Ok(s) => failed
                .iter()
                .filter(|(o, _)| {
                    s.orders
                        .iter()
                        .any(|x| x.venue_id == o.venue_id && x.trigger == o.trigger)
                })
                .count(),
            Err(_) => {
                return Ok(Done::Unknown {
                    note: format!("{} did not confirm this.", self.info().name),
                })
            }
        };
        Ok(match (still, orders.len()) {
            (0, _) => Done::ok(),
            (_, 1) => Done::no(why.clone()),
            (n, all) => Done::no(format!("{n} of {all} orders are still open. {why}")),
        })
    }
}
