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

// Phones: a file in the app's private data directory, which other apps cannot read. On Android each value is encrypted
// with a key that never leaves the Android Keystore (SecureStore.kt), so a copy of the file is useless elsewhere.
#[cfg(mobile)]
pub(crate) mod store {
    use super::auth;
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use tauri::Manager;

    /// One change of the file at a time.
    static BUSY: Mutex<()> = Mutex::new(());

    #[cfg(target_os = "android")]
    pub struct Keystore(tauri::plugin::PluginHandle<tauri::Wry>);

    pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
        tauri::plugin::Builder::new("secure-store")
            .setup(|_app, _api| {
                #[cfg(target_os = "android")]
                _app.manage(Keystore(
                    _api.register_android_plugin("io.openwick.app", "SecureStore")?,
                ));
                Ok(())
            })
            .build()
    }

    /// `command`: `seal` or `open`. The name of the value is bound to it, so two values cannot be swapped.
    #[cfg(target_os = "android")]
    fn keystore(
        app: &tauri::AppHandle,
        command: &str,
        key: &str,
        value: &str,
    ) -> Result<String, String> {
        #[derive(serde::Deserialize)]
        struct Out {
            value: String,
        }
        app.state::<Keystore>()
            .0
            .run_mobile_plugin::<Out>(command, serde_json::json!({ "key": key, "value": value }))
            .map(|o| o.value)
            .map_err(|e| format!("keychain error: {e}"))
    }

    #[cfg(target_os = "android")]
    fn seal(app: &tauri::AppHandle, key: &str, value: &str) -> Result<String, String> {
        Ok(format!(
            "{}{}",
            auth::SEALED_PREFIX,
            keystore(app, "seal", key, value)?
        ))
    }
    #[cfg(not(target_os = "android"))]
    fn seal(_app: &tauri::AppHandle, _key: &str, value: &str) -> Result<String, String> {
        Ok(value.to_string())
    }

    fn get(app: &tauri::AppHandle, key: &str) -> Result<Option<String>, String> {
        let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
        let mut m = load(app)?;
        let Some(stored) = m.get(key).cloned() else {
            return Ok(None);
        };
        #[cfg(target_os = "android")]
        if let Some(sealed) = stored.strip_prefix(auth::SEALED_PREFIX) {
            return match keystore(app, "open", key, sealed) {
                // Damaged, or its key is gone: it can never be read again, so the user is simply signed out.
                Err(e) if e.contains("AEADBadTagException") => {
                    m.remove(key);
                    save(app, &m).map(|()| None)
                }
                other => other.map(Some),
            };
        }
        // From an app version before the Keystore: encrypt it now. If that fails it is tried again next time.
        if let Ok(v) = seal(app, key, &stored) {
            if v != stored {
                m.insert(key.to_string(), v);
                let _ = save(app, &m);
            }
        }
        Ok(Some(stored))
    }

    fn set(app: &tauri::AppHandle, key: &str, value: &str) -> Result<(), String> {
        let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
        let mut m = load(app)?;
        // Without the Keystore nothing is written, and the old value goes: it would be out of date.
        let sealed = seal(app, key, value);
        match &sealed {
            Ok(v) => m.insert(key.to_string(), v.clone()),
            Err(_) => m.remove(key),
        };
        save(app, &m)?;
        sealed.map(|_| ())
    }

    fn delete(app: &tauri::AppHandle, key: &str) -> Result<(), String> {
        let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
        let mut m = load(app)?;
        if m.remove(key).is_some() {
            save(app, &m)?;
        }
        Ok(())
    }

    async fn blocking<T: Send + 'static>(
        f: impl FnOnce() -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        tauri::async_runtime::spawn_blocking(f)
            .await
            .map_err(|e| e.to_string())?
    }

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
        blocking(move || get(&app, &key)).await
    }

    pub async fn keychain_set(
        app: tauri::AppHandle,
        key: String,
        value: String,
    ) -> Result<(), String> {
        auth::validate_keychain_key(&key)?;
        auth::validate_keychain_value(&value)?;
        blocking(move || set(&app, &key, &value)).await
    }

    pub async fn keychain_delete(app: tauri::AppHandle, key: String) -> Result<(), String> {
        auth::validate_keychain_key(&key)?;
        blocking(move || delete(&app, &key)).await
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
