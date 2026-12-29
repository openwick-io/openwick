//! `apply(state, command)` for the app. See `openwick_trade::paper`.
use wasm_bindgen::prelude::wasm_bindgen;

/// JSON in, JSON out: `{"ok": {...}}` or `{"error": "..."}`. An empty `state` starts a new account.
#[wasm_bindgen]
pub fn apply(state: &str, command: &str) -> String {
    openwick_trade::paper::apply_json(state, command)
}
