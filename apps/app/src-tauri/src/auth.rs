//! Desktop auth commands (docs/AUTH.md 3.1 and 4). The logic lives in `openwick_core::auth`; this file is the
//! thin Tauri/OS glue: one active loopback attempt, the OS keychain, and opening the system browser.

use std::sync::Mutex;
use std::time::Duration;

use openwick_core::auth::{self, Callback, Loopback};
use serde::Serialize;

const SERVICE: &str = "io.openwick.app";
const MAX_TIMEOUT_SECS: u64 = 600;

/// The single active auth attempt. A new `auth_loopback_start` cancels the previous one.
#[derive(Default)]
pub struct AuthState(Mutex<Option<Loopback>>);

#[derive(Serialize)]
pub struct StartResult {
    port: u16,
}

#[tauri::command]
pub fn auth_loopback_start(
    auth: tauri::State<'_, AuthState>,
    timeout_secs: u64,
) -> Result<StartResult, String> {
    let secs = timeout_secs.clamp(1, MAX_TIMEOUT_SECS);
    let mut slot = auth
        .0
        .lock()
        .map_err(|_| "auth state poisoned".to_string())?;
    if let Some(prev) = slot.take() {
        prev.cancel();
    }
    let lb = Loopback::start(Duration::from_secs(secs)).map_err(|e| e.to_string())?;
    let port = lb.port();
    *slot = Some(lb);
    Ok(StartResult { port })
}

#[derive(Serialize)]
pub struct WaitResult {
    code: String,
    state: String,
}

#[tauri::command]
pub async fn auth_loopback_wait(
    auth: tauri::State<'_, AuthState>,
    state: String,
) -> Result<WaitResult, String> {
    let lb = auth
        .0
        .lock()
        .map_err(|_| "auth state poisoned".to_string())?
        .take()
        .ok_or_else(|| "no sign-in attempt is active".to_string())?;
    let out = tauri::async_runtime::spawn_blocking(move || lb.wait(&state))
        .await
        .map_err(|e| e.to_string())?;
    out.map(|Callback { code, state }| WaitResult { code, state })
        .map_err(|e| e.to_string())
}

fn entry(key: &str) -> Result<keyring::Entry, String> {
    auth::validate_keychain_key(key)?;
    keyring::Entry::new(SERVICE, key).map_err(keychain_err)
}

fn keychain_err(e: keyring::Error) -> String {
    match e {
        keyring::Error::PlatformFailure(_) | keyring::Error::NoStorageAccess(_) => {
            format!("keychain unavailable: {e}")
        }
        other => format!("keychain error: {other}"),
    }
}

#[tauri::command]
pub async fn keychain_get(key: String) -> Result<Option<String>, String> {
    let e = entry(&key)?;
    tauri::async_runtime::spawn_blocking(move || match e.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(keychain_err(e)),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn keychain_set(key: String, value: String) -> Result<(), String> {
    auth::validate_keychain_value(&value)?;
    let e = entry(&key)?;
    tauri::async_runtime::spawn_blocking(move || e.set_password(&value).map_err(keychain_err))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn keychain_delete(key: String) -> Result<(), String> {
    let e = entry(&key)?;
    tauri::async_runtime::spawn_blocking(move || match e.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(keychain_err(e)),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_external(url: String) -> Result<(), String> {
    auth::validate_external_url(&url)?;
    opener::open_browser(&url).map_err(|e| format!("could not open the browser: {e}"))
}
