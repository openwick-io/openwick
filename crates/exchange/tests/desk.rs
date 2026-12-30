//! Accounts and keys.
mod common;
use common::*;
use openwick_exchange::*;
use openwick_trade::{Kind, Size, Tif};
use rust_decimal::Decimal;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use zeroize::Zeroizing;

#[derive(Default)]
struct Safe(Mutex<HashMap<String, String>>);
impl Secrets for Safe {
    fn get(&self, id: &str) -> Result<Option<Zeroizing<String>>, String> {
        Ok(self.0.lock().unwrap().get(id).cloned().map(Zeroizing::new))
    }
    fn set(&self, id: &str, v: &str) -> Result<(), String> {
        self.0.lock().unwrap().insert(id.into(), v.into());
        Ok(())
    }
    fn delete(&self, id: &str) -> Result<(), String> {
        self.0.lock().unwrap().remove(id);
        Ok(())
    }
}

fn dir() -> PathBuf {
    let p = journal_path().with_extension("desk");
    let _ = std::fs::remove_dir_all(&p);
    p
}
fn desk(dir: &Path, safe: &Arc<Safe>, net: &Arc<FakeBitget>, live: bool) -> Desk {
    let live: &[&str] = if live { &["bitget"] } else { &[] };
    Desk::open(dir, safe.clone(), net.clone(), Arc::new(Now), live).unwrap()
}
fn new(env: Env) -> NewAccount {
    NewAccount {
        exchange: "bitget".into(),
        env,
        name: " Mine\n ".into(),
        keys: Keys::new("my-key", "my-secret", "my-words"),
        replace: None,
    }
}
fn buy() -> Command {
    Command::Place {
        ask: Ask {
            market: MarketKey {
                symbol: "BTCUSDT".into(),
                product: Product::Linear,
            },
            dir: Dir::Long,
            action: Action::Open,
            size: Size::Base(Decimal::new(1, 1)),
            kind: Kind::Market,
            tif: Tif::Gtc,
            take_profit: None,
            stop_loss: None,
        },
    }
}

#[tokio::test]
async fn keys_are_only_in_the_keychain() {
    let (dir, safe) = (dir(), Arc::new(Safe::default()));
    let net = FakeBitget::new(Mood::Ok);
    let d = desk(&dir, &safe, &net, false);
    let a = d.connect(new(Env::Demo)).await.unwrap();
    assert_eq!((a.name.as_str(), a.trading), ("Mine", true));
    assert!(safe.0.lock().unwrap()[&a.id].contains("my-secret"));
    let (acc, conn, plan) = d.plan(&a.id, &buy()).await.unwrap();
    assert!(!acc.asks(&plan.show));
    d.run(&a.id, &conn, plan).await.unwrap();
    for f in std::fs::read_dir(&dir).unwrap() {
        let text = std::fs::read_to_string(f.unwrap().path()).unwrap();
        assert!(!text.contains("my-"), "{text}");
    }
    // The same after a restart.
    drop((d, conn));
    let d = desk(&dir, &safe, &net, false);
    let (_, conn) = d.get(&a.id).await.unwrap();
    assert_eq!(conn.history(10).await.len(), 1);
    // Disconnecting deletes the key, and what is still around cannot send any more.
    let (_, held, plan) = d.plan(&a.id, &buy()).await.unwrap();
    d.remove(&a.id).await.unwrap();
    assert!(safe.0.lock().unwrap().is_empty() && d.accounts().await.is_empty());
    assert!(held.run(plan).await.is_err());
    assert_eq!(net.count("place-order"), 1);
}

#[tokio::test]
async fn a_key_that_can_withdraw_is_turned_away() {
    let (dir, safe) = (dir(), Arc::new(Safe::default()));
    let net = FakeBitget::new(Mood::Ok);
    *net.permissions.lock().unwrap() = &["uta_trade", "withdraw"];
    let d = desk(&dir, &safe, &net, true);
    let e = d.connect(new(Env::Live)).await.unwrap_err();
    assert_eq!(e, "This key can withdraw. Make one without that right.");
    assert!(safe.0.lock().unwrap().is_empty() && d.accounts().await.is_empty());
}

#[tokio::test]
async fn real_money_starts_switched_off_and_always_asks() {
    let (dir, safe) = (dir(), Arc::new(Safe::default()));
    let net = FakeBitget::new(Mood::Ok);
    let d = desk(&dir, &safe, &net, true);
    let mut a = d.connect(new(Env::Live)).await.unwrap();
    assert_eq!((a.trading, a.ask), (false, WhenAsk::All));
    assert!(d.plan(&a.id, &buy()).await.is_err());
    a.trading = true;
    assert_eq!(
        d.save(a.clone()).await.unwrap_err(),
        "Enter a limit per order."
    );
    a.max_value = Some(Decimal::from(6000));
    a.ask = WhenAsk::Never;
    assert!(d.save(a.clone()).await.is_err());
    a.ask = WhenAsk::Orders;
    // The kind of account cannot be changed on the way.
    a.env = Env::Demo;
    let a = d.save(a).await.unwrap();
    assert_eq!(a.env, Env::Live);
    let (acc, conn, plan) = d.plan(&a.id, &buy()).await.unwrap();
    assert!(acc.asks(&plan.show));
    // Switched off while the question was open.
    let off = Account {
        trading: false,
        ..a.clone()
    };
    d.save(off).await.unwrap();
    assert!(d.run(&a.id, &conn, plan).await.is_err());
    assert_eq!(net.count("place-order"), 0);

    // A version without real orders cannot be talked into it.
    let d = desk(&dir, &safe, &net, false);
    assert!(d.save(a).await.is_err());
}

#[test]
fn a_real_account_only_gets_less_careful_after_a_question() {
    let old = Account {
        id: "a".into(),
        exchange: "bitget".into(),
        name: "Mine".into(),
        env: Env::Live,
        trading: true,
        max_value: Some(Decimal::from(500)),
        ask: WhenAsk::All,
    };
    let with = |f: fn(&mut Account)| {
        let mut a = old.clone();
        f(&mut a);
        a
    };
    // Changes that need a yes.
    let off = with(|a| a.trading = false);
    assert!(off.loosened(&old).is_some());
    for new in [
        with(|a| a.max_value = Some(Decimal::from(501))),
        with(|a| a.max_value = None),
        with(|a| a.ask = WhenAsk::Orders),
        with(|a| a.name = "Other".into()),
    ] {
        assert!(old.loosened(&new).is_some(), "{new:?}");
    }
    // Changes that do not.
    for new in [
        old.clone(),
        with(|a| a.max_value = Some(Decimal::from(400))),
        off.clone(),
    ] {
        assert!(old.loosened(&new).is_none(), "{new:?}");
    }
    let demo = |trading| Account {
        env: Env::Demo,
        trading,
        ..old.clone()
    };
    assert!(demo(false).loosened(&demo(true)).is_none());
    // What was sent as the kind of account does not matter, only what is stored.
    assert!(off.loosened(&demo(true)).is_some());
}

#[tokio::test]
async fn an_open_question_is_not_forgotten_with_the_account() {
    let (dir, safe) = (dir(), Arc::new(Safe::default()));
    let net = FakeBitget::new(Mood::Loses);
    let d = desk(&dir, &safe, &net, false);
    let a = d.connect(new(Env::Demo)).await.unwrap();
    assert!(d.left_open(&a.id).await.unwrap().is_empty());
    let (_, conn, plan) = d.plan(&a.id, &buy()).await.unwrap();
    d.run(&a.id, &conn, plan).await.unwrap();
    assert_eq!(d.left_open(&a.id).await.unwrap().len(), 1);
    // Also right after a start, before the account was used.
    drop((d, conn));
    let d = desk(&dir, &safe, &net, false);
    assert_eq!(d.left_open(&a.id).await.unwrap().len(), 1);
    // The same key again would be a second account that knows nothing of it.
    let e = d.connect(new(Env::Demo)).await.unwrap_err();
    assert_eq!(e, "This key is already connected as Mine.");
    // Another key for the same account keeps the lock.
    *net.mood.lock().unwrap() = Mood::Ok;
    let again = NewAccount {
        keys: Keys::new("other", "other", "other"),
        replace: Some(a.id.clone()),
        ..new(Env::Demo)
    };
    d.connect(again).await.unwrap();
    let (_, conn, plan) = d.plan(&a.id, &buy()).await.unwrap();
    assert!(d.run(&a.id, &conn, plan).await.is_err());
}

#[cfg(unix)]
#[tokio::test]
async fn others_on_this_computer_cannot_read_the_accounts() {
    use std::os::unix::fs::PermissionsExt;
    let dir = dir();
    let _d = desk(&dir, &Arc::default(), &FakeBitget::new(Mood::Ok), false);
    let mode = std::fs::metadata(&dir).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o700);
}

#[tokio::test]
async fn a_name_cannot_hide_anything() {
    let (dir, safe) = (dir(), Arc::new(Safe::default()));
    let d = desk(&dir, &safe, &FakeBitget::new(Mood::Ok), false);
    let odd = NewAccount {
        name: "Ma\u{202e}in\u{200b}".into(),
        ..new(Env::Demo)
    };
    assert_eq!(d.connect(odd).await.unwrap().name, "Main");
}
