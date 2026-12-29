//! Openwick for AI agents, over the Model Context Protocol (MCP).
//!
//! `openwick mcp` is started by the agent's program and speaks MCP on stdin and stdout ([`server`]). Chart, alert and
//! script tools are passed on to the running app over a private local connection ([`bridge`]); the backtest tools
//! ([`lab`]) run here, in their own process, so a long test never slows the chart down.
//!
//! Nothing here talks to a server of ours, and there is no tool that can place an order.

pub mod bridge;
pub mod lab;
pub mod server;
pub mod tools;

use std::path::PathBuf;

/// The app identifier from `tauri.conf.json`: the name of the app's data folder.
pub const APP_ID: &str = "io.openwick.app";

/// The folder both sides use to find each other. The same one as Tauri's `app_data_dir`.
pub fn data_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join(APP_ID))
}
