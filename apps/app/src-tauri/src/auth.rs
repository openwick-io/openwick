//! Desktop auth commands (docs/AUTH.md 3.1 and 4). The logic lives in `openwick_core::auth`; this file is the
//! thin Tauri/OS glue: one active loopback attempt, the OS keychain, and opening the system browser.

use std::sync::Mutex;
use std::time::Duration;

use openwick_core::auth::{self, Callback, Loopback};
use serde::Serialize;

#[cfg(desktop)]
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

// Desktop: the OS keychain.
#[cfg(desktop)]
mod store {
    use super::{auth, SERVICE};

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

    pub async fn keychain_set(key: String, value: String) -> Result<(), String> {
        auth::validate_keychain_value(&value)?;
        let e = entry(&key)?;
        tauri::async_runtime::spawn_blocking(move || e.set_password(&value).map_err(keychain_err))
            .await
            .map_err(|e| e.to_string())?
    }

    pub async fn keychain_delete(key: String) -> Result<(), String> {
        let e = entry(&key)?;
        tauri::async_runtime::spawn_blocking(move || match e.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(keychain_err(e)),
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

// Android and iOS have no keychain crate here: the tokens live in a file in the app's private data directory,
// which other apps cannot read.
#[cfg(mobile)]
mod store {
    use super::auth;
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use tauri::Manager;

    fn file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("keychain unavailable: {e}"))?;
        std::fs::create_dir_all(&dir).map_err(|e| format!("keychain unavailable: {e}"))?;
        Ok(dir.join("auth.json"))
    }

    fn load(app: &tauri::AppHandle) -> Result<BTreeMap<String, String>, String> {
        match std::fs::read(file(app)?) {
            Ok(b) => Ok(serde_json::from_slice(&b).unwrap_or_default()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(e) => Err(format!("keychain error: {e}")),
        }
    }

    fn save(app: &tauri::AppHandle, m: &BTreeMap<String, String>) -> Result<(), String> {
        let b = serde_json::to_vec(m).map_err(|e| format!("keychain error: {e}"))?;
        // Written next to it first: Android may stop the app at any moment, and half a file would sign the user out.
        // Both names are left out of backups (gen/android, res/xml).
        let path = file(app)?;
        let new = path.with_extension("json.new");
        std::fs::write(&new, b)
            .and_then(|()| std::fs::rename(&new, &path))
            .map_err(|e| format!("keychain error: {e}"))
    }

    pub async fn keychain_get(
        app: tauri::AppHandle,
        key: String,
    ) -> Result<Option<String>, String> {
        auth::validate_keychain_key(&key)?;
        Ok(load(&app)?.remove(&key))
    }

    pub async fn keychain_set(
        app: tauri::AppHandle,
        key: String,
        value: String,
    ) -> Result<(), String> {
        auth::validate_keychain_key(&key)?;
        auth::validate_keychain_value(&value)?;
        let mut m = load(&app)?;
        m.insert(key, value);
        save(&app, &m)
    }

    pub async fn keychain_delete(app: tauri::AppHandle, key: String) -> Result<(), String> {
        auth::validate_keychain_key(&key)?;
        let mut m = load(&app)?;
        if m.remove(&key).is_some() {
            save(&app, &m)?;
        }
        Ok(())
    }
}

#[cfg(desktop)]
#[tauri::command]
pub async fn keychain_get(key: String) -> Result<Option<String>, String> {
    store::keychain_get(key).await
}

#[cfg(desktop)]
#[tauri::command]
pub async fn keychain_set(key: String, value: String) -> Result<(), String> {
    store::keychain_set(key, value).await
}

#[cfg(desktop)]
#[tauri::command]
pub async fn keychain_delete(key: String) -> Result<(), String> {
    store::keychain_delete(key).await
}

#[cfg(mobile)]
#[tauri::command]
pub async fn keychain_get(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {
    store::keychain_get(app, key).await
}

#[cfg(mobile)]
#[tauri::command]
pub async fn keychain_set(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {
    store::keychain_set(app, key, value).await
}

#[cfg(mobile)]
#[tauri::command]
pub async fn keychain_delete(app: tauri::AppHandle, key: String) -> Result<(), String> {
    store::keychain_delete(app, key).await
}

#[cfg(desktop)]
#[tauri::command]
pub fn open_external(url: String) -> Result<(), String> {
    auth::validate_external_url(&url)?;
    opener::open_browser(&url).map_err(|e| format!("could not open the browser: {e}"))
}

#[cfg(mobile)]
#[tauri::command]
pub fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    auth::validate_external_url(&url)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("could not open the browser: {e}"))
}
