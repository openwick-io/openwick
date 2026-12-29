//! Binance spot, and what Binance Futures has in common with it.

use crate::*;
use openwick_trade::{Kind, Side, Tif};
use rust_decimal::Decimal;
use serde_json::Value;

pub struct Binance;

const HOST: &str = "https://api.binance.com";
const DEMO: &str = "https://demo-api.binance.com";

/// Every parameter is signed, and the signature comes last.
pub(super) fn request(c: &Call, keys: Option<&Keys>, at: Stamp, host: &str) -> Request {
    let mut data = encode(&c.params);
    let mut headers = vec![];
    if let Some(k) = keys {
        if !data.is_empty() {
            data.push('&');
        }
        data.push_str(&format!("recvWindow=5000&timestamp={}", at.ms));
        let sig = sign::hex(&sign::hmac256(k.secret.as_bytes(), data.as_bytes()));
        data.push_str(&format!("&signature={sig}"));
        headers.push(("X-MBX-APIKEY", k.key.to_string()));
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
    Request {
        method: c.method,
        url: format!("{host}{}{query}", c.path),
        headers,
        body: if post { data } else { String::new() },
    }
}

pub(super) fn open(status: u16, body: &str) -> Result<Value, Fault> {
    let v: Value = serde_json::from_str(body)
        .map_err(|_| Fault::Unclear(format!("Binance answered with an error ({status}).")))?;
    let code = v["code"].as_i64().unwrap_or(0);
    if status == 200 && code >= 0 && !v.is_null() {
        return Ok(v);
    }
    let words = text(&v["msg"]);
    // The order with this id is already there.
    if words.contains("Duplicate") {
        return Err(Fault::Unclear(words));
    }
    let known = match code {
        -2014 | -1022 => "The API key or secret is wrong.",
        -2015 => "The API key is wrong, may not do that, or is limited to other IP addresses.",
        -1021 => "The clock of this computer is wrong.",
        -1003 | -1015 => "Too many requests. Wait a moment.",
        -2018 | -2019 => "Not enough funds.",
        _ => "",
    };
    // Not in here: -1000, -1001, -1006, -1007, -1008 (the server does not know) and -4116 (duplicate id).
    let is_final = matches!(
        code,
        -1013 | -1014 | -1020 | -2010 | -5021 | -5022 | -1199..=-1100 | -2028..=-2020 | -4115..=-4000 | -4199..=-4117
    );
    Err(match (known, is_final) {
        ("", true) => Fault::Refused(words),
        ("", false) => Fault::Unclear(format!("{words} ({code})")),
        (w, _) => Fault::Refused(w.into()),
    })
}

pub(super) fn markets(v: &Value, product: Product) -> Vec<Market> {
    let one = |v: &Value| {
        if product == Product::Linear && v["contractType"] != "PERPETUAL" {
            return None;
        }
        let filter = |name: &str| {
            let all = v["filters"].as_array()?;
            all.iter().find(|f| f["filterType"] == name)
        };
        let lot = filter("LOT_SIZE")?;
        Some(Market {
            symbol: v["symbol"].as_str()?.into(),
            product,
            base: v["baseAsset"].as_str()?.into(),
            quote: v["quoteAsset"].as_str()?.into(),
            tick: some(&filter("PRICE_FILTER")?["tickSize"])?,
            contract: Decimal::ONE,
            step: some(&lot["stepSize"])?,
            min_qty: some(&lot["minQty"]).unwrap_or_default(),
            max_qty: some(&lot["maxQty"]),
            max_market_qty: filter("MARKET_LOT_SIZE").and_then(|f| some(&f["maxQty"])),
            min_value: filter("NOTIONAL")
                .and_then(|f| some(&f["minNotional"]))
                .or_else(|| filter("MIN_NOTIONAL").and_then(|f| some(&f["notional"])))
                .unwrap_or_default(),
            max_leverage: None,
            open: v["status"] == "TRADING" && v["isSpotTradingAllowed"] != false,
        })
    };
    let all = v["symbols"].as_array().into_iter().flatten();
    all.filter_map(one).collect()
}

pub(super) fn side(v: &Value) -> Option<Side> {
    match v.as_str()? {
        "BUY" => Some(Side::Buy),
        "SELL" => Some(Side::Sell),
        _ => None,
    }
}

pub(super) fn order(v: &Value, product: Product) -> Option<OpenOrder> {
    let kind = text(&v["type"]);
    let stop = some(&v["stopPrice"]);
    let tp = kind.starts_with("TAKE_PROFIT");
    Some(OpenOrder {
        venue_id: text(&v["orderId"]),
        client_id: v["clientOrderId"].as_str().map(Into::into),
        market: MarketKey {
            symbol: v["symbol"].as_str()?.into(),
            product,
        },
        side: side(&v["side"])?,
        qty: dec(&v["origQty"])?,
        filled: dec(&v["executedQty"])?,
        price: some(&v["price"]).or(stop),
        take_profit: stop.filter(|_| tp),
        stop_loss: stop.filter(|_| !tp),
        reduce: v["reduceOnly"] == true || v["closePosition"] == true,
        trigger: false,
        plain: kind == "LIMIT" || kind == "LIMIT_MAKER",
        post: kind == "LIMIT_MAKER" || v["timeInForce"] == "GTX",
        whole: false,
        grid: None,
    })
}

pub(super) fn found(v: &Value, id: &str) -> Option<Found> {
    let ends = ["REJECTED", "CANCELED", "EXPIRED", "EXPIRED_IN_MATCH"];
    (v["clientOrderId"] == id).then(|| {
        let status = text(&v["status"]);
        Found::new(text(&v["orderId"]), &status, &ends, dec(&v["executedQty"]))
    })
}

pub(super) fn placed(v: &Value) -> Submit {
    match v["orderId"].as_u64() {
        Some(id) => Submit::Accepted {
            venue_id: id.to_string(),
        },
        None => Submit::Unknown {
            note: "Binance sent no order number.".into(),
        },
    }
}

pub(super) fn rights_call() -> Call {
    Call::get("/sapi/v1/account/apiRestrictions", &[]).private()
}
pub(super) fn rights(v: &Value, trade: &str) -> Rights {
    Rights {
        trade: v[trade].as_bool(),
        withdraw: v["enableWithdrawals"].as_bool(),
        ip_bound: v["ipRestrict"].as_bool(),
    }
}

/// The fields both products share.
pub(super) fn place(path: &str, o: &Order, m: &Market) -> Call {
    let c = Call::post(path, &[])
        .with("symbol", &m.symbol)
        .with("side", if o.side() == Side::Buy { "BUY" } else { "SELL" })
        .with("quantity", o.units.to_string())
        .with("newClientOrderId", &o.id)
        .with("newOrderRespType", "ACK");
    match o.kind {
        Kind::Limit { price } => {
            let c = c.with("price", price.normalize().to_string());
            let limit = |tif: &str| c.clone().with("type", "LIMIT").with("timeInForce", tif);
            match (o.tif, m.product) {
                (Tif::Gtc, _) => limit("GTC"),
                (Tif::Ioc, _) => limit("IOC"),
                (Tif::Fok, _) => limit("FOK"),
                (Tif::Post, Product::Spot) => c.with("type", "LIMIT_MAKER"),
                (Tif::Post, Product::Linear) => limit("GTX"),
            }
        }
        _ => c.with("type", "MARKET"),
    }
    .private()
}

pub(super) fn delete(path: &str, o: &OpenOrder, id: &'static str) -> Call {
    Call {
        method: Method::Delete,
        ..Call::get(path, &[("symbol", &o.market.symbol), (id, &o.venue_id)]).private()
    }
}

impl Adapter for Binance {
    fn info(&self) -> Info {
        Info {
            id: "binance",
            name: "Binance",
            passphrase: false,
            demo: true,
            spot: true,
            futures: false,
            protect: false,
            guard: Guard::None,
            replace: true,
            leverage: false,
            margin_mode: false,
            pace: 120,
            serial: false,
        }
    }
    fn request(&self, c: &Call, k: Option<&Keys>, at: Stamp, env: Env) -> Result<Request, String> {
        // Prices and markets come from the real exchange for a demo account too, but orders never go there.
        let host = if env == Env::Demo { DEMO } else { HOST };
        Ok(request(c, k, at, host))
    }
    fn is_demo(&self, r: &Request) -> bool {
        r.url.starts_with(&format!("{DEMO}/"))
    }
    fn open(&self, status: u16, body: &str) -> Result<Value, Fault> {
        open(status, body)
    }

    fn markets(&self) -> Vec<Call> {
        vec![Call::get(
            "/api/v3/exchangeInfo",
            &[("permissions", "SPOT")],
        )]
    }
    fn read_markets(&self, a: &[Value]) -> Vec<Market> {
        a.iter().flat_map(|v| markets(v, Product::Spot)).collect()
    }
    fn price(&self, m: &Market) -> Call {
        Call::get("/api/v3/ticker/price", &[("symbol", &m.symbol)])
    }
    fn read_price(&self, v: &Value) -> Option<Decimal> {
        some(&v["price"])
    }

    fn rights(&self) -> Option<Call> {
        Some(rights_call())
    }
    fn read_rights(&self, v: &Value) -> Rights {
        rights(v, "enableSpotAndMarginTrading")
    }
    fn account(&self, _: Option<&Market>) -> Vec<Call> {
        vec![
            Call::get("/api/v3/account", &[("omitZeroBalances", "true")]).private(),
            Call::get("/api/v3/openOrders", &[]).private(),
        ]
    }
    fn read_account(&self, a: &[Value], _: &[Market]) -> Result<Snapshot, String> {
        let bad = || "Binance sent an unreadable account.".to_string();
        let [account, orders] = a else {
            return Err(bad());
        };
        let balance = |v: &Value| {
            let free = dec(&v["free"])?;
            Some(Balance {
                asset: v["asset"].as_str()?.into(),
                total: free + dec(&v["locked"])?,
                free,
            })
        };
        let balances = account["balances"].as_array().ok_or_else(bad)?;
        let orders = orders.as_array().ok_or_else(bad)?;
        Ok(Snapshot {
            balances: balances
                .iter()
                .map(balance)
                .collect::<Option<_>>()
                .ok_or_else(bad)?,
            orders: orders
                .iter()
                .map(|v| order(v, Product::Spot))
                .collect::<Option<_>>()
                .ok_or_else(bad)?,
            ..Snapshot::default()
        })
    }

    fn place(&self, o: &Order, m: &Market, _: Stamp) -> Result<Call, String> {
        Ok(place("/api/v3/order", o, m))
    }
    fn read_placed(&self, v: &Value) -> Submit {
        placed(v)
    }
    fn find(&self, id: &str, m: &Market) -> Vec<Call> {
        let p = [("symbol", m.symbol.as_str()), ("origClientOrderId", id)];
        vec![Call::get("/api/v3/order", &p).private()]
    }
    fn read_found(&self, v: &Value, id: &str) -> Option<Found> {
        found(v, id)
    }
    fn cancel(&self, o: &OpenOrder) -> Call {
        delete("/api/v3/order", o, "orderId")
    }
    fn read_cancelled(&self, v: &Value) -> Result<(), String> {
        if v["status"] == "CANCELED" {
            Ok(())
        } else {
            Err("Binance did not confirm the cancellation.".into())
        }
    }
    fn cancelled_fill(&self, v: &Value) -> Option<Decimal> {
        dec(&v["executedQty"])
    }
}
