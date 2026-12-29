fn main() {
    // With an app manifest Tauri denies every app command that has no permission, so ALL commands are listed.
    // Gate the commands behind explicit `allow-*` permissions (see capabilities/default.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "fetch_klines",
            "public_get",
            "run_script",
            "auth_loopback_start",
            "auth_loopback_wait",
            "keychain_get",
            "keychain_set",
            "keychain_delete",
            "open_external",
            "background_set",
            "notify",
            "agent_set",
            "agent_reply",
            "agent_command",
            "exchange_overview",
            "exchange_open",
            "exchange_snapshot",
            "exchange_markets",
            "exchange_history",
            "exchange_questions",
            "exchange_run",
            "exchange_dismiss",
            "trusted_state",
            "trusted_connect",
            "trusted_save",
            "trusted_remove",
            "trusted_rights",
            "trusted_answer",
            "trusted_close",
        ]),
    ))
    .expect("failed to run tauri-build");
}
