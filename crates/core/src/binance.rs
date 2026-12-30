//! Binance public spot klines (`GET /api/v3/klines`). No API key required.

use crate::{Candle, CoreError, Interval};
use serde_json::Value;

pub const DEFAULT_BASE_URL: &str = "https://api.binance.com";
/// Binance caps `limit` at 1000.
pub const MAX_LIMIT: u32 = 1000;

/// Minimal client for Binance's public market data.
#[derive(Debug, Clone)]
pub struct BinanceClient {
    http: reqwest::Client,
    base_url: String,
}

impl Default for BinanceClient {
    fn default() -> Self {
        Self::new()
    }
}

impl BinanceClient {
    pub fn new() -> Self {
        Self::with_base_url(DEFAULT_BASE_URL)
    }

    /// Point the client elsewhere (a proxy, `api.binance.us`, or a mock server in tests).
    pub fn with_base_url(base_url: impl Into<String>) -> Self {
        let http = reqwest::Client::builder();
        // A phone that slept may still hold a dead connection: give up, so that the app can ask again.
        #[cfg(not(target_arch = "wasm32"))]
        let http = http.timeout(std::time::Duration::from_secs(20));
        Self {
            http: http.build().unwrap_or_default(),
            base_url: base_url.into().trim_end_matches('/').to_string(),
        }
    }

    /// Fetch the most recent `limit` candles (clamped to 1..=1000), oldest first.
    pub async fn klines(
        &self,
        symbol: &str,
        interval: Interval,
        limit: u32,
    ) -> Result<Vec<Candle>, CoreError> {
        self.klines_before(symbol, interval, limit, None).await
    }

    /// Like [`Self::klines`], but only candles that open before `before` (Unix ms), for older history.
    pub async fn klines_before(
        &self,
        symbol: &str,
        interval: Interval,
        limit: u32,
        before: Option<i64>,
    ) -> Result<Vec<Candle>, CoreError> {
        let symbol = normalize_symbol(symbol)?;
        let limit = limit.clamp(1, MAX_LIMIT);
        let url = format!("{}/api/v3/klines", self.base_url);
        let mut query = vec![
            ("symbol", symbol),
            ("interval", interval.as_str().to_string()),
            ("limit", limit.to_string()),
        ];
        if let Some(t) = before {
            query.push(("endTime", (t - 1).to_string()));
        }
        let resp = self.http.get(url).query(&query).send().await?;
        let status = resp.status();
        let body = resp.text().await?;
        if !status.is_success() {
            return Err(CoreError::Api {
                status: status.as_u16(),
                message: api_message(&body),
            });
        }
        parse_klines(&body)
    }
}

/// Uppercase and validate a symbol like `btcusdt` -> `BTCUSDT`.
pub fn normalize_symbol(symbol: &str) -> Result<String, CoreError> {
    let s = symbol.trim().to_ascii_uppercase();
    let ok = (2..=20).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric());
    if ok {
        Ok(s)
    } else {
        Err(CoreError::InvalidInput(format!(
            "invalid symbol '{symbol}'"
        )))
    }
}

/// Binance errors look like `{"code":-1121,"msg":"Invalid symbol."}`.
fn api_message(body: &str) -> String {
    serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("msg").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(|| body.chars().take(200).collect())
}

/// Parse a klines response body: an array of
/// `[openTime, "open", "high", "low", "close", "volume", closeTime, ...]`.
pub fn parse_klines(body: &str) -> Result<Vec<Candle>, CoreError> {
    let v: Value = serde_json::from_str(body)?;
    let rows = v
        .as_array()
        .ok_or_else(|| CoreError::Parse("expected a JSON array of klines".into()))?;
    rows.iter().map(parse_row).collect()
}

fn parse_row(row: &Value) -> Result<Candle, CoreError> {
    let a = row
        .as_array()
        .filter(|a| a.len() >= 6)
        .ok_or_else(|| CoreError::Parse("kline row has fewer than 6 fields".into()))?;
    let num = |i: usize| -> Result<f64, CoreError> {
        let f = match &a[i] {
            Value::String(s) => s.parse::<f64>().ok(),
            Value::Number(n) => n.as_f64(),
            _ => None,
        };
        f.filter(|x| x.is_finite())
            .ok_or_else(|| CoreError::Parse(format!("kline field {i} is not a number")))
    };
    Ok(Candle {
        time: a[0]
            .as_i64()
            .ok_or_else(|| CoreError::Parse("kline open time is not an integer".into()))?,
        open: num(1)?,
        high: num(2)?,
        low: num(3)?,
        close: num(4)?,
        volume: num(5)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const FIXTURE: &str = include_str!("../tests/fixtures/klines_btcusdt_1h.json");

    #[test]
    fn parses_fixture() {
        let c = parse_klines(FIXTURE).unwrap();
        assert_eq!(c.len(), 3);
        assert_eq!(c[0].time, 1_700_000_000_000);
        assert_eq!(c[0].open, 37_000.5);
        assert_eq!(c[0].volume, 123.456);
        assert!(c
            .windows(2)
            .all(|w| w[1].time - w[0].time == Interval::H1.millis()));
    }

    #[test]
    fn rejects_bad_payloads() {
        assert!(matches!(
            parse_klines("{\"code\":-1}"),
            Err(CoreError::Parse(_))
        ));
        assert!(matches!(parse_klines("[[1,2]]"), Err(CoreError::Parse(_))));
        assert!(matches!(
            parse_klines("[[1,\"x\",\"1\",\"1\",\"1\",\"1\"]]"),
            Err(CoreError::Parse(_))
        ));
        assert!(matches!(parse_klines("nope"), Err(CoreError::Parse(_))));
    }

    #[test]
    fn symbol_validation() {
        assert_eq!(normalize_symbol(" btcusdt ").unwrap(), "BTCUSDT");
        assert!(normalize_symbol("BTC/USDT").is_err());
        assert!(normalize_symbol("a").is_err());
        assert!(normalize_symbol("BTC&limit=1").is_err());
    }

    /// One-shot local HTTP server returning a canned response; returns (base_url, request line).
    async fn mock(status: &str, body: &'static str) -> (String, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let status = status.to_string();
        let h = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = sock.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
            req.lines().next().unwrap_or_default().to_string()
        });
        (url, h)
    }

    #[tokio::test]
    async fn client_fetches_and_builds_query() {
        let (url, req) = mock("200 OK", FIXTURE).await;
        let c = BinanceClient::with_base_url(url)
            .klines("btcusdt", Interval::H1, 5000)
            .await
            .unwrap();
        assert_eq!(c.len(), 3);
        let line = req.await.unwrap();
        assert!(line.starts_with("GET /api/v3/klines?"), "{line}");
        assert!(line.contains("symbol=BTCUSDT"), "{line}");
        assert!(line.contains("interval=1h"), "{line}");
        assert!(line.contains("limit=1000"), "{line}");
    }

    #[tokio::test]
    async fn client_surfaces_api_errors() {
        let (url, _h) = mock(
            "400 Bad Request",
            "{\"code\":-1121,\"msg\":\"Invalid symbol.\"}",
        )
        .await;
        let err = BinanceClient::with_base_url(url)
            .klines("NOPE", Interval::M1, 10)
            .await
            .unwrap_err();
        match err {
            CoreError::Api { status, message } => {
                assert_eq!(status, 400);
                assert_eq!(message, "Invalid symbol.");
            }
            e => panic!("unexpected {e:?}"),
        }
    }

    #[tokio::test]
    async fn invalid_symbol_never_hits_network() {
        let err = BinanceClient::with_base_url("http://127.0.0.1:1")
            .klines("bad symbol", Interval::M1, 10)
            .await
            .unwrap_err();
        assert!(matches!(err, CoreError::InvalidInput(_)));
    }
}
