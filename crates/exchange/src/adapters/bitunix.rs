//! Bitunix futures. Its spot API has no order id of our own, so a lost answer could never be cleared up: left out.

use crate::*;
use openwick_trade::{Kind, Side, Tif};
use rust_decimal::Decimal;
use serde_json::{json, Value};

pub struct Bitunix;

const HOST: &str = "https://fapi.bitunix.com";
const API: &str = "/api/v1/futures";

/// Two rounds of plain SHA-256. `query` is keys and values without any signs between them.
pub fn signature(k: &Keys, nonce: &str, ms: &str, query: &str, body: &str) -> String {
    let first = sign::hex(&sign::sha256(
        format!("{nonce}{ms}{}{query}{body}", k.key.as_str()).as_bytes(),
    ));
    sign::hex(&sign::sha256(
        format!("{first}{}", k.secret.as_str()).as_bytes(),
    ))
}

/// Not in here: network errors, "in progress" (10009) and the duplicate id (30042).
fn is_final(code: i64) -> bool {
    matches!(
        code,
        10002 | 10003 | 10008 | 10010 | 20001..=20005 | 20008 | 20011..=20015 | 30001..=30005 | 30013..=30041 | 40008
    )
}

fn dir(v: &Value) -> Option<Dir> {
    match v.as_str()? {
        "LONG" | "BUY" => Some(Dir::Long),
        "SHORT" | "SELL" => Some(Dir::Short),
        _ => None,
    }
}

fn margin(v: &Value) -> Option<Margin> {
    match v.as_str()? {
        "ISOLATION" => Some(Margin::Isolated),
        "CROSS" => Some(Margin::Cross),
        _ => None,
    }
}

impl Adapter for Bitunix {
    fn info(&self) -> Info {
        Info {
            id: "bitunix",
            name: "Bitunix",
            passphrase: false,
            demo: false,
            spot: false,
            futures: true,
            protect: true,
            guard: Guard::Set,
            replace: false,
            leverage: true,
            margin_mode: true,
            pace: 100,
            serial: false,
        }
    }

    fn request(&self, c: &Call, k: Option<&Keys>, at: Stamp, _: Env) -> Result<Request, String> {
        let query = encode(&c.params);
        let body = c.json.as_ref().map(Value::to_string).unwrap_or_default();
        let mut headers = vec![("Content-Type", "application/json".into())];
        if let Some(k) = k {
            let mut sorted: Vec<_> = c.params.iter().map(|(k, v)| format!("{k}{v}")).collect();
            sorted.sort();
            let (nonce, ms) = (format!("{:032x}", at.nonce), at.ms.to_string());
            let sig = signature(k, &nonce, &ms, &sorted.concat(), &body);
            headers.extend([
                ("api-key", k.key.to_string()),
                ("nonce", nonce),
                ("timestamp", ms),
                ("sign", sig),
                ("language", "en-US".into()),
            ]);
        }
        let mark = if query.is_empty() { "" } else { "?" };
        Ok(Request {
            method: c.method,
            url: format!("{HOST}{API}{}{mark}{query}", c.path),
            headers,
            body,
        })
    }
    fn is_demo(&self, _: &Request) -> bool {
        false
    }

    fn open(&self, status: u16, body: &str) -> Result<Value, Fault> {
        let error = || Fault::Unclear(format!("Bitunix answered with an error ({status})."));
        let mut v: Value = serde_json::from_str(body).map_err(|_| error())?;
        let words = text(&v["msg"]);
        let known = match v["code"].as_i64().ok_or_else(error)? {
            0 if status == 200 => return Ok(v["data"].take()),
            403 => "This API key may not do that.",
            10004 => "This API key is limited to other IP addresses.",
            10005 | 10006 => "Too many requests. Wait a moment.",
            10007 => "The API key or secret is wrong.",
            10011 => "The clock of this computer is wrong.",
            c if is_final(c) => return Err(Fault::Refused(words)),
            c => return Err(Fault::Unclear(format!("{words} ({c})"))),
        };
        Err(Fault::Refused(known.into()))
    }

    fn markets(&self) -> Vec<Call> {
        vec![Call::get("/market/trading_pairs", &[])]
    }
    fn read_markets(&self, a: &[Value]) -> Vec<Market> {
        let digits = |v: &Value| v.as_u64().and_then(|d| u32::try_from(d).ok()).map(step);
        let one = |v: &Value| {
            let (symbol, quote) = (v["symbol"].as_str()?, v["quote"].as_str()?);
            // Contracts in USD are paid in coins and count in dollars, whatever the documentation says: "1000 DOGE" would
            // become 1000 dollars. Those in USDC use a balance that is not read here.
            if quote != "USDT" {
                return None;
            }
            Some(Market {
                symbol: symbol.into(),
                product: Product::Linear,
                // Not the `base` field: for 1000PEPEUSDT it says PEPE, but one unit is 1000 PEPE.
                base: symbol.strip_suffix(quote)?.into(),
                quote: quote.into(),
                tick: digits(&v["quotePrecision"])?,
                contract: Decimal::ONE,
                step: digits(&v["basePrecision"])?,
                min_qty: some(&v["minTradeVolume"]).unwrap_or_default(),
                max_qty: some(&v["maxLimitOrderVolume"]),
                max_market_qty: some(&v["maxMarketOrderVolume"]),
                min_value: Decimal::ZERO,
                max_leverage: some(&v["maxLeverage"]),
                open: v["symbolStatus"] == "OPEN" && v["isApiSupported"] == true,
            })
        };
        a.iter()
            .filter_map(Value::as_array)
            .flatten()
            .filter_map(one)
            .collect()
    }
    fn price(&self, m: &Market) -> Call {
        Call::get("/market/tickers", &[("symbols", &m.symbol)])
    }
    fn read_price(&self, v: &Value) -> Option<Decimal> {
        some(&v[0]["lastPrice"])
    }

    /// Bitunix has no way to ask what a key may do.
    fn rights(&self) -> Option<Call> {
        None
    }
    fn read_rights(&self, _: &Value) -> Rights {
        Rights::default()
    }

    fn account(&self, m: Option<&Market>) -> Vec<Call> {
        let mut calls = vec![
            Call::get("/account", &[("marginCoin", "USDT")]).private(),
            Call::get("/position/get_pending_positions", &[]).private(),
            Call::get("/trade/get_pending_orders", &[("limit", "100")]).private(),
            Call::get("/tpsl/get_pending_orders", &[("limit", "100")]).private(),
        ];
        if let Some(m) = m {
            let p = [("symbol", m.symbol.as_str()), ("marginCoin", &m.quote)];
            calls.push(Call::get("/account/get_leverage_margin_mode", &p).private());
        }
        calls
    }
    fn read_account(&self, a: &[Value], markets: &[Market]) -> Result<Snapshot, String> {
        let bad = |what: &str| format!("Bitunix sent unreadable {what}.");
        let [account, positions, orders, protect, focus @ ..] = a else {
            return Err(bad("answers"));
        };
        // The documentation shows a list with one entry; a plain object would do as well.
        let account = if account.is_array() {
            &account[0]
        } else {
            account
        };
        let num = |v: &Value, k: &str, what: &str| dec(&v[k]).ok_or_else(|| bad(what));
        let free = num(account, "available", "balances")?;
        let mut out = Snapshot {
            hedge: match account["positionMode"].as_str() {
                Some("HEDGE") => true,
                Some("ONE_WAY") => false,
                _ => return Err(bad("settings")),
            },
            ..Snapshot::default()
        };
        out.balances.push(Balance {
            asset: text(&account["marginCoin"]),
            total: free + num(account, "frozen", "balances")? + num(account, "margin", "balances")?,
            free,
        });
        let list = |v: &Value, what: &str| match v {
            Value::Array(a) => Ok(a.clone()),
            Value::Null => Ok(vec![]),
            _ => Err(bad(what)),
        };
        let known = |v: &Value| markets.iter().any(|m| v["symbol"] == m.symbol.as_str());
        let mut unknown = false;
        for v in list(positions, "positions")? {
            // Not shown rather than shown with a wrong size.
            if !known(&v) {
                unknown = true;
                continue;
            }
            out.positions.push(Position {
                venue_id: Some(text(&v["positionId"])),
                symbol: text(&v["symbol"]),
                dir: dir(&v["side"]).ok_or_else(|| bad("positions"))?,
                qty: num(&v, "qty", "positions")?,
                entry: num(&v, "avgOpenPrice", "positions")?,
                mark: None,
                pnl: dec(&v["unrealizedPNL"]),
                leverage: some(&v["leverage"]),
                margin: margin(&v["marginMode"]),
                liquidation: some(&v["liqPrice"]),
                take_profit: None,
                stop_loss: None,
            });
        }
        let market = |v: &Value| MarketKey {
            symbol: text(&v["symbol"]),
            product: Product::Linear,
        };
        let normal = list(&orders["orderList"], "orders")?;
        let total = orders["total"].as_u64().unwrap_or(0);
        out.partial = unknown || total > normal.len() as u64;
        for v in normal {
            if !known(&v) {
                out.partial = true;
                continue;
            }
            out.orders.push(OpenOrder {
                venue_id: text(&v["orderId"]),
                client_id: v["clientId"].as_str().map(Into::into),
                market: market(&v),
                side: match v["side"].as_str() {
                    Some("BUY") => Side::Buy,
                    Some("SELL") => Side::Sell,
                    _ => return Err(bad("orders")),
                },
                qty: num(&v, "qty", "orders")?,
                filled: dec(&v["tradeQty"]).unwrap_or_default(),
                price: some(&v["price"]),
                take_profit: some(&v["tpPrice"]),
                stop_loss: some(&v["slPrice"]),
                reduce: v["reduceOnly"] == true,
                trigger: false,
                plain: some(&v["price"]).is_some(),
                post: v["effect"] == "POST_ONLY",
                whole: false,
                grid: None,
            });
        }
        let protect = list(protect, "orders")?;
        // This list does not say how many there are.
        out.partial |= protect.len() >= 100;
        for v in protect {
            let id = text(&v["positionId"]);
            let long = out
                .positions
                .iter()
                .find(|p| p.venue_id.as_deref() == Some(&id))
                .map(|p| p.dir == Dir::Long);
            let Some(long) = long else {
                out.partial = true;
                continue;
            };
            let (tp, sl) = (some(&v["tpPrice"]), some(&v["slPrice"]));
            out.orders.push(OpenOrder {
                venue_id: text(&v["id"]),
                client_id: None,
                market: market(&v),
                side: if long { Side::Sell } else { Side::Buy },
                qty: some(&v["slQty"])
                    .or_else(|| some(&v["tpQty"]))
                    .unwrap_or_default(),
                filled: Decimal::ZERO,
                price: sl.or(tp),
                take_profit: tp,
                stop_loss: sl,
                reduce: true,
                trigger: true,
                plain: false,
                post: false,
                // Only partial ones have a size.
                whole: some(&v["slQty"]).is_none() && some(&v["tpQty"]).is_none(),
                grid: None,
            });
        }
        if let Some(v) = focus.first() {
            // Like the account: an object, or a list with one.
            let v = if v.is_array() { &v[0] } else { v };
            out.settings.push(Setting {
                symbol: text(&v["symbol"]),
                leverage: some(&v["leverage"]),
                margin: margin(&v["marginMode"]),
            });
        }
        Ok(out)
    }

    fn place(&self, o: &Order, m: &Market, _: Stamp) -> Result<Call, String> {
        let closing = o.action == Action::Reduce;
        // With two positions per market, `side` names the position and not the trade.
        let buy = if o.hedge {
            o.dir == Dir::Long
        } else {
            o.side() == Side::Buy
        };
        let mut b = json!({
            "symbol": m.symbol,
            "qty": o.units.to_string(),
            "side": if buy { "BUY" } else { "SELL" },
            "orderType": "MARKET",
            "clientId": o.id,
        });
        if let Kind::Limit { price } = o.kind {
            b["orderType"] = "LIMIT".into();
            b["effect"] = match o.tif {
                Tif::Gtc => "GTC",
                Tif::Ioc => "IOC",
                Tif::Fok => "FOK",
                Tif::Post => "POST_ONLY",
            }
            .into();
            b["price"] = price.normalize().to_string().into();
        }
        if o.hedge {
            b["tradeSide"] = if closing { "CLOSE" } else { "OPEN" }.into();
            if closing {
                let id = o.position.clone().ok_or("There is nothing to close.")?;
                b["positionId"] = id.into();
            }
        } else if closing {
            b["reduceOnly"] = true.into();
        }
        for (p, price, stop, kind) in [
            (o.take_profit, "tpPrice", "tpStopType", "tpOrderType"),
            (o.stop_loss, "slPrice", "slStopType", "slOrderType"),
        ] {
            if let Some(p) = p {
                b[price] = p.normalize().to_string().into();
                b[stop] = "LAST_PRICE".into();
                b[kind] = "MARKET".into();
            }
        }
        Ok(Call::post("/trade/place_order", &[]).json(b).private())
    }
    fn read_placed(&self, v: &Value) -> Submit {
        match text(&v["orderId"]) {
            id if !id.is_empty() => Submit::Accepted { venue_id: id },
            _ => Submit::Unknown {
                note: "Bitunix sent no order number.".into(),
            },
        }
    }
    fn find(&self, id: &str, _: &Market) -> Vec<Call> {
        vec![Call::get("/trade/get_order_detail", &[("clientId", id)]).private()]
    }
    fn read_found(&self, v: &Value, id: &str) -> Option<Found> {
        (v["clientId"] == id).then(|| Found {
            venue_id: text(&v["orderId"]),
            dead: false,
        })
    }
    fn cancel(&self, o: &OpenOrder) -> Call {
        let symbol = &o.market.symbol;
        let id = &o.venue_id;
        if o.trigger {
            let b = json!({ "symbol": symbol, "orderId": id });
            Call::post("/tpsl/cancel_order", &[]).json(b).private()
        } else {
            let b = json!({ "symbol": symbol, "orderList": [{ "orderId": id }] });
            Call::post("/trade/cancel_orders", &[]).json(b).private()
        }
    }
    fn read_cancelled(&self, v: &Value) -> Result<(), String> {
        match v["failureList"][0]["errorMsg"].as_str() {
            Some(why) => Err(why.into()),
            None => Ok(()),
        }
    }

    fn amend(
        &self,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
        _: &Market,
        _: Stamp,
    ) -> Result<Call, String> {
        if !o.filled.is_zero() {
            // Not documented: whether the size then means all of it or the rest.
            return Err("A partly filled order cannot be changed at Bitunix. Cancel it.".into());
        }
        let mut b = json!({
            "orderId": o.venue_id,
            "qty": units.normalize().to_string(),
            "price": price.normalize().to_string(),
        });
        // Not documented: whether they stay when left out.
        for (p, price, stop, kind) in [
            (o.take_profit, "tpPrice", "tpStopType", "tpOrderType"),
            (o.stop_loss, "slPrice", "slStopType", "slOrderType"),
        ] {
            if let Some(p) = p {
                b[price] = p.normalize().to_string().into();
                b[stop] = "LAST_PRICE".into();
                b[kind] = "MARKET".into();
            }
        }
        Ok(Call::post("/trade/modify_order", &[]).json(b).private())
    }

    fn set_leverage(
        &self,
        m: &Market,
        (leverage, want): (Decimal, Margin),
        now: Option<&Setting>,
        _: bool,
    ) -> Result<Vec<Call>, String> {
        let mut out = vec![];
        if now.and_then(|n| n.margin) != Some(want) {
            let b = json!({
                "symbol": m.symbol,
                "marginCoin": m.quote,
                "marginMode": if want == Margin::Cross { "CROSS" } else { "ISOLATION" },
            });
            out.push(
                Call::post("/account/change_margin_mode", &[])
                    .json(b)
                    .private(),
            );
        }
        if now.and_then(|n| n.leverage) != Some(leverage) {
            let x: u32 = leverage
                .normalize()
                .to_string()
                .parse()
                .map_err(|_| "Bitunix only takes whole numbers.")?;
            let b = json!({ "symbol": m.symbol, "marginCoin": m.quote, "leverage": x });
            out.push(
                Call::post("/account/change_leverage", &[])
                    .json(b)
                    .private(),
            );
        }
        Ok(out)
    }

    fn protect(&self, p: &Protect) -> Result<Vec<Call>, String> {
        if p.take_profit.is_none() && p.stop_loss.is_none() {
            return Ok(p.have.iter().map(|o| self.cancel(o)).collect());
        }
        let has = |f: fn(&OpenOrder) -> Option<Decimal>| p.have.iter().any(|o| f(o).is_some());
        if (p.take_profit.is_none() && has(|o| o.take_profit))
            || (p.stop_loss.is_none() && has(|o| o.stop_loss))
        {
            return Err("Bitunix keeps both together. Remove both, then set one again.".into());
        }
        let id = p.position.venue_id.as_deref();
        let mut b = json!({
            "symbol": p.market.symbol,
            "positionId": id.ok_or("There is no position.")?,
        });
        for (price, field, stop) in [
            (p.take_profit, "tpPrice", "tpStopType"),
            (p.stop_loss, "slPrice", "slStopType"),
        ] {
            if let Some(x) = price {
                b[field] = x.normalize().to_string().into();
                b[stop] = "LAST_PRICE".into();
            }
        }
        let path = if p.have.is_empty() {
            "/tpsl/position/place_order"
        } else {
            "/tpsl/position/modify_order"
        };
        Ok(vec![Call::post(path, &[]).json(b).private()])
    }
}
