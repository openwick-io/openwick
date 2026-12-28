//! Background alerts: with the switch on, closing the window hides it and Openwick stays in the system tray, so the
//! web view keeps its price streams and alerts keep firing. The switch itself lives in the UI
//! (`apps/app/src/alerts/background.ts`), which sends it here on every start. Desktop only; the commands exist on
//! mobile because all commands are registered in one list.

#[cfg(desktop)]
pub use desktop::*;
#[cfg(mobile)]
pub use mobile::*;

#[cfg(desktop)]
mod desktop {
    use std::panic::{catch_unwind, AssertUnwindSafe};
    use std::sync::atomic::{AtomicBool, Ordering};

    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::{AppHandle, Builder, Emitter, Manager, WindowEvent, Wry};
    use tauri_plugin_notification::NotificationExt;

    const TRAY: &str = "openwick";
    const WINDOW: &str = "main";
    /// Payload `true` when the window was closed to the tray, `false` when it is back.
    const HIDDEN_EVENT: &str = "openwick://hidden";

    #[derive(Default)]
    struct Background(AtomicBool);

    pub fn install(builder: Builder<Wry>) -> Builder<Wry> {
        // Must be the first plugin. Starting Openwick again shows the hidden window: some Linux desktops have no
        // tray, and a second copy would fire every alert twice. Not on macOS: the system already reopens the running
        // app (`RunEvent::Reopen` in lib.rs), and the plugin's fixed socket in /tmp would let another user of the Mac
        // keep Openwick from starting.
        #[cfg(not(target_os = "macos"))]
        let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show(app)
        }));
        builder
            .plugin(tauri_plugin_notification::init())
            .manage(Background::default())
            .on_window_event(|window, event| {
                let WindowEvent::CloseRequested { api, .. } = event else {
                    return;
                };
                let app = window.app_handle();
                if window.label() == WINDOW && app.state::<Background>().0.load(Ordering::Relaxed) {
                    api.prevent_close();
                    if window.hide().is_ok() {
                        let _ = app.emit(HIDDEN_EVENT, true);
                    }
                }
            })
    }

    pub fn show(app: &AppHandle) {
        if let Some(w) = app.get_webview_window(WINDOW) {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
            let _ = app.emit(HIDDEN_EVENT, false);
        }
    }

    fn add_tray(app: &AppHandle) -> tauri::Result<()> {
        let open = MenuItem::with_id(app, "open", "Open Openwick", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
        let mut tray = TrayIconBuilder::with_id(TRAY)
            .tooltip("Openwick: alerts are running")
            .menu(&Menu::with_items(app, &[&open, &quit])?)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, e| match e.id().as_ref() {
                "open" => show(app),
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, e| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = e
                {
                    show(tray.app_handle());
                }
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(app).map(|_| ())
    }

    /// Turns "keep running when the window is closed" on or off. Runs on the main thread (not `async`), as the tray needs.
    #[tauri::command]
    pub fn background_set(app: AppHandle, enabled: bool) -> Result<(), String> {
        let background = app.state::<Background>();
        if !enabled {
            // First, so that closing the window quits even if the tray icon cannot be updated.
            background.0.store(false, Ordering::Relaxed);
        }
        if let Some(tray) = app.tray_by_id(TRAY) {
            // Hidden, not removed: on Linux a removed icon stays registered with the desktop.
            tray.set_visible(enabled)
                .map_err(|e| format!("could not update the tray icon: {e}"))?;
        } else if enabled {
            // On Linux the tray library is loaded at run time, and the binding panics when it is not installed.
            catch_unwind(AssertUnwindSafe(|| add_tray(&app)))
                .map_err(|_| "the system tray library is not installed".to_string())?
                .map_err(|e| format!("could not add the tray icon: {e}"))?;
        }
        background.0.store(enabled, Ordering::Relaxed);
        Ok(())
    }

    /// A notification from the operating system. The web view's own `Notification` does not exist on macOS and needs
    /// a permission prompt that the web view never shows on Linux.
    #[tauri::command]
    pub fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
        app.notification()
            .builder()
            .title(title)
            .body(body)
            .show()
            .map_err(|e| format!("could not show the notification: {e}"))
    }
}

#[cfg(mobile)]
mod mobile {
    #[tauri::command]
    pub fn background_set(enabled: bool) -> Result<(), String> {
        let _ = enabled;
        Err("background alerts are not available on phones yet".into())
    }

    #[tauri::command]
    pub fn notify(title: String, body: String) -> Result<(), String> {
        let _ = (title, body);
        Err("not available on phones yet".into())
    }
}
