mod agent;
mod auth;
mod background;
#[cfg(desktop)]
mod broker;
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
    before: Option<i64>,
) -> Result<Vec<Candle>, CoreError> {
    let interval: Interval = interval.parse()?;
    BinanceClient::new()
        .klines_before(&symbol, interval, limit.unwrap_or(500), before)
        .await
}

/// Public market data of exchanges that turn web pages away (`apps/app/src/data/native.ts`).
#[tauri::command]
async fn public_get(url: String) -> Result<(u16, String), CoreError> {
    openwick_core::public::get(&url).await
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

/// `openwick mcp`: the server that AI agents start (see `crates/mcp`). No window, and it returns the exit code.
#[cfg(desktop)]
pub fn mcp() -> i32 {
    openwick_mcp::server::run()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // openwick://auth/callback brings the browser back into the app after signing in on a phone (Android may stop
    // the app's loopback server while the browser is in front).
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = background::install(builder).manage(broker::Broker::default());
    let builder = builder.plugin(tauri_plugin_deep_link::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_opener::init());
    builder
        .manage(auth::AuthState::default())
        .manage(agent::Agent::default())
        .invoke_handler(tauri::generate_handler![
            fetch_klines,
            public_get,
            run_script,
            auth::auth_loopback_start,
            auth::auth_loopback_wait,
            auth::keychain_get,
            auth::keychain_set,
            auth::keychain_delete,
            auth::open_external,
            background::background_set,
            background::notify,
            agent::agent_set,
            agent::agent_reply,
            agent::agent_command,
            #[cfg(desktop)]
            broker::broker_overview,
            #[cfg(desktop)]
            broker::broker_open,
            #[cfg(desktop)]
            broker::broker_snapshot,
            #[cfg(desktop)]
            broker::broker_markets,
            #[cfg(desktop)]
            broker::broker_history,
            #[cfg(desktop)]
            broker::broker_questions,
            #[cfg(desktop)]
            broker::broker_run,
            #[cfg(desktop)]
            broker::broker_dismiss,
            #[cfg(desktop)]
            broker::trusted_state,
            #[cfg(desktop)]
            broker::trusted_connect,
            #[cfg(desktop)]
            broker::trusted_save,
            #[cfg(desktop)]
            broker::trusted_remove,
            #[cfg(desktop)]
            broker::trusted_rights,
            #[cfg(desktop)]
            broker::trusted_answer,
            #[cfg(desktop)]
            broker::trusted_close
        ])
        .build(tauri::generate_context!())
        .expect("error while running Openwick")
        .run(|_app, _event| {
            #[cfg(desktop)]
            if let tauri::RunEvent::Exit = _event {
                agent::stop(_app);
            }
            // Clicking the dock icon brings a window back that was closed to the menu bar.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                background::show(_app);
            }
        });
}

#[cfg(test)]
mod tests {
    use tauri::{
        ipc::{CallbackFn, InvokeBody},
        test::{get_ipc_response, mock_builder, INVOKE_KEY},
        webview::InvokeRequest,
        Manager, WebviewWindowBuilder,
    };

    /// The most important rule of the broker windows: a page that got into the main window cannot read keys, switch
    /// trading on or confirm an order.
    #[test]
    fn each_window_only_has_its_own_commands() {
        // Every command answers, so what is left is only the permission.
        let app = mock_builder()
            .invoke_handler(|i| {
                i.resolver.resolve(());
                true
            })
            .build(tauri::generate_context!())
            .unwrap();
        for label in ["main", "trusted", "other"] {
            WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap();
        }
        let allowed = |window: &str, cmd: &str| {
            let request = InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: if cfg!(any(windows, target_os = "android")) {
                    "http://tauri.localhost"
                } else {
                    "tauri://localhost"
                }
                .parse()
                .unwrap(),
                body: InvokeBody::default(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            };
            get_ipc_response(&app.get_webview_window(window).unwrap(), request).is_ok()
        };
        let trusted = [
            "trusted_state",
            "trusted_connect",
            "trusted_save",
            "trusted_remove",
            "trusted_rights",
            "trusted_answer",
            "trusted_close",
        ];
        for cmd in trusted {
            assert!(allowed("trusted", cmd), "{cmd}");
            assert!(!allowed("main", cmd) && !allowed("other", cmd), "{cmd}");
        }
        for cmd in [
            "broker_run",
            "broker_snapshot",
            "keychain_get",
            "public_get",
        ] {
            assert!(allowed("main", cmd), "{cmd}");
            assert!(!allowed("trusted", cmd) && !allowed("other", cmd), "{cmd}");
        }
        // The main window cannot open a window with the name of the trusted one.
        for cmd in [
            "plugin:webview|create_webview_window",
            "plugin:webview|create_webview",
        ] {
            assert!(!allowed("main", cmd), "{cmd}");
        }
    }
}
