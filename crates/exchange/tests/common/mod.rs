#![allow(dead_code)]
use openwick_exchange::*;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

pub struct Now;
impl Clock for Now {
    fn now(&self) -> i64 {
        1_798_557_900_000
    }
    fn wait(&self, _: Duration) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> {
        Box::pin(std::future::ready(()))
    }
}

/// A clock that is moved by hand.
#[derive(Default)]
pub struct Later(pub std::sync::atomic::AtomicI64);
impl Clock for Later {
    fn now(&self) -> i64 {
        Now.now() + self.0.load(Ordering::SeqCst)
    }
    fn wait(&self, d: Duration) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> {
        self.0.fetch_add(d.as_millis() as i64, Ordering::SeqCst);
        // Lets others run, like real waiting.
        Box::pin(tokio::task::yield_now())
    }
}

/// What the pretend exchange does with an order.
#[derive(Clone, Copy, PartialEq)]
pub enum Mood {
    Ok,
    /// Takes the order, but the answer never arrives.
    TakesAndTimesOut,
    /// The same, and it takes a few lookups until the order shows up.
    ShowsUpLate,
    /// The request got lost on the way.
    Loses,
    Offline,
    Poor,
    Garbage,
}

/// A pretend Bitget. Answers have the shape of the examples in the official documentation.
pub struct FakeBitget {
    pub mood: Mutex<Mood>,
    pub placed: Mutex<Vec<Value>>,
    pub seen: Mutex<Vec<Request>>,
    lookups: AtomicU32,
    pub hedge: bool,
    pub position: Option<&'static str>,
    pub permissions: Mutex<&'static [&'static str]>,
}

impl FakeBitget {
    pub fn new(mood: Mood) -> Arc<Self> {
        Self::with(mood, false, None)
    }
    pub fn with(mood: Mood, hedge: bool, position: Option<&'static str>) -> Arc<Self> {
        Arc::new(Self {
            mood: Mutex::new(mood),
            placed: Mutex::default(),
            seen: Mutex::default(),
            lookups: AtomicU32::new(0),
            hedge,
            position,
            permissions: Mutex::new(&["uta_trade"]),
        })
    }
    fn answer(&self, r: &Request) -> Result<Reply, SendError> {
        let ok = |data: Value| {
            Ok(Reply {
                status: 200,
                body: json!({ "code": "00000", "msg": "success", "data": data }).to_string(),
            })
        };
        let err = |code: &str, msg: &str| {
            Ok(Reply {
                status: 400,
                body: json!({ "code": code, "msg": msg }).to_string(),
            })
        };
        let mood = *self.mood.lock().unwrap();
        let all: Vec<Value> =
            serde_json::from_str(include_str!("../fixtures/bitget_markets.json")).unwrap();
        let path = r.url.trim_start_matches("https://api.bitget.com");
        let (path, query) = path.split_once('?').unwrap_or((path, ""));
        match path {
            "/api/v3/market/instruments" if query.contains("SPOT") => ok(all[0].clone()),
            "/api/v3/market/instruments" => ok(all[1].clone()),
            "/api/v3/market/tickers" => ok(json!([{ "lastPrice": "50000" }])),
            "/api/v3/account/info" => ok(json!({
                "permType": "read-and-write", "permissions": *self.permissions.lock().unwrap(),
            })),
            "/api/v3/account/settings" => ok(json!({
                "holdMode": if self.hedge { "hedge_mode" } else { "one_way_mode" },
                "symbolConfigList": [
                    { "category": "USDT-FUTURES", "symbol": "BTCUSDT", "marginMode": "isolated" }
                ],
            })),
            "/api/v3/account/assets" => ok(json!({ "assets": [
                { "coin": "USDT", "balance": "10000", "available": "9000" },
                { "coin": "BTC", "balance": "0.5", "available": "0.4" },
            ]})),
            "/api/v3/position/current-position" => ok(match self.position {
                Some(side) => json!({ "list": [{
                    "symbol": "BTCUSDT", "posSide": side, "total": "0.2", "avgPrice": "48000",
                    "markPrice": "50000", "unrealisedPnl": "400", "leverage": "3",
                    "marginMode": "crossed", "liquidationPrice": "-1",
                }]}),
                None => json!({ "list": null }),
            }),
            "/api/v3/trade/unfilled-orders" => ok(json!({ "list": [] })),
            "/api/v3/trade/unfilled-strategy-orders" => ok(json!([])),
            "/api/v3/trade/order-info" => {
                let n = self.lookups.fetch_add(1, Ordering::SeqCst);
                let hidden = mood == Mood::ShowsUpLate && n < 2;
                let id = query.trim_start_matches("clientOid=");
                let placed = self.placed.lock().unwrap();
                if !hidden && placed.iter().any(|o| o["clientOid"] == id) {
                    ok(json!({ "orderId": "77", "clientOid": id, "orderStatus": "filled" }))
                } else {
                    err("25204", "Order does not exist")
                }
            }
            "/api/v3/trade/place-order" => {
                if mood == Mood::Offline {
                    return Err(SendError::NotSent("no route".into()));
                }
                if mood == Mood::Poor {
                    return err("25202", "Insufficient balance");
                }
                if mood != Mood::Loses {
                    let body: Value = serde_json::from_str(&r.body).unwrap();
                    self.placed.lock().unwrap().push(body);
                }
                match mood {
                    Mood::Ok => ok(json!({ "orderId": "77", "clientOid": "x" })),
                    Mood::Garbage => Ok(Reply {
                        status: 502,
                        body: "<html>Bad gateway</html>".into(),
                    }),
                    _ => Err(SendError::Lost("timeout".into())),
                }
            }
            other => panic!("unexpected request {other}"),
        }
    }
    pub fn count(&self, path: &str) -> usize {
        let seen = self.seen.lock().unwrap();
        seen.iter().filter(|r| r.url.contains(path)).count()
    }
}

impl Transport for FakeBitget {
    fn send(&self, r: Request) -> Sending<'_> {
        self.seen.lock().unwrap().push(r.clone());
        Box::pin(std::future::ready(self.answer(&r)))
    }
}

/// A new file name per test.
pub fn journal_path() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let n = N.fetch_add(1, Ordering::SeqCst);
    let p = std::env::temp_dir().join(format!("openwick-journal-{}-{n}", std::process::id()));
    let _ = std::fs::remove_file(&p);
    p
}

pub fn params(body: &str) -> HashMap<String, String> {
    body.split('&')
        .filter_map(|p| p.split_once('='))
        .map(|(k, v)| (k.into(), v.into()))
        .collect()
}
