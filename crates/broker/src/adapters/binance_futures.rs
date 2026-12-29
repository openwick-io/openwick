//! Binance USD-M perpetuals. Take profit and stop loss moved to a separate "algo order" list, which is read and
//! cancelled here but not yet written.

use super::binance::{self as shared, side};
use crate::*;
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
        let config = list(config, "settings")?;
        for v in &config {
            let m = match v["marginType"].as_str() {
                Some("CROSSED") => Margin::Cross,
                Some("ISOLATED") => Margin::Isolated,
                _ => continue,
            };
            out.margins.push((text(&v["symbol"]), m));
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
            let conf = config.iter().find(|c| c["symbol"] == symbol.as_str());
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
                leverage: conf.and_then(|c| some(&c["leverage"])),
                margin: out
                    .margins
                    .iter()
                    .find(|(s, _)| *s == symbol)
                    .map(|(_, m)| *m),
                liquidation: some(&v["liquidationPrice"]),
                symbol,
            });
        }
        for v in list(orders, "orders")? {
            out.orders
                .push(shared::order(&v, Product::Linear).ok_or_else(|| bad("orders"))?);
        }
        for v in list(algo, "orders")? {
            let trigger = some(&v["triggerPrice"]);
            let tp = text(&v["orderType"]).starts_with("TAKE_PROFIT");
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
                stop_loss: trigger.filter(|_| !tp),
                reduce: v["reduceOnly"] == true || v["closePosition"] == true,
                trigger: true,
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
}
