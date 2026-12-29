//! One file per exchange. To add one: implement [`Adapter`], list it here, add its recorded answers to the tests.

mod bitget;
mod kraken;
mod kraken_futures;

pub use bitget::Bitget;
pub use kraken::Kraken;
pub use kraken_futures::KrakenFutures;

use crate::Adapter;

pub fn all() -> Vec<Box<dyn Adapter>> {
    vec![Box::new(Bitget), Box::new(Kraken), Box::new(KrakenFutures)]
}

pub fn by_id(id: &str) -> Option<Box<dyn Adapter>> {
    all().into_iter().find(|a| a.info().id == id)
}
