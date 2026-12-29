//! Openwick core.
//!
//! Platform-neutral building blocks shared by every Openwick shell:
//!
//! * [`Candle`] / [`Interval`]: the market data model (mirrors the TypeScript `Candle`).
//! * [`binance`]: a client for Binance's public, key-less klines REST endpoint.
//! * [`CoreError`]: one error type that is `Serialize`, so it can be returned from Tauri commands.
//!
//! The crate has no Tauri dependency, so it can be used from the desktop shell today and compiled
//! to WASM (reqwest falls back to `fetch` there) or exposed through other bindings later.

pub mod auth;
pub mod binance;
mod error;
mod model;
pub mod public;

pub use error::CoreError;
pub use model::{Candle, Interval};
