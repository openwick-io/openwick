use openwick_core::{binance::BinanceClient, Candle, CoreError, Interval};

/// Example command: fetch klines through `openwick-core`.
///
/// Called from the UI as `invoke('fetch_klines', { symbol, interval, limit })` (see
/// `apps/app/src/data/tauri.ts`). Network access happens in Rust, so the webview needs no CORS
/// exceptions or HTTP permissions.
#[tauri::command]
async fn fetch_klines(
    symbol: String,
    interval: String,
    limit: Option<u32>,
) -> Result<Vec<Candle>, CoreError> {
    let interval: Interval = interval.parse()?;
    BinanceClient::new()
        .klines(&symbol, interval, limit.unwrap_or(500))
        .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![fetch_klines])
        .run(tauri::generate_context!())
        .expect("error while running Openwick");
}
