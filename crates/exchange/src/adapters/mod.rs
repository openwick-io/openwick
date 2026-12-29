//! One file per exchange. To add one: implement [`Adapter`], list it here, add its recorded markets to the tests.

mod binance;
mod binance_futures;
mod bitget;
mod bitunix;
mod bybit;
mod kraken;
mod kraken_futures;

pub use binance::Binance;
pub use binance_futures::BinanceFutures;
pub use bitget::Bitget;
pub use bitunix::{signature as bitunix_signature, Bitunix};
pub use bybit::Bybit;
pub use kraken::Kraken;
pub use kraken_futures::KrakenFutures;

use crate::Adapter;

pub fn all() -> Vec<Box<dyn Adapter>> {
    vec![
        Box::new(Binance),
        Box::new(BinanceFutures),
        Box::new(Bitget),
        Box::new(Bitunix),
        Box::new(Bybit),
        Box::new(Kraken),
        Box::new(KrakenFutures),
    ]
}

pub fn by_id(id: &str) -> Option<Box<dyn Adapter>> {
    all().into_iter().find(|a| a.info().id == id)
}
