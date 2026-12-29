use crate::*;
use openwick_trade::{Grid, Instrument, Kind, Side, Size, Tif};
use rust_decimal::Decimal;

/// What the exchange will use for the next order in this market.
pub(crate) fn leverage(acc: &Snapshot, symbol: &str) -> Option<Decimal> {
    let set = acc.settings.iter().find(|s| s.symbol == symbol);
    let held = acc.positions.iter().find(|p| p.symbol == symbol);
    set.and_then(|s| s.leverage)
        .or_else(|| held.and_then(|p| p.leverage))
        .filter(|x| *x > Decimal::ZERO)
}

/// The rules that hold at every exchange.
pub(crate) fn prepare(
    info: Info,
    m: &Market,
    a: &Ask,
    last: Decimal,
    acc: &Snapshot,
) -> Result<Order, String> {
    let zero = Decimal::ZERO;
    let spot = m.product == Product::Spot;
    if spot && a.dir == Dir::Short {
        return Err("Spot can only be bought and sold.".into());
    }
    let price = match a.kind {
        Kind::Market => last,
        Kind::Limit { price } => price,
        Kind::Stop { .. } | Kind::StopLimit { .. } | Kind::Trail { .. } => {
            return Err("Stop orders are not available here yet.".into())
        }
    };
    if a.tif != Tif::Gtc && !matches!(a.kind, Kind::Limit { .. }) {
        return Err("Only a limit order can wait like that.".into());
    }
    let protect = [a.take_profit, a.stop_loss];
    if price <= zero {
        return Err("Enter a price.".into());
    }
    for p in a
        .kind
        .price()
        .into_iter()
        .chain(protect.into_iter().flatten())
    {
        on_tick(m, p)?;
    }
    if protect.iter().any(Option::is_some) {
        if !info.protect {
            return Err(format!(
                "Take profit and stop loss are not available for {} yet.",
                info.name
            ));
        }
        if a.action == Action::Reduce {
            return Err("Take profit and stop loss need an opening order.".into());
        }
        sides(a.dir, price, a.take_profit, a.stop_loss)?;
    }

    let position = acc
        .positions
        .iter()
        .find(|p| p.symbol == m.symbol && p.dir == a.dir);
    let held = match (a.action, spot) {
        (Action::Open, _) => None,
        (Action::Reduce, true) => Some(free(acc, &m.base)),
        (Action::Reduce, false) => Some(position.map_or(zero, |p| p.qty)),
    };
    if held.is_some_and(|h| h <= zero) {
        return Err("There is nothing to close.".into());
    }
    let setting = acc.settings.iter().find(|s| s.symbol == m.symbol);
    let leverage = || leverage(acc, &m.symbol).ok_or("Set the leverage of this market first.");
    let part = |p: Decimal| (p.max(zero).min(Decimal::ONE_HUNDRED)) / Decimal::ONE_HUNDRED;
    let qty = match (a.size, held) {
        (Size::Base(v), _) => v,
        (Size::Quote(v), _) => v / price,
        (Size::Margin(v), None) if !spot => v * leverage()? / price,
        (Size::Margin(_), _) => return Err("Enter the size in coins or as a value.".into()),
        (Size::Percent(p), Some(h)) => h * part(p),
        // Room for the fee.
        (Size::Percent(p), None) if spot => {
            free(acc, &m.quote) * part(p) * Decimal::new(997, 3) / price
        }
        (Size::Percent(p), None) => {
            free(acc, &m.quote) * part(p) * leverage()? * Decimal::new(99, 2) / price
        }
    };
    if held.is_some_and(|h| qty > h) {
        return Err(format!(
            "You hold {} {}",
            held.unwrap_or(zero).normalize(),
            m.base
        ));
    }
    let units = m.to_units(qty);
    let qty = m.to_base(units);
    if units <= zero {
        return Err("Enter a size.".into());
    }
    if units < m.min_qty {
        return Err(format!("Minimum {} {}", m.to_base(m.min_qty), m.base));
    }
    // A small rest of a position may be closed at most exchanges; the exchange decides.
    if a.action == Action::Open && qty * price < m.min_value {
        return Err(format!("Minimum {} {}", m.min_value.normalize(), m.quote));
    }
    let max = match a.kind {
        Kind::Market => m.max_market_qty.or(m.max_qty),
        _ => m.max_qty,
    };
    if let Some(x) = max.filter(|x| units > *x) {
        return Err(format!("Maximum {} {}", m.to_base(x), m.base));
    }
    Ok(Order {
        id: sign::random_id()?,
        dir: a.dir,
        action: a.action,
        qty,
        units,
        kind: a.kind,
        tif: a.tif,
        take_profit: a.take_profit,
        stop_loss: a.stop_loss,
        last,
        hedge: acc.hedge,
        position: position.and_then(|p| p.venue_id.clone()),
        margin: position
            .and_then(|p| p.margin)
            .or_else(|| setting.and_then(|s| s.margin)),
    })
}

/// The orders of a grid, each one checked. Nothing may be sent before all of them are fine.
pub(crate) fn grid(
    info: Info,
    m: &Market,
    g: &GridAsk,
    last: Decimal,
    acc: &Snapshot,
) -> Result<Vec<Order>, String> {
    if !matches!(g.tif, Tif::Gtc | Tif::Post) {
        return Err("The orders of a grid have to wait.".into());
    }
    let buy = (g.dir == Dir::Long) == (g.action == Action::Open);
    let lev = leverage(acc, &m.symbol);
    if matches!(g.total, openwick_trade::Total::Margin(_)) && lev.is_none() {
        return Err("Set the leverage of this market first.".into());
    }
    let rungs = Grid {
        instrument: Instrument {
            id: m.symbol.clone(),
            base: m.base.clone(),
            quote: m.quote.clone(),
            tick: m.tick,
            step: m.to_base(m.step),
            min_notional: m.min_value,
            perp: m.product == Product::Linear,
        },
        side: if buy { Side::Buy } else { Side::Sell },
        from: g.from,
        to: g.to,
        count: g.count,
        total: g.total,
        skew: g.skew,
        reduce_only: g.action == Action::Reduce,
        tif: g.tif,
        take_profit: g.take_profit,
        stop_loss: g.stop_loss,
    }
    .rungs(lev.unwrap_or(Decimal::ONE))
    .map_err(|e| e.to_string())?;
    let one = |r: &openwick_trade::Rung| {
        let ask = Ask {
            market: g.market.clone(),
            dir: g.dir,
            action: g.action,
            size: Size::Base(r.qty),
            kind: Kind::Limit { price: r.price },
            tif: g.tif,
            take_profit: g.take_profit,
            stop_loss: g.stop_loss,
        };
        prepare(info, m, &ask, last, acc)
    };
    let orders: Vec<Order> = rungs.iter().map(one).collect::<Result<_, _>>()?;
    if g.action == Action::Reduce {
        let sum: Decimal = orders.iter().map(|o| o.qty).sum();
        let held = if m.product == Product::Spot {
            free(acc, &m.base)
        } else {
            let p = acc.positions.iter();
            p.filter(|p| p.symbol == m.symbol && p.dir == g.dir)
                .map(|p| p.qty)
                .sum()
        };
        if sum > held {
            return Err(format!("You hold {} {}", held.normalize(), m.base));
        }
    }
    Ok(orders)
}

pub(crate) fn free(acc: &Snapshot, asset: &str) -> Decimal {
    let all = acc.balances.iter().filter(|b| b.asset == asset);
    all.map(|b| b.free).sum()
}

/// A take profit and a stop loss on the right side of the price.
pub(crate) fn sides(
    dir: Dir,
    price: Decimal,
    tp: Option<Decimal>,
    sl: Option<Decimal>,
) -> Result<(), String> {
    let long = dir == Dir::Long;
    if tp.is_some_and(|t| (t > price) != long || t == price) {
        let w = if long { "above" } else { "below" };
        return Err(format!("Take profit must be {w} the price"));
    }
    if sl.is_some_and(|s| (s < price) != long || s == price) {
        let w = if long { "below" } else { "above" };
        return Err(format!("Stop loss must be {w} the price"));
    }
    Ok(())
}

pub(crate) fn on_tick(m: &Market, p: Decimal) -> Result<(), String> {
    if p <= Decimal::ZERO || m.tick <= Decimal::ZERO {
        return Err("Enter a price.".into());
    }
    if !(p % m.tick).is_zero() {
        return Err(format!("Price step is {}", m.tick.normalize()));
    }
    Ok(())
}
