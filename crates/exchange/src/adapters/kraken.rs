//! Kraken spot. Kraken Futures has other keys and another API: see `kraken_futures`.

use crate::*;
use openwick_trade::{Kind, Side, Tif};
use rust_decimal::Decimal;
use serde_json::Value;

pub struct Kraken;

const HOST: &str = "https://api.kraken.com";

/// Beginnings of errors after which no order exists.
const FINAL: &[(&str, &str)] = &[
    ("EAPI:Invalid key", "The API key is wrong."),
    (
        "EAPI:Invalid signature",
        "The secret does not match the API key.",
    ),
    (
        "EAPI:Invalid nonce",
        "Another program uses this API key. Make a new one for Openwick.",
    ),
    (
        "EAPI:Rate limit exceeded",
        "Too many requests. Wait a moment.",
    ),
    (
        "EGeneral:Permission denied",
        "This API key may not do that.",
    ),
    (
        "EGeneral:Invalid arguments",
        "Kraken does not accept this order.",
    ),
    ("EOrder:Insufficient funds", "Not enough funds."),
    ("EOrder:Order minimum not met", "The order is too small."),
    ("EOrder:Cost minimum not met", "The order is too small."),
    (
        "EOrder:Tick size check failed",
        "The price does not fit the price step.",
    ),
    (
        "EOrder:Rate limit exceeded",
        "Too many orders. Wait a moment.",
    ),
    ("EOrder:Orders limit exceeded", "Too many open orders."),
    ("EOrder:Invalid price", "The price is not allowed."),
    (
        "EService:Market in cancel_only mode",
        "Kraken only accepts cancellations in this market right now.",
    ),
    (
        "EAccount:Invalid permissions",
        "Kraken does not offer this market to this account.",
    ),
];

/// `XXBT` and `XBT` are BTC, `ZUSD` is USD. Endings such as `.F` (earning) stay, that money is not free to trade.
fn asset(s: &str) -> String {
    // Only the old names: ZETA is a coin of its own, and ZCHF is not CHF.
    const OLD: [&str; 18] = [
        "XXBT", "XETH", "XLTC", "XXRP", "XXLM", "XXMR", "XZEC", "XETC", "XREP", "XMLN", "XXDG",
        "XICN", "ZUSD", "ZEUR", "ZGBP", "ZCAD", "ZJPY", "ZAUD",
    ];
    let plain = if OLD.contains(&s) { &s[1..] } else { s };
    match plain {
        "XBT" => "BTC".into(),
        "XDG" => "DOGE".into(),
        p => p.into(),
    }
}

impl Adapter for Kraken {
    fn info(&self) -> Info {
        Info {
            id: "kraken",
            name: "Kraken",
            passphrase: false,
            demo: false,
            spot: true,
            futures: false,
            protect: false,
            guard: Guard::None,
            replace: false,
            leverage: false,
            margin_mode: false,
            pace: 400,
            serial: true,
        }
    }

    fn request(&self, c: &Call, keys: Option<&Keys>, at: Stamp, _: Env) -> Result<Request, String> {
        let query = encode(&c.params);
        let Some(k) = keys else {
            return Ok(Request {
                method: c.method,
                url: format!("{HOST}{}?{query}", c.path),
                headers: vec![],
                body: String::new(),
            });
        };
        let nonce = at.nonce.to_string();
        let mut body = format!("nonce={nonce}");
        if !query.is_empty() {
            body = format!("{body}&{query}");
        }
        let mut msg = c.path.clone().into_bytes();
        msg.extend(sign::sha256(format!("{nonce}{body}").as_bytes()));
        let sig = sign::base64(&sign::hmac512(&sign::from_base64(&k.secret)?, &msg));
        Ok(Request {
            method: Method::Post,
            url: format!("{HOST}{}", c.path),
            headers: vec![
                ("Content-Type", "application/x-www-form-urlencoded".into()),
                ("API-Key", k.key.to_string()),
                ("API-Sign", sig),
            ],
            body,
        })
    }

    fn is_demo(&self, _: &Request) -> bool {
        false
    }

    fn open(&self, status: u16, body: &str) -> Result<Value, Fault> {
        let mut v: Value = serde_json::from_str(body)
            .map_err(|_| Fault::Unclear(format!("Kraken answered with an error ({status}).")))?;
        let errors: Vec<String> = v["error"]
            .as_array()
            .map(|a| a.iter().map(text).filter(|e| e.starts_with('E')).collect())
            .unwrap_or_default();
        if errors.is_empty() {
            return if v["result"].is_null() {
                Err(Fault::Unclear("Kraken sent an empty answer.".into()))
            } else {
                Ok(v["result"].take())
            };
        }
        let known = |e: &String| {
            FINAL
                .iter()
                .find(|(k, _)| e.starts_with(k))
                .map(|(_, w)| *w)
        };
        // Every one of them must be final.
        match errors.iter().map(known).collect::<Option<Vec<_>>>() {
            Some(why) => Err(Fault::Refused(why.join(" "))),
            None => Err(Fault::Unclear(errors.join(", "))),
        }
    }

    fn markets(&self) -> Vec<Call> {
        vec![Call::get("/0/public/AssetPairs", &[])]
    }
    fn read_markets(&self, a: &[Value]) -> Vec<Market> {
        let one = |v: &Value| {
            let (base, quote) = v["wsname"].as_str()?.split_once('/')?;
            Some(Market {
                symbol: v["altname"].as_str()?.into(),
                product: Product::Spot,
                base: asset(base),
                quote: asset(quote),
                tick: some(&v["tick_size"])?,
                contract: Decimal::ONE,
                step: step(u32::try_from(v["lot_decimals"].as_u64()?).ok()?),
                min_qty: some(&v["ordermin"])?,
                max_qty: None,
                max_market_qty: None,
                min_value: some(&v["costmin"]).unwrap_or_default(),
                max_leverage: None,
                open: v["status"] == "online",
            })
        };
        a.iter()
            .filter_map(Value::as_object)
            .flat_map(|o| o.values())
            .filter_map(one)
            .collect()
    }

    fn price(&self, m: &Market) -> Call {
        Call::get("/0/public/Ticker", &[("pair", &m.symbol)])
    }
    fn read_price(&self, v: &Value) -> Option<Decimal> {
        some(&v.as_object()?.values().next()?["c"][0])
    }

    fn rights(&self) -> Option<Call> {
        Some(Call::post("/0/private/GetApiKeyInfo", &[]).private())
    }
    fn read_rights(&self, v: &Value) -> Rights {
        let has = |p: &str| {
            v["permissions"]
                .as_array()
                .map(|a| a.iter().any(|x| x == p))
        };
        Rights {
            trade: has("modify-trades"),
            withdraw: has("withdraw-funds"),
            ip_bound: v["ip_allowlist"].as_array().map(|a| !a.is_empty()),
        }
    }

    fn account(&self, _: Option<&Market>) -> Vec<Call> {
        vec![
            Call::post("/0/private/BalanceEx", &[]).private(),
            Call::post("/0/private/OpenOrders", &[]).private(),
        ]
    }
    fn read_account(&self, a: &[Value], markets: &[Market]) -> Result<Snapshot, String> {
        let bad = |what: &str| format!("Kraken sent unreadable {what}.");
        let (Some(balances), Some(orders)) = (
            a.first().and_then(Value::as_object),
            a.get(1).and_then(|v| v["open"].as_object()),
        ) else {
            return Err(bad("balances or orders"));
        };
        let mut out = Snapshot::default();
        for (name, v) in balances {
            let total = dec(&v["balance"]).ok_or_else(|| bad("balances"))?;
            let hold = dec(&v["hold_trade"]).ok_or_else(|| bad("balances"))?;
            if total.is_zero() {
                continue;
            }
            out.balances.push(Balance {
                asset: asset(name),
                total,
                free: (total - hold).max(Decimal::ZERO),
            });
        }
        for (id, v) in orders {
            let d = &v["descr"];
            let kind = text(&d["ordertype"]);
            let pair = text(&d["pair"]);
            let symbol = markets
                .iter()
                .find(|m| m.symbol == pair)
                .map_or(pair, |m| m.symbol.clone());
            let price = some(&d["price"]);
            out.orders.push(OpenOrder {
                venue_id: id.clone(),
                client_id: v["cl_ord_id"].as_str().map(Into::into),
                market: MarketKey {
                    symbol,
                    product: Product::Spot,
                },
                side: match d["type"].as_str() {
                    Some("buy") => Side::Buy,
                    Some("sell") => Side::Sell,
                    _ => return Err(bad("orders")),
                },
                qty: dec(&v["vol"]).ok_or_else(|| bad("orders"))?,
                filled: dec(&v["vol_exec"]).unwrap_or_default(),
                price,
                take_profit: price.filter(|_| kind.starts_with("take-profit")),
                stop_loss: price.filter(|_| kind.starts_with("stop-loss")),
                reduce: v["reduce_only"] == true,
                trigger: kind.starts_with("take-profit")
                    || kind.starts_with("stop-loss")
                    || kind.starts_with("trailing"),
                plain: kind == "limit",
                post: text(&v["oflags"]).split(',').any(|f| f == "post"),
                whole: false,
                grid: None,
            });
        }
        Ok(out)
    }

    fn place(&self, o: &Order, m: &Market, at: Stamp) -> Result<Call, String> {
        let c = Call::post("/0/private/AddOrder", &[])
            .with("pair", &m.symbol)
            .with("type", if o.side() == Side::Buy { "buy" } else { "sell" })
            .with("volume", o.units.to_string())
            .with("cl_ord_id", &o.id)
            .with("deadline", sign::iso(at.ms + 10_000));
        Ok(match o.kind {
            Kind::Limit { price } => {
                let c = c
                    .with("ordertype", "limit")
                    .with("price", price.normalize().to_string());
                match o.tif {
                    Tif::Gtc => c,
                    Tif::Ioc => c.with("timeinforce", "IOC"),
                    Tif::Fok => c.with("timeinforce", "FOK"),
                    Tif::Post => c.with("oflags", "post"),
                }
            }
            _ => c.with("ordertype", "market"),
        }
        .private())
    }
    fn read_placed(&self, v: &Value) -> Submit {
        match v["txid"][0].as_str() {
            Some(id) if !id.is_empty() => Submit::Accepted {
                venue_id: id.into(),
            },
            _ => Submit::Unknown {
                note: "Kraken sent no order number.".into(),
            },
        }
    }

    fn find(&self, id: &str, _: &Market) -> Vec<Call> {
        vec![
            Call::post("/0/private/OpenOrders", &[("cl_ord_id", id)]).private(),
            Call::post("/0/private/ClosedOrders", &[("cl_ord_id", id)]).private(),
        ]
    }
    fn read_found(&self, v: &Value, id: &str) -> Option<Found> {
        let l = v["open"].as_object().or_else(|| v["closed"].as_object())?;
        l.iter()
            .find(|(_, o)| o["cl_ord_id"] == id)
            .map(|(venue_id, o)| {
                let ends = ["canceled", "expired"];
                Found::new(
                    venue_id.clone(),
                    &text(&o["status"]),
                    &ends,
                    dec(&o["vol_exec"]),
                )
            })
    }

    fn cancel(&self, o: &OpenOrder) -> Call {
        Call::post("/0/private/CancelOrder", &[("txid", &o.venue_id)]).private()
    }

    fn amend(
        &self,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
        _: &Market,
        at: Stamp,
    ) -> Result<Call, String> {
        Ok(
            Call::post("/0/private/AmendOrder", &[("txid", &o.venue_id)])
                .with("order_qty", units.normalize().to_string())
                .with("limit_price", price.normalize().to_string())
                // Counts for this change only, so it is said again.
                .with("post_only", o.post.to_string())
                .with("deadline", sign::iso(at.ms + 10_000))
                .private(),
        )
    }
}
