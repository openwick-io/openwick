//! Native script execution for the `run_script` command (see `lib.rs`): the same engine that the browser runs
//! as wasm, so free indicators and strategies run on the user's device at native speed, with no server involved.
//!
//! This module has no Tauri dependency, so it can be unit-tested and checked without the webview libraries.
use openwick_script::{RunInput, RunResult, ScriptError};

/// Runs a script. `openwick_script::run` applies the default time/memory limits and never panics: every failure
/// (compile error, limit hit, internal error) comes back in `RunResult::error`.
pub fn run_script_sync(source: &str, input: &RunInput) -> RunResult {
    openwick_script::run(source, input)
}

/// Result for a run whose worker thread died before answering.
pub fn engine_stopped(bars: usize) -> RunResult {
    RunResult::failed(
        bars,
        ScriptError::new("The script engine stopped unexpectedly", None),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use openwick_script::{test_utils, Kind};

    #[test]
    fn runs_an_indicator() {
        let input = RunInput {
            bars: test_utils::synthetic_bars(60).into(),
            symbol: "TEST".into(),
            interval: "1h".into(),
            params: serde_json::json!({ "length": 5 }),
            kind: Kind::Indicator,
        };
        let r = run_script_sync(r#"plot("SMA", sma(close, param("length", 10)))"#, &input);
        assert!(r.error.is_none());
        assert_eq!(r.plots[0].points.len(), 60);
    }

    #[test]
    fn reports_script_errors_with_a_line() {
        let input = RunInput {
            bars: test_utils::synthetic_bars(10).into(),
            symbol: String::new(),
            interval: String::new(),
            params: serde_json::json!({}),
            kind: Kind::Indicator,
        };
        let r = run_script_sync("x = 1\ny = nope(", &input);
        assert!(r.error.is_some());
    }
}
