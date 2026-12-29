//! Binance USD-M perpetuals. Take profit and stop loss are in a separate "algo order" list.

use super::binance::{self as shared, side};
use crate::*;
use openwick_trade::Side;
use rust_decimal::Decimal;
use serde_json::Value;

pub struct BinanceFutures;

const HOST: &str = "https://fapi.binance.com";
const DEMO: &str = "https://demo-fapi.binance.com";
/// The rights of a key are only told by the spot host.
const RIGHTS: &str = "https://api.binance.com";

impl Adapter for BinanceFutures {
    fn info(&self) -> Info {
        Info {
            id: "binance-futures",
            name: "Binance Futures",
            passphrase: false,
            demo: true,
            spot: false,
            futures: true,
            protect: false,
            guard: Guard::Replace,
            replace: false,
            leverage: true,
            margin_mode: true,
            pace: 60,
            serial: false,
            tested: Tested::Docs,
        }
    }
    fn request(&self, c: &Call, k: Option<&Keys>, at: Stamp, env: Env) -> Result<Request, String> {
        let host = match env {
            Env::Demo => DEMO,
            Env::Live if c.path.starts_with("/sapi/") => RIGHTS,
            Env::Live => HOST,
        };
        Ok(shared::request(c, k, at, host))
    }
    fn is_demo(&self, r: &Request) -> bool {
        r.url.starts_with(&format!("{DEMO}/"))
    }
    fn open(&self, status: u16, body: &str) -> Result<Value, Fault> {
        shared::open(status, body)
    }

    fn markets(&self) -> Vec<Call> {
        vec![Call::get("/fapi/v1/exchangeInfo", &[])]
    }
    fn read_markets(&self, a: &[Value]) -> Vec<Market> {
        a.iter()
            .flat_map(|v| shared::markets(v, Product::Linear))
            .collect()
    }
    fn price(&self, m: &Market) -> Call {
        Call::get("/fapi/v1/ticker/price", &[("symbol", &m.symbol)])
    }
    fn read_price(&self, v: &Value) -> Option<Decimal> {
        some(&v["price"])
    }

    fn rights(&self) -> Option<Call> {
        Some(shared::rights_call())
    }
    fn read_rights(&self, v: &Value) -> Rights {
        shared::rights(v, "enableFutures")
    }
    fn account(&self, _: Option<&Market>) -> Vec<Call> {
        [
            "/fapi/v1/positionSide/dual",
            "/fapi/v3/account",
            "/fapi/v3/positionRisk",
            "/fapi/v1/symbolConfig",
            "/fapi/v1/openOrders",
            "/fapi/v1/openAlgoOrders",
        ]
        .map(|p| Call::get(p, &[]).private())
        .into()
    }
    fn read_account(&self, a: &[Value], _: &[Market]) -> Result<Snapshot, String> {
        let bad = |what: &str| format!("Binance sent unreadable {what}.");
        let [mode, account, positions, config, orders, algo] = a else {
            return Err(bad("answers"));
        };
        let list = |v: &Value, what: &str| v.as_array().cloned().ok_or_else(|| bad(what));
        let mut out = Snapshot {
            hedge: mode["dualSidePosition"]
                .as_bool()
                .ok_or_else(|| bad("settings"))?,
            ..Snapshot::default()
        };
        for v in list(config, "settings")? {
            out.settings.push(Setting {
                symbol: text(&v["symbol"]),
                leverage: some(&v["leverage"]),
                margin: match v["marginType"].as_str() {
                    Some("CROSSED") => Some(Margin::Cross),
                    Some("ISOLATED") => Some(Margin::Isolated),
                    _ => None,
                },
            });
        }
        for v in list(&account["assets"], "balances")? {
            let b = Balance {
                asset: text(&v["asset"]),
                total: dec(&v["walletBalance"]).ok_or_else(|| bad("balances"))?,
                free: dec(&v["availableBalance"]).ok_or_else(|| bad("balances"))?,
            };
            if !b.total.is_zero() || !b.free.is_zero() {
                out.balances.push(b);
            }
        }
        for v in list(positions, "positions")? {
            // Negative for a short position.
            let amount = dec(&v["positionAmt"]).ok_or_else(|| bad("positions"))?;
            if amount.is_zero() {
                continue;
            }
            let symbol = text(&v["symbol"]);
            let conf = out.settings.iter().find(|s| s.symbol == symbol);
            let (leverage, margin) = conf.map_or((None, None), |s| (s.leverage, s.margin));
            out.positions.push(Position {
                venue_id: None,
                dir: match v["positionSide"].as_str() {
                    Some("LONG") => Dir::Long,
                    Some("SHORT") => Dir::Short,
                    Some("BOTH") if amount > Decimal::ZERO => Dir::Long,
                    Some("BOTH") => Dir::Short,
                    _ => return Err(bad("positions")),
                },
                qty: amount.abs(),
                entry: dec(&v["entryPrice"]).ok_or_else(|| bad("positions"))?,
                mark: some(&v["markPrice"]),
                pnl: dec(&v["unRealizedProfit"]),
                leverage,
                margin,
                liquidation: some(&v["liquidationPrice"]),
                take_profit: None,
                stop_loss: None,
                symbol,
            });
        }
        for v in list(orders, "orders")? {
            out.orders
                .push(shared::order(&v, Product::Linear).ok_or_else(|| bad("orders"))?);
        }
        for v in list(algo, "orders")? {
            let trigger = some(&v["triggerPrice"]);
            let kind = text(&v["orderType"]);
            let tp = kind.starts_with("TAKE_PROFIT");
            out.orders.push(OpenOrder {
                venue_id: text(&v["algoId"]),
                client_id: v["clientAlgoId"].as_str().map(Into::into),
                market: MarketKey {
                    symbol: text(&v["symbol"]),
                    product: Product::Linear,
                },
                side: side(&v["side"]).ok_or_else(|| bad("orders"))?,
                qty: dec(&v["quantity"]).unwrap_or_default(),
                filled: Decimal::ZERO,
                price: trigger,
                take_profit: trigger.filter(|_| tp),
                stop_loss: trigger.filter(|_| kind.starts_with("STOP")),
                reduce: v["reduceOnly"] == true || v["closePosition"] == true,
                trigger: true,
                plain: false,
                post: false,
                whole: v["closePosition"] == true,
                grid: None,
            });
        }
        Ok(out)
    }

    fn place(&self, o: &Order, m: &Market, _: Stamp) -> Result<Call, String> {
        let c = shared::place("/fapi/v1/order", o, m);
        Ok(match (o.hedge, o.dir, o.action) {
            // In hedge mode the side of the position says it all, and `reduceOnly` is an error.
            (true, Dir::Long, _) => c.with("positionSide", "LONG"),
            (true, Dir::Short, _) => c.with("positionSide", "SHORT"),
            (false, _, Action::Reduce) => c.with("reduceOnly", "true"),
            (false, _, Action::Open) => c,
        })
    }
    fn read_placed(&self, v: &Value) -> Submit {
        shared::placed(v)
    }
    fn find(&self, id: &str, m: &Market) -> Vec<Call> {
        let p = [("symbol", m.symbol.as_str()), ("origClientOrderId", id)];
        vec![Call::get("/fapi/v1/order", &p).private()]
    }
    fn read_found(&self, v: &Value, id: &str) -> Option<Found> {
        (v["clientOrderId"] == id).then(|| Found {
            venue_id: text(&v["orderId"]),
        })
    }
    fn cancel(&self, o: &OpenOrder) -> Call {
        if o.trigger {
            shared::delete("/fapi/v1/algoOrder", o, "algoId")
        } else {
            shared::delete("/fapi/v1/order", o, "orderId")
        }
    }

    fn amend(
        &self,
        o: &OpenOrder,
        units: Decimal,
        price: Decimal,
        m: &Market,
        _: Stamp,
    ) -> Result<Call, String> {
        let c = Call {
            method: Method::Put,
            ..Call::get("/fapi/v1/order", &[("symbol", &m.symbol)]).private()
        }
        .with("orderId", &o.venue_id)
        .with("side", if o.side == Side::Buy { "BUY" } else { "SELL" })
        .with("quantity", units.normalize().to_string())
        .with("price", price.normalize().to_string());
        // Left out, the order would lose it.
        Ok(if o.reduce {
            c.with("reduceOnly", "true")
        } else {
            c
        })
    }

    fn set_leverage(
        &self,
        m: &Market,
        (leverage, margin): (Decimal, Margin),
        now: Option<&Setting>,
        _: bool,
    ) -> Result<Vec<Call>, String> {
        let mut out = vec![];
        // "No need to change" is an error at Binance.
        if now.and_then(|n| n.margin) != Some(margin) {
            let mode = match margin {
                Margin::Cross => "CROSSED",
                Margin::Isolated => "ISOLATED",
            };
            out.push(
                Call::post("/fapi/v1/marginType", &[("symbol", &m.symbol)])
                    .with("marginType", mode)
                    .private(),
            );
        }
        if now.and_then(|n| n.leverage) != Some(leverage) {
            out.push(
                Call::post("/fapi/v1/leverage", &[("symbol", &m.symbol)])
                    .with("leverage", leverage.normalize().to_string())
                    .private(),
            );
        }
        Ok(out)
    }

    fn protect(&self, p: &Protect) -> Result<Vec<Call>, String> {
        let long = p.position.dir == Dir::Long;
        let one = |kind: &str, price: Decimal| {
            let c = Call::post("/fapi/v1/algoOrder", &[("algoType", "CONDITIONAL")])
                .with("symbol", &p.market.symbol)
                .with("side", if long { "SELL" } else { "BUY" })
                .with("type", kind)
                .with("triggerPrice", price.normalize().to_string())
                .with("closePosition", "true")
                .private();
            match (p.hedge, long) {
                (false, _) => c,
                (true, true) => c.with("positionSide", "LONG"),
                (true, false) => c.with("positionSide", "SHORT"),
            }
        };
        let tp = p.take_profit.map(|x| one("TAKE_PROFIT_MARKET", x));
        let sl = p.stop_loss.map(|x| one("STOP_MARKET", x));
        Ok(tp.into_iter().chain(sl).collect())
    }
}
