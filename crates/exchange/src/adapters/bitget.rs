//! Bitget, unified account (API v3). Classic accounts use another API in which closing has the opposite side, so they
//! are turned away instead of guessed at.

use crate::*;
use openwick_trade::{Kind, Side, Tif};
use rust_decimal::{Decimal, RoundingStrategy};
use serde_json::{json, Value};

pub struct Bitget;

const HOST: &str = "https://api.bitget.com";
const DEMO: (&str, &str) = ("paptrading", "1");
const FUTURES: &str = "USDT-FUTURES";

/// Documented errors after which no order exists. Everything else is looked up, a duplicate id (25212) too.
const FINAL: &[(&str, &str)] = &[
    ("40006", "The API key is wrong."),
    ("40009", "The secret does not match the API key."),
    ("40012", "The API key or passphrase is wrong."),
    (
        "40014",
        "This API key may not do that. Bitget calls the right it needs “Unified account trade”, read and write.",
    ),
    ("40018", "This API key is limited to other IP addresses."),
    ("40037", "The API key does not exist."),
    (
        "40099",
        "This key belongs to the other account type (demo or real).",
    ),
    ("25202", "Not enough funds."),
    ("25203", "Not enough margin."),
    (
        "25245",
        "This is a classic Bitget account. Only unified accounts work.",
    ),
];

/// The same, with Bitget's own words. From the error list of the unified account API.
fn is_final(code: &str) -> bool {
    matches!(
        code.parse::<u32>().unwrap_or(0),
        25005..=25008
            | 25012
            | 25013
            | 25100..=25108
            | 25150
            | 25153
            | 25200..=25211
            | 25213..=25238
            | 25240..=25244
            | 25579..=25595
            | 25599
            | 25601..=25612
            | 25620
            | 25650..=25652
            | 25654
            | 25655
            | 41124
            | 40017
            | 40034
            | 40092
    )
}

fn margin(v: &Value) -> Option<Margin> {
    match v.as_str()? {
        "crossed" => Some(Margin::Cross),
        "isolated" => Some(Margin::Isolated),
        _ => None,
    }
}

fn category(p: Product) -> &'static str {
    match p {
        Product::Spot => "SPOT",
        Product::Linear => FUTURES,
    }
}
fn product(v: &Value) -> Option<Product> {
    match v.as_str()? {
        "SPOT" => Some(Product::Spot),
        FUTURES => Some(Product::Linear),
        _ => None,
    }
}
fn side(v: &Value) -> Option<Side> {
    match v.as_str()? {
        "buy" => Some(Side::Buy),
        "sell" => Some(Side::Sell),
        _ => None,
    }
}
fn list<'a>(v: &'a Value, what: &str) -> Result<&'a Vec<Value>, String> {
    // An account without anything answers `null` instead of an empty list.
    static NONE: Vec<Value> = Vec::new();
    let l = if v.is_object() { &v["list"] } else { v };
    match l {
        Value::Array(a) => Ok(a),
        Value::Null => Ok(&NONE),
        _ => Err(format!("Bitget sent unreadable {what}.")),
    }
}

impl Adapter for Bitget {
    fn info(&self) -> Info {
        Info {
            id: "bitget",
            name: "Bitget",
            passphrase: true,
            demo: true,
            spot: true,
            futures: true,
            protect: true,
            guard: Guard::Swap,
            replace: false,
            leverage: true,
            margin_mode: true,
            pace: 130,
            serial: false,
        }
    }

    fn request(
        &self,
        c: &Call,
        keys: Option<&Keys>,
        at: Stamp,
        env: Env,
    ) -> Result<Request, String> {
        let query = encode(&c.params);
        let path = if query.is_empty() {
            c.path.clone()
        } else {
            format!("{}?{query}", c.path)
        };
        let body = c.json.as_ref().map(Value::to_string).unwrap_or_default();
        let mut headers = vec![("Content-Type", "application/json".into())];
        if let Some(k) = keys {
            let text = format!("{}{}{path}{body}", at.ms, c.method.name());
            let sig = sign::base64(&sign::hmac256(k.secret.as_bytes(), text.as_bytes()));
            headers.extend([
                ("ACCESS-KEY", k.key.to_string()),
                ("ACCESS-SIGN", sig),
                ("ACCESS-TIMESTAMP", at.ms.to_string()),
                ("ACCESS-PASSPHRASE", k.passphrase.to_string()),
                ("locale", "en-US".into()),
            ]);
            if env == Env::Demo {
                headers.push((DEMO.0, DEMO.1.into()));
            }
        }
        Ok(Request {
            method: c.method,
            url: format!("{HOST}{path}"),
            headers,
            body,
        })
    }

    fn is_demo(&self, r: &Request) -> bool {
        r.headers.iter().any(|(k, v)| (*k, v.as_str()) == DEMO)
    }

    fn open(&self, status: u16, body: &str) -> Result<Value, Fault> {
        let mut v: Value = serde_json::from_str(body)
            .map_err(|_| Fault::Unclear(format!("Bitget answered with an error ({status}).")))?;
        let code = text(&v["code"]);
        if code == "00000" && status == 200 {
            return Ok(v["data"].take());
        }
        if let Some((_, why)) = FINAL.iter().find(|(c, _)| *c == code) {
            return Err(Fault::Refused((*why).into()));
        }
        let words = text(&v["msg"]);
        Err(if is_final(&code) {
            Fault::Refused(words)
        } else {
            Fault::Unclear(format!("{words} ({code})"))
        })
    }

    fn markets(&self) -> Vec<Call> {
        [Product::Spot, Product::Linear]
            .map(|p| Call::get("/api/v3/market/instruments", &[("category", category(p))]))
            .into()
    }

    fn read_markets(&self, answers: &[Value]) -> Vec<Market> {
        let digits = |v: &Value| {
            dec(v)
                .and_then(|d| u32::try_from(d.mantissa()).ok())
                .map(step)
        };
        let one = |v: &Value| {
            let product = product(&v["category"])?;
            // Tokens of stocks: Bitget ignores "only as maker" and the like for them.
            if v["isReality"]
                .as_str()
                .is_some_and(|r| r.eq_ignore_ascii_case("yes"))
            {
                return None;
            }
            // Only perpetuals: dated contracts end.
            if product == Product::Linear && v["type"] != "perpetual" {
                return None;
            }
            Some(Market {
                symbol: v["symbol"].as_str()?.into(),
                product,
                base: v["baseCoin"].as_str()?.into(),
                quote: v["quoteCoin"].as_str()?.into(),
                tick: some(&v["priceMultiplier"]).or_else(|| digits(&v["pricePrecision"]))?,
                contract: Decimal::ONE,
                step: some(&v["quantityMultiplier"]).or_else(|| digits(&v["quantityPrecision"]))?,
                min_qty: some(&v["minOrderQty"]).unwrap_or_default(),
                max_qty: some(&v["maxOrderQty"]),
                max_market_qty: some(&v["maxMarketOrderQty"]),
                min_value: some(&v["minOrderAmount"]).unwrap_or_default(),
                max_leverage: some(&v["maxLeverage"]),
                open: v["status"] == "online",
            })
        };
        answers
            .iter()
            .filter_map(Value::as_array)
            .flatten()
            .filter_map(one)
            .collect()
    }

    fn price(&self, m: &Market) -> Call {
        Call::get(
            "/api/v3/market/tickers",
            &[("category", category(m.product)), ("symbol", &m.symbol)],
        )
    }
    fn read_price(&self, v: &Value) -> Option<Decimal> {
        some(&v[0]["lastPrice"])
    }

    fn rights(&self) -> Option<Call> {
        Some(Call::get("/api/v3/account/info", &[]).private())
    }
    fn read_rights(&self, v: &Value) -> Rights {
        let has = |p: &str| {
            // Seen with a demo key that can trade: an empty list. That says nothing, least of all "cannot withdraw".
            v["permissions"]
                .as_array()
                .filter(|a| !a.is_empty() && v["permType"] != "unknown")
                .map(|a| a.iter().any(|x| x == p))
        };
        Rights {
            trade: has("uta_trade").map(|t| t && v["permType"] == "read-and-write"),
            withdraw: has("withdraw"),
            ip_bound: v["ips"].as_str().map(|s| !s.is_empty()),
        }
    }

    fn account(&self, _: Option<&Market>) -> Vec<Call> {
        let get = |p: &str, c: &[(&'static str, &str)]| Call::get(p, c).private();
        vec![
            get("/api/v3/account/settings", &[]),
            get("/api/v3/account/assets", &[]),
            get(
                "/api/v3/position/current-position",
                &[("category", FUTURES)],
            ),
            get("/api/v3/trade/unfilled-orders", &[("category", "SPOT")]),
            get("/api/v3/trade/unfilled-orders", &[("category", FUTURES)]),
            get(
                "/api/v3/trade/unfilled-strategy-orders",
                &[("category", "SPOT")],
            ),
            get(
                "/api/v3/trade/unfilled-strategy-orders",
                &[("category", FUTURES)],
            ),
        ]
    }

    fn read_account(&self, a: &[Value], _: &[Market]) -> Result<Snapshot, String> {
        let [settings, assets, positions, normal @ .., s1, s2] = a else {
            return Err("Bitget sent too little.".into());
        };
        let hedge = match settings["holdMode"].as_str() {
            Some("hedge_mode") => true,
            Some("one_way_mode") => false,
            _ => return Err("Bitget did not say which position mode is on.".into()),
        };
        let bad = |what: &str| format!("Bitget sent unreadable {what}.");
        let mut out = Snapshot {
            hedge,
            ..Snapshot::default()
        };
        for v in list(&settings["symbolConfigList"], "settings")? {
            if v["category"] == FUTURES {
                // Documented as a list, shown as text.
                let lev = &v["leverage"];
                out.settings.push(Setting {
                    symbol: text(&v["symbol"]),
                    leverage: some(lev).or_else(|| some(&lev[0])),
                    margin: margin(&v["marginMode"]),
                });
            }
        }
        for v in list(&assets["assets"], "balances")? {
            let free = dec(&v["available"]).ok_or_else(|| bad("balances"))?;
            let balance = dec(&v["balance"]).ok_or_else(|| bad("balances"))?;
            out.balances.push(Balance {
                asset: text(&v["coin"]),
                // What waiting orders hold is not part of Bitget's "balance".
                total: balance.max(free + dec(&v["locked"]).unwrap_or_default()),
                free,
            });
        }
        for v in list(positions, "positions")? {
            let qty = dec(&v["total"]).ok_or_else(|| bad("positions"))?;
            if qty.is_zero() {
                continue;
            }
            out.positions.push(Position {
                venue_id: None,
                symbol: text(&v["symbol"]),
                dir: match v["posSide"].as_str() {
                    Some("long") => Dir::Long,
                    Some("short") => Dir::Short,
                    _ => return Err(bad("positions")),
                },
                qty,
                entry: dec(&v["avgPrice"]).ok_or_else(|| bad("positions"))?,
                mark: some(&v["markPrice"]),
                pnl: dec(&v["unrealisedPnl"]),
                leverage: some(&v["leverage"]),
                margin: margin(&v["marginMode"]),
                liquidation: some(&v["liquidationPrice"]),
                take_profit: None,
                stop_loss: None,
            });
        }
        for (page, trigger) in normal
            .iter()
            .map(|p| (p, false))
            .chain([(s1, true), (s2, true)])
        {
            let l = list(page, "orders")?;
            out.partial |= l.len() >= 100;
            for v in l {
                let Some(product) = product(&v["category"]) else {
                    continue;
                };
                let symbol = text(&v["symbol"]);
                let qty = dec(&v["qty"]).unwrap_or_default();
                let (tp, sl) = (some(&v["takeProfit"]), some(&v["stopLoss"]));
                // Bitget does not say whether one belongs to the whole position, so the size decides.
                let closes = match side(&v["side"]) {
                    Some(Side::Sell) => Some(Dir::Long),
                    Some(Side::Buy) => Some(Dir::Short),
                    None => None,
                };
                let held = |p: &Position| {
                    p.symbol == symbol && Some(p.dir) == closes && (qty.is_zero() || qty >= p.qty)
                };
                let whole = trigger
                    && product == Product::Linear
                    && some(&v["triggerPrice"]).is_none()
                    && (tp.is_some() || sl.is_some())
                    && out.positions.iter().any(held);
                let reduce = v["reduceOnly"]
                    .as_str()
                    .is_some_and(|r| r.eq_ignore_ascii_case("yes"));
                out.orders.push(OpenOrder {
                    plain: !trigger && some(&v["price"]).is_some(),
                    post: v["timeInForce"] == "post_only",
                    whole,
                    grid: None,
                    venue_id: text(&v["orderId"]),
                    client_id: v["clientOid"].as_str().map(Into::into),
                    market: MarketKey { symbol, product },
                    side: side(&v["side"]).ok_or_else(|| bad("orders"))?,
                    qty,
                    filled: dec(&v["cumExecQty"]).unwrap_or_default(),
                    price: some(&v["price"]).or_else(|| some(&v["triggerPrice"])),
                    take_profit: tp,
                    stop_loss: sl,
                    reduce: reduce || whole,
                    trigger,
                });
            }
        }
        Ok(out)
    }

    fn place(&self, o: &Order, m: &Market, at: Stamp) -> Result<Call, String> {
        let spot = m.product == Product::Spot;
        let buy = o.side() == Side::Buy;
        // A market buy on spot is counted in the quote currency.
        let qty = if spot && buy && o.kind == Kind::Market {
            let all = o.qty * o.last;
            let sent = all.round_dp_with_strategy(2, RoundingStrategy::ToZero);
            // Priced in BTC, two digits are far too few.
            if (all - sent) * Decimal::ONE_HUNDRED > all {
                return Err("Use a limit order in this market.".into());
            }
            sent
        } else {
            o.units
        };
        let mut b = json!({
            "category": category(m.product),
            "symbol": m.symbol,
            "qty": qty.normalize().to_string(),
            "side": if buy { "buy" } else { "sell" },
            "orderType": "market",
            "clientOid": o.id,
            // Too late is as good as never: an order that hung on the way is not carried out.
            "requestTime": at.ms.to_string(),
            "receiveWindow": "5000",
        });
        if let Kind::Limit { price } = o.kind {
            b["orderType"] = "limit".into();
            b["timeInForce"] = match o.tif {
                Tif::Gtc => "gtc",
                Tif::Ioc => "ioc",
                Tif::Fok => "fok",
                Tif::Post => "post_only",
            }
            .into();
            b["price"] = price.normalize().to_string().into();
        }
        if !spot {
            if o.hedge {
                b["posSide"] = match o.dir {
                    Dir::Long => "long".into(),
                    Dir::Short => "short".into(),
                };
            } else if o.action == Action::Reduce {
                b["reduceOnly"] = "yes".into();
            }
            // Bitget takes the mode per order and would otherwise use cross.
            match o.margin {
                Some(Margin::Isolated) => b["marginMode"] = "isolated".into(),
                Some(Margin::Cross) => b["marginMode"] = "crossed".into(),
                None => return Err("Choose cross or isolated for this market first.".into()),
            }
        }
        for (field, kind, p) in [
            ("takeProfit", "tpOrderType", o.take_profit),
            ("stopLoss", "slOrderType", o.stop_loss),
        ] {
            if let Some(p) = p {
                b[field] = p.normalize().to_string().into();
                b[kind] = "market".into();
            }
        }
        Ok(Call::post("/api/v3/trade/place-order", &[])
            .json(b)
            .private())
    }

    fn read_placed(&self, v: &Value) -> Submit {
        match v["orderId"].as_str() {
            Some(id) if !id.is_empty() => Submit::Accepted {
                venue_id: id.into(),
            },
            _ => Submit::Unknown {
                note: "Bitget sent no order number.".into(),
            },
        }
    }

    fn find(&self, id: &str, _: &Market) -> Vec<Call> {
        vec![Call::get("/api/v3/trade/order-info", &[("clientOid", id)]).private()]
    }
    fn read_found(&self, v: &Value, id: &str) -> Option<Found> {
        (v["clientOid"] == id).then(|| {
            let status = text(&v["orderStatus"]);
            let ends = ["cancelled", "canceled", "rejected"];
            Found::new(text(&v["orderId"]), &status, &ends, dec(&v["cumExecQty"]))
        })
    }

    fn cancel(&self, o: &OpenOrder) -> Call {
        let path = if o.trigger {
            "/api/v3/trade/cancel-strategy-order"
        } else {
            "/api/v3/trade/cancel-order"
        };
        Call::post(path, &[])
            .json(json!({ "orderId": o.venue_id }))
            .private()
    }

    fn amend(
        &self,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
        m: &Market,
        _: Stamp,
    ) -> Result<Call, String> {
        // The documentation does not say if the size is the whole order or what is left of it.
        if o.filled > Decimal::ZERO {
            return Err("A part of this order is filled. Cancel it and place a new one.".into());
        }
        Ok(Call::post("/api/v3/trade/modify-order", &[])
            .json(json!({
                "category": category(m.product),
                "symbol": m.symbol,
                "orderId": o.venue_id,
                "qty": units.normalize().to_string(),
                "price": price.normalize().to_string(),
                // A change that fails must not take the order with it.
                "autoCancel": "no",
            }))
            .private())
    }

    fn set_leverage(
        &self,
        m: &Market,
        (leverage, margin): (Decimal, Margin),
        _: Option<&Setting>,
        hedge: bool,
    ) -> Result<Vec<Call>, String> {
        let call = |side: Option<&str>| {
            let mut b = json!({
                "category": FUTURES,
                "symbol": m.symbol,
                "leverage": leverage.normalize().to_string(),
                // Left out, Bitget would use cross.
                "marginMode": if margin == Margin::Cross { "crossed" } else { "isolated" },
            });
            if let Some(s) = side {
                b["posSide"] = s.into();
            } else if margin == Margin::Isolated {
                // With long and short at once, Bitget wants both sides in one request.
                b["longLeverage"] = b["leverage"].clone();
                b["shortLeverage"] = b["leverage"].clone();
            }
            Call::post("/api/v3/account/set-leverage", &[])
                .json(b)
                .private()
        };
        Ok(match margin {
            Margin::Isolated if hedge => vec![call(None)],
            Margin::Cross => vec![call(None)],
            Margin::Isolated => vec![call(Some("long")), call(Some("short"))],
        })
    }

    /// Sending another one changes the first: what is left out is removed. So the old number can be the new order, and
    /// must not be cancelled blindly. Only one that came with the opening order stays.
    fn protect(&self, p: &Protect) -> Result<Vec<Call>, String> {
        if p.take_profit.is_none() && p.stop_loss.is_none() {
            return Ok(p.have.iter().map(|o| self.cancel(o)).collect());
        }
        let long = p.position.dir == Dir::Long;
        let mut b = json!({
            "category": FUTURES,
            "symbol": p.market.symbol,
            "clientOid": p.id,
            "type": "tpsl",
            "tpslMode": "full",
            "side": if long { "sell" } else { "buy" },
        });
        // Not documented: without it, Bitget refuses this in one-way mode too.
        b["posSide"] = if long { "long" } else { "short" }.into();
        if !p.hedge {
            b["reduceOnly"] = "yes".into();
        }
        b["marginMode"] = match p.position.margin {
            Some(Margin::Isolated) => "isolated".into(),
            Some(Margin::Cross) => "crossed".into(),
            None => return Err("Bitget did not say which margin mode is on.".into()),
        };
        for (field, kind, price) in [
            ("takeProfit", "tpOrderType", p.take_profit),
            ("stopLoss", "slOrderType", p.stop_loss),
        ] {
            if let Some(x) = price {
                b[field] = x.normalize().to_string().into();
                b[kind] = "market".into();
            }
        }
        Ok(vec![Call::post("/api/v3/trade/place-strategy-order", &[])
            .json(b)
            .private()])
    }
}
