//! AI agents: with the switch in Settings on, programs like Claude Code can use the app through `openwick mcp` (see
//! `crates/mcp`). This is the app's side: it takes the calls and hands them to the web view, which runs them
//! (`apps/app/src/agent`). The switch lives in the UI, which sends it here on every start. Desktop only.

#[cfg(desktop)]
pub use desktop::*;
#[cfg(mobile)]
pub use mobile::*;

#[cfg(desktop)]
mod desktop {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::mpsc::{sync_channel, SyncSender};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use openwick_mcp::bridge::{Call, Listener};
    use openwick_mcp::tools;
    use serde::Serialize;
    use serde_json::Value;
    use tauri::{AppHandle, Emitter, Manager, State};

    const CALL_EVENT: &str = "openwick://agent-call";
    const REFUSED_EVENT: &str = "openwick://agent-refused";
    /// Loading 20,000 candles from a slow exchange takes a while.
    const TIMEOUT: Duration = Duration::from_secs(90);

    type Answer = Result<Value, String>;

    #[derive(Default)]
    pub struct Agent {
        listener: Mutex<Option<Listener>>,
        /// Tools that change something are allowed.
        control: AtomicBool,
        next: AtomicU64,
        waiting: Mutex<HashMap<u64, SyncSender<Answer>>>,
    }

    #[derive(Clone, Serialize)]
    struct CallEvent {
        id: u64,
        #[serde(flatten)]
        call: Call,
    }

    fn handle(app: &AppHandle, call: Call) -> Answer {
        let agent = app.state::<Agent>();
        if !tools::is_read_only(&call.tool) && !agent.control.load(Ordering::SeqCst) {
            // Only for the activity list. The arguments stay here.
            let call = Call {
                args: Value::Null,
                ..call
            };
            let _ = app.emit_to("main", REFUSED_EVENT, call);
            return Err(
                "The user allows AI agents to look only. To let you change things, they can choose \"Look and change\" \
                 in Openwick under Settings, AI agents."
                    .into(),
            );
        }
        let id = agent.next.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = sync_channel(1);
        agent.waiting.lock().unwrap().insert(id, send);
        let answer = app
            .emit_to("main", CALL_EVENT, CallEvent { id, call })
            .map_err(|e| e.to_string())
            .and_then(|()| {
                receive
                    .recv_timeout(TIMEOUT)
                    .unwrap_or_else(|_| Err("Openwick took too long to answer.".into()))
            });
        agent.waiting.lock().unwrap().remove(&id);
        answer
    }

    /// `off`, `read` or `control`.
    #[tauri::command]
    pub async fn agent_set(app: AppHandle, mode: String) -> Result<(), String> {
        let agent = app.state::<Agent>();
        let mut listener = agent.listener.lock().unwrap();
        agent.control.store(mode == "control", Ordering::SeqCst);
        match mode.as_str() {
            "read" | "control" => {
                if listener.is_none() {
                    let dir = openwick_mcp::data_dir().ok_or("this user has no data folder")?;
                    let app = app.clone();
                    *listener = Some(
                        Listener::start(&dir, Arc::new(move |call| handle(&app, call)))
                            .map_err(|e| e.to_string())?,
                    );
                }
            }
            _ => *listener = None,
        }
        Ok(())
    }

    /// The web view's answer to one `openwick://agent-call`.
    #[tauri::command]
    pub fn agent_reply(
        agent: State<'_, Agent>,
        id: u64,
        result: Option<Value>,
        error: Option<String>,
    ) {
        if let Some(send) = agent.waiting.lock().unwrap().remove(&id) {
            let _ = send.try_send(match error {
                Some(e) => Err(e),
                None => Ok(result.unwrap_or(Value::Null)),
            });
        }
    }

    /// The program agents start, for the setup instructions.
    #[tauri::command]
    pub fn agent_command() -> Result<String, String> {
        // Inside an AppImage the running file is in a folder that disappears when the app is closed.
        std::env::var("APPIMAGE").or_else(|_| {
            std::env::current_exe()
                .map(|p| p.display().to_string())
                .map_err(|e| e.to_string())
        })
    }

    /// Removes the address file when the app quits.
    pub fn stop(app: &AppHandle) {
        *app.state::<Agent>().listener.lock().unwrap() = None;
    }
}

#[cfg(mobile)]
mod mobile {
    use serde_json::Value;

    #[derive(Default)]
    pub struct Agent;

    const NOT_HERE: &str = "AI agents are not available on phones yet";

    #[tauri::command]
    pub fn agent_set(mode: String) -> Result<(), String> {
        let _ = mode;
        Err(NOT_HERE.into())
    }

    #[tauri::command]
    pub fn agent_reply(id: u64, result: Option<Value>, error: Option<String>) {
        let _ = (id, result, error);
    }

    #[tauri::command]
    pub fn agent_command() -> Result<String, String> {
        Err(NOT_HERE.into())
    }
}
