//! The trading core of Openwick: order types, size rules and the paper account.
//!
//! Pure on purpose: no network, no files, no clock and no randomness. Prices and times are passed in, so everything
//! here can be tested exactly and runs the same in the desktop app and in the browser. Money is never a float.
pub mod futures;
pub mod grid;
pub mod paper;
pub mod types;

pub use grid::{Grid, Rung, Total};
pub use types::{Instrument, Kind, Side, Size, Tif};
