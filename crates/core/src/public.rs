//! Public market data of exchanges that do not let web pages read it. Not a general proxy: only these addresses.

use crate::CoreError;

const ALLOWED: &[&str] = &[
    "https://fapi.bitunix.com/api/v1/futures/market/",
    "https://futures.kraken.com/api/charts/v1/trade/",
    "https://futures.kraken.com/derivatives/api/v3/instruments",
];

/// Characters that these addresses need. No `%`, `@`, `\\` or `..`, so the prefix check cannot be tricked.
pub fn allowed(url: &str) -> bool {
    url.len() < 400
        && !url.contains("..")
        && url
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b":/?&=._-".contains(&b))
        && ALLOWED.iter().any(|p| url.starts_with(p))
}

/// Status and body of a GET.
pub async fn get(url: &str) -> Result<(u16, String), CoreError> {
    if !allowed(url) {
        return Err(CoreError::Api {
            status: 0,
            message: "This address is not allowed.".into(),
        });
    }
    let b = reqwest::Client::builder();
    #[cfg(not(target_arch = "wasm32"))]
    let b = b
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(20));
    let resp = b.build()?.get(url).send().await?;
    Ok((resp.status().as_u16(), resp.text().await?))
}

#[cfg(test)]
mod tests {
    use super::allowed;

    #[test]
    fn only_market_data_addresses() {
        for ok in [
            "https://fapi.bitunix.com/api/v1/futures/market/kline?symbol=BTCUSDT&interval=1h&limit=200",
            "https://futures.kraken.com/api/charts/v1/trade/PF_XBTUSD/1h?count=500&to=1767225600",
            "https://futures.kraken.com/derivatives/api/v3/instruments",
        ] {
            assert!(allowed(ok), "{ok}");
        }
        for bad in [
            "http://fapi.bitunix.com/api/v1/futures/market/kline",
            "https://fapi.bitunix.com/api/v1/futures/account",
            "https://fapi.bitunix.com/api/v1/futures/market/../account",
            "https://fapi.bitunix.com/api/v1/futures/market/%2e%2e/account",
            "https://fapi.bitunix.com@evil.example/api/v1/futures/market/",
            "https://fapi.bitunix.com.evil.example/api/v1/futures/market/",
            "https://localhost/",
        ] {
            assert!(!allowed(bad), "{bad}");
        }
    }

    /// Talks to the real exchanges: `cargo test -p openwick-core real_hosts -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_hosts_answer() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        for url in [
            "https://fapi.bitunix.com/api/v1/futures/market/kline?symbol=BTCUSDT&interval=1h&limit=1",
            "https://futures.kraken.com/api/charts/v1/trade/PF_XBTUSD/1h?count=1",
            "https://futures.kraken.com/derivatives/api/v3/instruments",
        ] {
            let (status, body) = rt.block_on(super::get(url)).unwrap();
            println!("{status} {} bytes {url}", body.len());
            assert_eq!(status, 200);
            assert!(body.starts_with('{'));
        }
    }
}
