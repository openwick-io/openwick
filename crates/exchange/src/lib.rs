//! Exchange connections. An [`Adapter`] only describes one exchange: it builds requests and reads answers. Everything
//! that must be right for all of them lives in [`Connection`]: keys, clock, limits, the journal, and the rule that an
//! order is sent once. See `docs/EXCHANGES.md`.

mod adapter;
pub mod adapters;
mod change;
mod desk;
mod http;
mod journal;
mod rules;
mod runtime;
pub mod sign;
mod types;

pub use adapter::*;
pub use change::{Done, Plan, Show, Weight};
pub use desk::{Account, Desk, NewAccount, Secrets, WhenAsk};
pub use http::{Https, Reply, SendError, Sending, Transport};
pub use journal::{Entry, Journal, State};
pub use runtime::{Clock, Connection, Options, SystemClock};
pub use types::*;

#[cfg(test)]
extern crate self as openwick_exchange;
#[cfg(test)]
#[path = "../tests/common/mod.rs"]
mod common;
