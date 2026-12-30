//! Kraken Futures, the perpetuals that count in the base currency (`PF_…`). One position per market, no hedge mode.

use crate::*;
use openwick_trade::{Kind, Side, Tif};
use rust_decimal::Decimal;
use serde_json::Value;

pub struct KrakenFutures;

const HOST: &str = "https://futures.kraken.com/derivatives";
const API: &str = "/api/v3";

const FINAL: &[(&str, &str)] = &[
    ("authenticationError", "The API key or secret is wrong."),
    (
        "nonceBelowThreshold",
        "Another program uses this API key. Make a new one for Openwick.",
    ),
    (
        "nonceDuplicate",
        "Another program uses this API key. Make a new one for Openwick.",
    ),
    ("apiLimitExceeded", "Too many requests. Wait a moment."),
    ("accountInactive", "This futures account is not active."),
    ("cancelOnly", "Kraken only accepts cancellations right now."),
    (
        "marketUnavailable",
        "This market is not available right now.",
    ),
    (
        "derivativesTermsNotAccepted",
        "Accept the futures terms at Kraken first.",
    ),
    (
        "investorTypeNotEligible",
        "Kraken does not offer futures to this account.",
    ),
    (
        "accountVerificationIncomplete",
        "Finish the verification at Kraken first.",
    ),
    // Answers to an order.
    ("marketSuspended", "This market is paused."),
    ("marketInactive", "This market is closed."),
    ("invalidPrice", "The price is not allowed."),
    ("invalidSize", "The size is not allowed."),
    ("tooManySmallOrders", "Too many small orders."),
    ("insufficientAvailableFunds", "Not enough funds."),
    (
        "wouldCauseLiquidation",
        "This order would lead to a liquidation.",
    ),
    ("maxPositionViolation", "The position would get too large."),
    (
        "outsidePriceCollar",
        "The price is too far from the market.",
    ),
    ("iocWouldNotExecute", "Nobody took the order at this price."),
    (
        "postWouldExecute",
        "This price would fill at once, and the order may only wait.",
    ),
    (
        "wouldNotReducePosition",
        "There is nothing to close with this order.",
    ),
    ("selfFill", "This would trade with your own order."),
    ("tooManyOrders", "Too many open orders."),
    (
        "marketIsPostOnly",
        "This market only takes waiting orders right now.",
    ),
    (
        "marketIsCancelOnly",
        "Kraken only accepts cancellations right now.",
    ),
    (
        "wouldProcessAfterSpecifiedTime",
        "Kraken was too slow, so the order was not placed.",
    ),
    (
        "fixedLeverageTooHigh",
        "The leverage is too high for this size.",
    ),
];

fn why(code: &str) -> Option<String> {
    FINAL
        .iter()
        .find(|(c, _)| *c == code)
        .map(|(_, w)| (*w).to_string())
}

impl Adapter for KrakenFutures {
    fn info(&self) -> Info {
        Info {
            id: "kraken-futures",
            name: "Kraken Futures",
            passphrase: false,
            demo: false,
            spot: false,
            futures: true,
            protect: false,
            guard: Guard::None,
            replace: false,
            leverage: true,
            margin_mode: true,
            pace: 250,
            serial: true,
        }
    }

    fn request(&self, c: &Call, keys: Option<&Keys>, at: Stamp, _: Env) -> Result<Request, String> {
        let data = encode(&c.params);
        let mut headers = vec![];
        if let Some(k) = keys {
            let nonce = at.nonce.to_string();
            let hash = sign::sha256(format!("{data}{nonce}{API}{}", c.path).as_bytes());
            let sig = sign::base64(&sign::hmac512(&sign::from_base64(&k.secret)?, &hash));
            headers = vec![
                ("APIKey", k.key.to_string()),
                ("Nonce", nonce),
                ("Authent", sig),
            ];
        }
        let post = c.method == Method::Post;
        if post {
            headers.push(("Content-Type", "application/x-www-form-urlencoded".into()));
        }
        let query = if post || data.is_empty() {
            String::new()
        } else {
            format!("?{data}")
        };
        Ok(Request {
            method: c.method,
            url: format!("{HOST}{API}{}{query}", c.path),
            headers,
            body: if post { data } else { String::new() },
        })
    }

    fn is_demo(&self, _: &Request) -> bool {
        false
    }

    fn open(&self, status: u16, body: &str) -> Result<Value, Fault> {
        let v: Value = serde_json::from_str(body).map_err(|_| {
            Fault::Unclear(format!("Kraken Futures answered with an error ({status})."))
        })?;
        if v["result"] == "success" {
            return Ok(v);
        }
        let code = text(&v["error"]);
        Err(match why(&code) {
            Some(w) => Fault::Refused(w),
            None => Fault::Unclear(format!("Kraken Futures: {code}")),
        })
    }

    fn markets(&self) -> Vec<Call> {
        vec![Call::get("/instruments", &[])]
    }
    fn read_markets(&self, a: &[Value]) -> Vec<Market> {
        let one = |v: &Value| {
            if v["type"] != "flexible_futures" || !v["symbol"].as_str()?.starts_with("PF_") {
                return None;
            }
            // Negative digits exist: sizes in steps of 10 or 1000.
            let d = v["contractValueTradePrecision"].as_i64()?;
            let size = if d >= 0 {
                step(u32::try_from(d).ok()?)
            } else {
                Decimal::from(10i64.checked_pow(u32::try_from(-d).ok()?)?)
            };
            Some(Market {
                symbol: v["symbol"].as_str()?.into(),
                product: Product::Linear,
                base: v["base"].as_str()?.into(),
                quote: v["quote"].as_str()?.into(),
                tick: some(&v["tickSize"])?,
                contract: some(&v["contractSize"])?,
                step: size,
                min_qty: size,
                max_qty: some(&v["maxPositionSize"]),
                max_market_qty: None,
                min_value: Decimal::ZERO,
                max_leverage: None,
                open: v["tradeable"] == true && v["suspended"] != true && v["postOnly"] != true,
            })
        };
        a.iter()
            .filter_map(|v| v["instruments"].as_array())
            .flatten()
            .filter_map(one)
            .collect()
    }

    fn price(&self, m: &Market) -> Call {
        Call::get(format!("/tickers/{}", m.symbol), &[])
    }
    fn read_price(&self, v: &Value) -> Option<Decimal> {
        some(&v["ticker"]["last"])
    }

    fn rights(&self) -> Option<Call> {
        None
    }
    fn read_rights(&self, _: &Value) -> Rights {
        Rights::default()
    }

    fn account(&self, _: Option<&Market>) -> Vec<Call> {
        [
            "/accounts",
            "/openpositions",
            "/openorders",
            "/leveragepreferences",
        ]
        .map(|p| Call::get(p, &[]).private())
        .into()
    }
    fn read_account(&self, a: &[Value], markets: &[Market]) -> Result<Snapshot, String> {
        let bad = |what: &str| format!("Kraken Futures sent unreadable {what}.");
        let [accounts, positions, orders, leverage] = a else {
            return Err(bad("answers"));
        };
        let base = |symbol: &str, units: Decimal| {
            markets
                .iter()
                .find(|m| m.symbol == symbol)
                .map(|m| m.to_base(units))
        };
        let mut out = Snapshot::default();
        let flex = &accounts["accounts"]["flex"];
        out.balances.push(Balance {
            // All collateral together, valued by Kraken in dollars.
            asset: "USD".into(),
            total: dec(&flex["portfolioValue"]).ok_or_else(|| bad("balances"))?,
            free: dec(&flex["availableMargin"]).ok_or_else(|| bad("balances"))?,
        });
        let list = |v: &Value, k: &str| v[k].as_array().cloned().ok_or_else(|| bad("answers"));
        for v in list(leverage, "leveragePreferences")? {
            out.settings.push(Setting {
                symbol: text(&v["symbol"]),
                leverage: some(&v["maxLeverage"]),
                margin: match v["marginMode"].as_str() {
                    Some("isolated") => Some(Margin::Isolated),
                    Some("cross") => Some(Margin::Cross),
                    _ => return Err(bad("settings")),
                },
            });
        }
        for v in list(positions, "openPositions")? {
            let symbol = text(&v["symbol"]);
            // Other contract types are not shown rather than shown with a wrong size.
            let Some(qty) = dec(&v["size"]).and_then(|u| base(&symbol, u)) else {
                out.partial = true;
                continue;
            };
            let set = out.settings.iter().find(|s| s.symbol == symbol);
            // Without an entry of its own a market is in cross margin.
            let (leverage, margin) =
                set.map_or((None, Some(Margin::Cross)), |s| (s.leverage, s.margin));
            out.positions.push(Position {
                venue_id: None,
                symbol,
                dir: match v["side"].as_str() {
                    Some("long") => Dir::Long,
                    Some("short") => Dir::Short,
                    _ => return Err(bad("positions")),
                },
                qty,
                entry: dec(&v["price"]).ok_or_else(|| bad("positions"))?,
                mark: None,
                pnl: None,
                leverage,
                margin,
                liquidation: None,
                take_profit: None,
                stop_loss: None,
            });
        }
        for v in list(orders, "openOrders")? {
            let symbol = text(&v["symbol"]);
            let filled = dec(&v["filledSize"]).unwrap_or_default();
            let all = dec(&v["unfilledSize"]).unwrap_or_default() + filled;
            let (Some(qty), Some(filled)) = (base(&symbol, all), base(&symbol, filled)) else {
                out.partial = true;
                continue;
            };
            let kind = text(&v["orderType"]);
            let stop = some(&v["stopPrice"]);
            let tp = kind == "take_profit";
            out.orders.push(OpenOrder {
                venue_id: text(&v["order_id"]),
                client_id: v["cliOrdId"].as_str().map(Into::into),
                market: MarketKey {
                    symbol,
                    product: Product::Linear,
                },
                side: match v["side"].as_str() {
                    Some("buy") => Side::Buy,
                    Some("sell") => Side::Sell,
                    _ => return Err(bad("orders")),
                },
                qty,
                filled,
                price: some(&v["limitPrice"]).or(stop),
                take_profit: stop.filter(|_| tp),
                stop_loss: stop.filter(|_| !tp),
                reduce: v["reduceOnly"] == true,
                trigger: kind != "lmt" && kind != "post",
                plain: kind == "lmt" || kind == "post",
                post: kind == "post",
                whole: false,
                grid: None,
            });
        }
        Ok(out)
    }

    fn place(&self, o: &Order, m: &Market, at: Stamp) -> Result<Call, String> {
        let c = Call::post("/sendorder", &[])
            .with("processBefore", sign::iso(at.ms + 10_000))
            .with("symbol", &m.symbol)
            .with("side", if o.side() == Side::Buy { "buy" } else { "sell" })
            .with("size", o.units.to_string())
            .with("cliOrdId", &o.id)
            .with("reduceOnly", (o.action == Action::Reduce).to_string());
        Ok(match o.kind {
            Kind::Limit { price } => c
                .with(
                    "orderType",
                    match o.tif {
                        Tif::Gtc => "lmt",
                        Tif::Ioc => "ioc",
                        Tif::Fok => "fok",
                        Tif::Post => "post",
                    },
                )
                .with("limitPrice", price.normalize().to_string()),
            _ => c.with("orderType", "mkt"),
        }
        .private())
    }
    fn read_placed(&self, v: &Value) -> Submit {
        let s = &v["sendStatus"];
        let status = text(&s["status"]);
        match (status.as_str(), s["order_id"].as_str()) {
            ("placed" | "partiallyFilled" | "filled", Some(id)) => Submit::Accepted {
                venue_id: id.into(),
            },
            // `clientOrderIdAlreadyExist` lands here on purpose: then the order does exist.
            _ => match why(&status) {
                Some(reason) => Submit::Rejected { reason },
                None => Submit::Unknown { note: status },
            },
        }
    }

    fn find(&self, id: &str, _: &Market) -> Vec<Call> {
        vec![
            Call::get("/openorders", &[]).private(),
            Call::post("/orders/status", &[("cliOrdIds", id)]).private(),
            // The one before forgets an order five seconds after it was filled.
            Call::get("/fills", &[]).private(),
        ]
    }
    fn read_found(&self, v: &Value, id: &str) -> Option<Found> {
        let hit = |o: &Value, venue: &str| {
            (o["cliOrdId"] == id).then(|| Found {
                venue_id: text(&o[venue]),
                dead: false,
            })
        };
        let ended = |o: &Value| {
            let f = hit(&o["order"], "orderId")?;
            let ends = ["REJECTED", "CANCELLED"];
            let dead = o["error"] != "REJECTED_AFTER_EXECUTION"
                && Found::new(
                    String::new(),
                    &text(&o["status"]),
                    &ends,
                    dec(&o["order"]["filled"]),
                )
                .dead;
            Some(Found { dead, ..f })
        };
        let fills = v["fills"].as_array().into_iter().flatten();
        let open = v["openOrders"].as_array().into_iter().flatten();
        let done = v["orders"].as_array().into_iter().flatten();
        open.filter_map(|o| hit(o, "order_id"))
            .chain(done.filter_map(ended))
            .chain(fills.filter_map(|o| hit(o, "order_id")))
            .next()
    }

    fn cancel(&self, o: &OpenOrder) -> Call {
        Call::post("/cancelorder", &[("order_id", &o.venue_id)]).private()
    }

    fn read_cancelled(&self, v: &Value) -> Result<(), String> {
        match v["cancelStatus"]["status"].as_str() {
            Some("cancelled") => Ok(()),
            _ => Err("This order is no longer open.".into()),
        }
    }

    fn amend(
        &self,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
        _: &Market,
        at: Stamp,
    ) -> Result<Call, String> {
        Ok(Call::post("/editorder", &[("orderId", &o.venue_id)])
            .with("processBefore", sign::iso(at.ms + 10_000))
            .with("size", units.normalize().to_string())
            // Left out, the size would mean what is still open.
            .with("qtyMode", "ABSOLUTE")
            .with("limitPrice", price.normalize().to_string())
            .private())
    }
    fn read_amended(&self, v: &Value) -> Result<(), String> {
        match text(&v["editStatus"]["status"]).as_str() {
            "edited" | "filled" => Ok(()),
            s => Err(why(s).unwrap_or_else(|| format!("Kraken Futures: {s}"))),
        }
    }

    fn set_leverage(
        &self,
        m: &Market,
        (leverage, margin): (Decimal, Margin),
        _: Option<&Setting>,
        _: bool,
    ) -> Result<Vec<Call>, String> {
        let mode = match margin {
            Margin::Cross => "cross",
            Margin::Isolated => "isolated",
        };
        Ok(vec![Call {
            method: Method::Put,
            ..Call::get("/leveragepreferences", &[("symbol", &m.symbol)]).private()
        }
        .with("maxLeverage", leverage.normalize().to_string())
        // Left out, Kraken would use isolated.
        .with("marginMode", mode)])
    }
}
