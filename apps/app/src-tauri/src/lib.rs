mod agent;
mod auth;
mod background;
#[cfg(desktop)]
mod exchange;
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
    let builder = background::install(builder).manage(exchange::Exchange::default());
    let builder = builder.plugin(tauri_plugin_deep_link::init());
    #[cfg(mobile)]
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(auth::store::init());
    // Keys are typed in the main window: it must never become a page from the internet that looks the same.
    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri::plugin::Builder::<_, ()>::new("own-pages")
            .on_navigation(|_, url| {
                exchange::own_page(url) || exchange::own_file(url) || url.as_str() == "about:blank"
            })
            .build(),
    );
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
            exchange::exchange_overview,
            #[cfg(desktop)]
            exchange::exchange_connect,
            #[cfg(desktop)]
            exchange::exchange_save,
            #[cfg(desktop)]
            exchange::exchange_remove,
            #[cfg(desktop)]
            exchange::exchange_rights,
            #[cfg(desktop)]
            exchange::exchange_snapshot,
            #[cfg(desktop)]
            exchange::exchange_markets,
            #[cfg(desktop)]
            exchange::exchange_history,
            #[cfg(desktop)]
            exchange::exchange_questions,
            #[cfg(desktop)]
            exchange::exchange_run,
            #[cfg(desktop)]
            exchange::exchange_dismiss,
            #[cfg(desktop)]
            exchange::trusted_state,
            #[cfg(desktop)]
            exchange::trusted_answer,
            #[cfg(desktop)]
            exchange::trusted_close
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

    /// The order calculator (`crates/trade-wasm`) is WebAssembly. Without this it does not load in the desktop app, and only
    /// there: the browser tests have no such policy.
    #[test]
    fn the_page_may_run_the_calculator_but_no_text_as_code() {
        let conf = include_str!("../tauri.conf.json");
        let csp = conf.lines().find(|l| l.contains("\"csp\"")).unwrap();
        assert!(csp.contains("script-src 'self' 'wasm-unsafe-eval';"));
    }

    #[cfg(desktop)]
    #[test]
    fn windows_only_show_pages_of_the_app() {
        let own = |u: &str| super::exchange::own_page(&u.parse().unwrap());
        assert!(own("tauri://localhost/index.html") && own("http://tauri.localhost/trusted.html"));
        for u in [
            "https://evil.example/trusted.html",
            "https://tauri.localhost.evil.example/",
            "http://tauri.localhost:8080/",
            "tauri://evil/",
            "data:text/html,hi",
            "file:///etc/passwd",
        ] {
            assert!(!own(u), "{u}");
        }
        // Saving a chart or a table still works.
        let file = |u: &str| super::exchange::own_file(&u.parse().unwrap());
        assert!(file("blob:tauri://localhost/1-2-3") && file("blob:http://tauri.localhost/1"));
        assert!(!file("blob:https://evil.example/1") && !file("tauri://localhost/"));
    }

    /// The most important rule of the exchange windows: a page that got into the main window cannot confirm anything.
    /// It can hand in a key, but there is no command that gives one back.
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
        let trusted = ["trusted_state", "trusted_answer", "trusted_close"];
        for cmd in trusted {
            assert!(allowed("trusted", cmd), "{cmd}");
            assert!(!allowed("main", cmd) && !allowed("other", cmd), "{cmd}");
        }
        for cmd in [
            "exchange_run",
            "exchange_connect",
            "exchange_save",
            "exchange_snapshot",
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
            // Nor draw a menu over it, or move, hide or close windows.
            "plugin:menu|new",
            "plugin:menu|popup",
            "plugin:menu|set_as_window_menu",
            "plugin:window|close",
            "plugin:event|emit",
            "plugin:event|emit_to",
        ] {
            assert!(!allowed("main", cmd), "{cmd}");
        }
    }
}
