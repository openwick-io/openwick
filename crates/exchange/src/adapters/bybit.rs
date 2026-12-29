//! Bybit, unified account (API v5). Accounts of bybit.eu cannot use a key made by the user, so only bybit.com works.

use crate::*;
use openwick_trade::{Kind, Side, Tif};
use rust_decimal::Decimal;
use serde_json::{json, Value};

pub struct Bybit;

const HOST: &str = "https://api.bybit.com";
const DEMO: &str = "https://api-demo.bybit.com";
const WINDOW: &str = "5000";
const COINS: [&str; 2] = ["USDT", "USDC"];
const PAGE: &str = "50";

fn category(p: Product) -> &'static str {
    match p {
        Product::Spot => "spot",
        Product::Linear => "linear",
    }
}
fn product(v: &Value) -> Option<Product> {
    match v.as_str()? {
        "spot" => Some(Product::Spot),
        "linear" => Some(Product::Linear),
        _ => None,
    }
}
fn side(v: &Value) -> Option<Side> {
    match v.as_str()? {
        "Buy" => Some(Side::Buy),
        "Sell" => Some(Side::Sell),
        _ => None,
    }
}

/// Not in here: timeouts and server errors, "still processing" (110079) and duplicate ids (10014, 110072).
fn is_final(code: i64) -> bool {
    matches!(
        code,
        10001 | 10002 | 10009 | 10017 | 10024 | 10027..=10029
            | 110003..=110007 | 110009 | 110011 | 110012 | 110014 | 110017 | 110020 | 110021 | 110023
            | 110029 | 110032 | 110034 | 110040 | 110042 | 110044 | 110045 | 110051..=110053 | 110063
            | 110066..=110070 | 110074 | 110085 | 110086 | 110088..=110090 | 110092..=110094 | 110118
            | 110120 | 110121 | 110123..=110125 | 110131 | 110132 | 110134
            | 170033 | 170115..=170117 | 170121 | 170124 | 170130..=170134 | 170136 | 170371 | 170372
            | 170381 | 170382
    )
}

impl Adapter for Bybit {
    fn info(&self) -> Info {
        Info {
            id: "bybit",
            name: "Bybit",
            passphrase: false,
            demo: true,
            spot: true,
            futures: true,
            protect: true,
            guard: Guard::Set,
            replace: false,
            leverage: true,
            margin_mode: false,
            pace: 130,
            serial: false,
        }
    }

    fn request(&self, c: &Call, k: Option<&Keys>, at: Stamp, env: Env) -> Result<Request, String> {
        let query = encode(&c.params);
        let body = c.json.as_ref().map(Value::to_string).unwrap_or_default();
        let mut headers = vec![("Content-Type", "application/json".into())];
        if let Some(k) = k {
            let ms = at.ms;
            let key = k.key.as_str();
            let text = format!("{ms}{key}{WINDOW}{query}{body}");
            let sig = sign::hex(&sign::hmac256(k.secret.as_bytes(), text.as_bytes()));
            headers.extend([
                ("X-BAPI-API-KEY", key.to_string()),
                ("X-BAPI-TIMESTAMP", ms.to_string()),
                ("X-BAPI-RECV-WINDOW", WINDOW.into()),
                ("X-BAPI-SIGN", sig),
            ]);
        }
        let host = if env == Env::Demo { DEMO } else { HOST };
        let mark = if query.is_empty() { "" } else { "?" };
        Ok(Request {
            method: c.method,
            url: format!("{host}{}{mark}{query}", c.path),
            headers,
            body,
        })
    }
    fn is_demo(&self, r: &Request) -> bool {
        r.url.starts_with(&format!("{DEMO}/"))
    }

    fn open(&self, status: u16, body: &str) -> Result<Value, Fault> {
        let mut v: Value = serde_json::from_str(body)
            .map_err(|_| Fault::Unclear(format!("Bybit answered with an error ({status}).")))?;
        let words = text(&v["retMsg"]);
        let code = v["retCode"]
            .as_i64()
            .ok_or_else(|| Fault::Unclear(format!("Bybit answered with an error ({status}).")))?;
        let known = match code {
            0 if status == 200 => return Ok(v["result"].take()),
            10003 => "The API key is wrong, or belongs to the other account type (demo or real).",
            10004 => "The secret does not match the API key.",
            10005 => "This API key may not do that.",
            10006 => "Too many requests. Wait a moment.",
            10010 => "This API key is limited to other IP addresses.",
            33004 => "This API key has expired.",
            c if is_final(c) => return Err(Fault::Refused(words)),
            c => return Err(Fault::Unclear(format!("{words} ({c})"))),
        };
        Err(Fault::Refused(known.into()))
    }

    fn markets(&self) -> Vec<Call> {
        [Product::Spot, Product::Linear]
            .map(|p| {
                Call::get(
                    "/v5/market/instruments-info",
                    &[("category", category(p)), ("limit", "1000")],
                )
            })
            .into()
    }
    fn read_markets(&self, a: &[Value]) -> Vec<Market> {
        let one = |v: &Value, product: Product| {
            if product == Product::Linear && v["contractType"] != "LinearPerpetual" {
                return None;
            }
            let lot = &v["lotSizeFilter"];
            Some(Market {
                symbol: v["symbol"].as_str()?.into(),
                product,
                base: v["baseCoin"].as_str()?.into(),
                quote: v["quoteCoin"].as_str()?.into(),
                tick: some(&v["priceFilter"]["tickSize"])?,
                contract: Decimal::ONE,
                step: some(&lot["qtyStep"]).or_else(|| some(&lot["basePrecision"]))?,
                min_qty: some(&lot["minOrderQty"]).unwrap_or_default(),
                max_qty: some(&lot["maxLimitOrderQty"]).or_else(|| some(&lot["maxOrderQty"])),
                max_market_qty: some(&lot["maxMktOrderQty"])
                    .or_else(|| some(&lot["maxMarketOrderQty"])),
                min_value: some(&lot["minNotionalValue"])
                    .or_else(|| some(&lot["minOrderAmt"]))
                    .unwrap_or_default(),
                max_leverage: some(&v["leverageFilter"]["maxLeverage"]),
                open: v["status"] == "Trading",
            })
        };
        a.iter()
            .filter_map(|v| Some((v["list"].as_array()?, product(&v["category"])?)))
            .flat_map(|(l, p)| l.iter().filter_map(move |v| one(v, p)))
            .collect()
    }
    fn price(&self, m: &Market) -> Call {
        Call::get(
            "/v5/market/tickers",
            &[("category", category(m.product)), ("symbol", &m.symbol)],
        )
    }
    fn read_price(&self, v: &Value) -> Option<Decimal> {
        some(&v["list"][0]["lastPrice"])
    }

    fn rights(&self) -> Option<Call> {
        Some(Call::get("/v5/user/query-api", &[]).private())
    }
    fn read_rights(&self, v: &Value) -> Rights {
        let has = |group: &str, right: &str| {
            v["permissions"][group]
                .as_array()
                .map(|a| a.iter().any(|x| x == right))
        };
        Rights {
            trade: has("Spot", "SpotTrade")
                .zip(has("ContractTrade", "Order"))
                .map(|(s, f)| (s || f) && v["readOnly"] == 0),
            withdraw: has("Wallet", "Withdraw"),
            ip_bound: v["ips"].as_array().map(|a| {
                a.iter()
                    .any(|ip| ip.as_str().is_some_and(|s| !s.is_empty() && s != "*"))
            }),
        }
    }

    fn account(&self, m: Option<&Market>) -> Vec<Call> {
        let get = |p: &str, c: &[(&'static str, &str)]| Call::get(p, c).private();
        let mut calls = vec![
            get("/v5/account/info", &[]),
            get("/v5/account/wallet-balance", &[("accountType", "UNIFIED")]),
            get(
                "/v5/order/realtime",
                &[("category", "spot"), ("limit", PAGE)],
            ),
        ];
        for coin in COINS {
            let p = [
                ("category", "linear"),
                ("settleCoin", coin),
                ("limit", PAGE),
            ];
            calls.push(get("/v5/position/list", &p));
            calls.push(get("/v5/order/realtime", &p));
        }
        // One-way or hedge is a setting per market, visible only when asking for that market.
        if let Some(m) = m.filter(|m| m.product == Product::Linear) {
            let p = [("category", "linear"), ("symbol", m.symbol.as_str())];
            calls.push(get("/v5/position/list", &p));
        }
        calls
    }
    fn read_account(&self, a: &[Value], _: &[Market]) -> Result<Snapshot, String> {
        let bad = |what: &str| format!("Bybit sent unreadable {what}.");
        let [info, wallet, spot, p1, o1, p2, o2, focus @ ..] = a else {
            return Err(bad("answers"));
        };
        let list = |v: &Value, what: &str| v["list"].as_array().cloned().ok_or_else(|| bad(what));
        let margin = match info["marginMode"].as_str() {
            Some("ISOLATED_MARGIN") => Some(Margin::Isolated),
            Some("REGULAR_MARGIN") => Some(Margin::Cross),
            Some(_) => None,
            None => return Err(bad("settings")),
        };
        let mut out = Snapshot::default();
        for w in list(wallet, "balances")? {
            for v in w["coin"].as_array().into_iter().flatten() {
                let total = dec(&v["walletBalance"]).ok_or_else(|| bad("balances"))?;
                let asset = text(&v["coin"]);
                // `locked` is only for spot orders. What futures use is listed apart.
                let used: Decimal = ["locked", "totalPositionIM", "totalOrderIM", "bonus"]
                    .iter()
                    .filter_map(|k| dec(&v[*k]))
                    .sum();
                let mut free = (total - used).max(Decimal::ZERO);
                // In cross margin losses of open positions count too. Bybit says that in dollars, for the whole account.
                if let Some(all) = dec(&w["totalAvailableBalance"]) {
                    if margin == Some(Margin::Cross) && (asset == "USDT" || asset == "USDC") {
                        free = free.min(all.max(Decimal::ZERO));
                    }
                }
                if !total.is_zero() {
                    out.balances.push(Balance { asset, total, free });
                }
            }
        }
        for page in [p1, p2] {
            let l = list(page, "positions")?;
            out.partial |= l.len() >= 50;
            for v in l {
                let qty = dec(&v["size"]).ok_or_else(|| bad("positions"))?;
                if qty.is_zero() {
                    continue;
                }
                out.positions.push(Position {
                    venue_id: None,
                    symbol: text(&v["symbol"]),
                    dir: match side(&v["side"]) {
                        Some(Side::Buy) => Dir::Long,
                        Some(Side::Sell) => Dir::Short,
                        None => return Err(bad("positions")),
                    },
                    qty,
                    entry: dec(&v["avgPrice"]).ok_or_else(|| bad("positions"))?,
                    mark: some(&v["markPrice"]),
                    pnl: dec(&v["unrealisedPnl"]),
                    leverage: some(&v["leverage"]),
                    margin,
                    liquidation: some(&v["liqPrice"]),
                    take_profit: None,
                    stop_loss: None,
                });
            }
        }
        for (page, product) in [
            (spot, Product::Spot),
            (o1, Product::Linear),
            (o2, Product::Linear),
        ] {
            let l = list(page, "orders")?;
            out.partial |= l.len() >= 50;
            for v in l {
                let trigger = some(&v["triggerPrice"]);
                let stop = text(&v["stopOrderType"]);
                let (tp, sl) = (stop.ends_with("TakeProfit"), stop.ends_with("StopLoss"));
                let of = |on: bool, field: &str| {
                    if on {
                        trigger
                    } else {
                        some(&v[field])
                    }
                };
                out.orders.push(OpenOrder {
                    venue_id: text(&v["orderId"]),
                    client_id: v["orderLinkId"].as_str().map(Into::into),
                    market: MarketKey {
                        symbol: text(&v["symbol"]),
                        product,
                    },
                    side: side(&v["side"]).ok_or_else(|| bad("orders"))?,
                    qty: dec(&v["qty"]).ok_or_else(|| bad("orders"))?,
                    filled: dec(&v["cumExecQty"]).unwrap_or_default(),
                    price: some(&v["price"]).or(trigger),
                    take_profit: of(tp, "takeProfit"),
                    stop_loss: of(sl, "stopLoss"),
                    plain: trigger.is_none() && v["orderType"] == "Limit",
                    post: v["timeInForce"] == "PostOnly",
                    whole: (tp || sl) && v["tpslMode"] == "Full",
                    grid: None,
                    reduce: v["reduceOnly"] == true,
                    trigger: trigger.is_some(),
                });
            }
        }
        if let Some(f) = focus.first() {
            let l = list(f, "positions")?;
            let first = l.first().ok_or_else(|| bad("settings"))?;
            out.hedge = first["positionIdx"]
                .as_i64()
                .ok_or_else(|| bad("settings"))?
                != 0;
            out.settings.push(Setting {
                symbol: text(&first["symbol"]),
                leverage: some(&first["leverage"]),
                margin,
            });
        }
        Ok(out)
    }

    fn place(&self, o: &Order, m: &Market, _: Stamp) -> Result<Call, String> {
        let spot = m.product == Product::Spot;
        if spot && (o.take_profit.is_some() || o.stop_loss.is_some()) {
            return Err("Bybit takes these only for futures.".into());
        }
        let mut b = json!({
            "category": category(m.product),
            "symbol": m.symbol,
            "side": if o.side() == Side::Buy { "Buy" } else { "Sell" },
            "orderType": "Market",
            "qty": o.units.to_string(),
            "orderLinkId": o.id,
        });
        if let Kind::Limit { price } = o.kind {
            b["orderType"] = "Limit".into();
            b["timeInForce"] = match o.tif {
                Tif::Gtc => "GTC",
                Tif::Ioc => "IOC",
                Tif::Fok => "FOK",
                Tif::Post => "PostOnly",
            }
            .into();
            b["price"] = price.normalize().to_string().into();
        }
        if spot {
            // Without this a market buy is counted in dollars.
            b["marketUnit"] = "baseCoin".into();
        } else {
            b["positionIdx"] = match (o.hedge, o.dir) {
                (false, _) => 0.into(),
                (true, Dir::Long) => 1.into(),
                (true, Dir::Short) => 2.into(),
            };
            b["reduceOnly"] = (o.action == Action::Reduce).into();
        }
        for (field, p) in [("takeProfit", o.take_profit), ("stopLoss", o.stop_loss)] {
            if let Some(p) = p {
                b[field] = p.normalize().to_string().into();
                // For the whole position. Bybit does not say what it does without this.
                b["tpslMode"] = "Full".into();
            }
        }
        Ok(Call::post("/v5/order/create", &[]).json(b).private())
    }
    fn read_placed(&self, v: &Value) -> Submit {
        match v["orderId"].as_str() {
            Some(id) if !id.is_empty() => Submit::Accepted {
                venue_id: id.into(),
            },
            _ => Submit::Unknown {
                note: "Bybit sent no order number.".into(),
            },
        }
    }
    fn find(&self, id: &str, m: &Market) -> Vec<Call> {
        let p = [
            ("category", category(m.product)),
            ("symbol", m.symbol.as_str()),
            ("orderLinkId", id),
        ];
        ["/v5/order/realtime", "/v5/order/history"]
            .map(|path| Call::get(path, &p).private())
            .into()
    }
    fn read_found(&self, v: &Value, id: &str) -> Option<Found> {
        let l = v["list"].as_array()?;
        l.iter().find(|o| o["orderLinkId"] == id).map(|o| {
            let status = text(&o["orderStatus"]);
            let ends = ["Rejected", "Cancelled"];
            Found::new(text(&o["orderId"]), &status, &ends, dec(&o["cumExecQty"]))
        })
    }
    fn cancel(&self, o: &OpenOrder) -> Call {
        Call::post("/v5/order/cancel", &[])
            .json(json!({
                "category": category(o.market.product),
                "symbol": o.market.symbol,
                "orderId": o.venue_id,
            }))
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
        Ok(Call::post("/v5/order/amend", &[])
            .json(json!({
                "category": category(m.product),
                "symbol": m.symbol,
                "orderId": o.venue_id,
                "qty": units.normalize().to_string(),
                "price": price.normalize().to_string(),
            }))
            .private())
    }

    fn set_leverage(
        &self,
        m: &Market,
        (leverage, margin): (Decimal, Margin),
        now: Option<&Setting>,
        _: bool,
    ) -> Result<Vec<Call>, String> {
        if now.and_then(|n| n.margin) != Some(margin) {
            return Err("Bybit has one margin mode for the whole account. Change it there.".into());
        }
        let x = leverage.normalize().to_string();
        Ok(vec![Call::post("/v5/position/set-leverage", &[])
            .json(json!({
                "category": "linear",
                "symbol": m.symbol,
                "buyLeverage": x,
                "sellLeverage": x,
            }))
            .private()])
    }

    fn protect(&self, p: &Protect) -> Result<Vec<Call>, String> {
        // "0" removes one.
        let price = |x: Option<Decimal>| x.unwrap_or_default().normalize().to_string();
        Ok(vec![Call::post("/v5/position/trading-stop", &[])
            .json(json!({
                "category": "linear",
                "symbol": p.market.symbol,
                "tpslMode": "Full",
                "positionIdx": match (p.hedge, p.position.dir) {
                    (false, _) => 0,
                    (true, Dir::Long) => 1,
                    (true, Dir::Short) => 2,
                },
                "takeProfit": price(p.take_profit),
                "stopLoss": price(p.stop_loss),
            }))
            .private()])
    }
}
