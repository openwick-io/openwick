mod auth;
mod background;
mod script;

use openwick_core::{binance::BinanceClient, Candle, CoreError, Interval};
use openwick_script::{RunInput, RunResult};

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

/// Runs an Openwick script natively (`invoke('run_script', { source, input })`, see
/// `apps/app/src/scripts/runtime.ts`). The interpreter runs on a blocking thread so the UI and the async runtime
/// never wait for it. Script problems are returned inside `RunResult::error`, never as a command error.
#[tauri::command]
async fn run_script(source: String, input: RunInput) -> RunResult {
    let bars = input.bars.len();
    tauri::async_runtime::spawn_blocking(move || script::run_script_sync(&source, &input))
        .await
        .unwrap_or_else(|_| script::engine_stopped(bars))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // openwick://auth/callback brings the browser back into the app after signing in on a phone (Android may stop
    // the app's loopback server while the browser is in front).
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = background::install(builder);
    let builder = builder.plugin(tauri_plugin_deep_link::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_opener::init());
    builder
        .manage(auth::AuthState::default())
        .invoke_handler(tauri::generate_handler![
            fetch_klines,
            run_script,
            auth::auth_loopback_start,
            auth::auth_loopback_wait,
            auth::keychain_get,
            auth::keychain_set,
            auth::keychain_delete,
            auth::open_external,
            background::background_set,
            background::notify
        ])
        .build(tauri::generate_context!())
        .expect("error while running Openwick")
        .run(|_app, _event| {
            // Clicking the dock icon brings a window back that was closed to the menu bar.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                background::show(_app);
            }
        });
}
