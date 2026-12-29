//! The accounts of the user: which there are, where their keys are kept, and when the user has to be asked.

use crate::*;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::sync::Mutex;
use zeroize::Zeroizing;

/// The keychain of the operating system.
pub trait Secrets: Send + Sync {
    fn get(&self, id: &str) -> Result<Option<Zeroizing<String>>, String>;
    fn set(&self, id: &str, value: &str) -> Result<(), String>;
    fn delete(&self, id: &str) -> Result<(), String>;
}

/// When the user confirms an order in the trusted window.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WhenAsk {
    /// Every order and every change.
    All,
    /// Not when something is only moved.
    Orders,
    /// Only possible without real money.
    Never,
}

/// No key in here: this goes to the screen and into a plain file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub exchange: String,
    pub name: String,
    pub env: Env,
    /// Off: look, but do not touch.
    pub trading: bool,
    /// The largest order, in the quote currency.
    pub max_value: Option<Decimal>,
    pub ask: WhenAsk,
}

impl Account {
    pub fn asks(&self, show: &Show) -> bool {
        match (show.weight, self.ask) {
            (Weight::Cancel, _) => false,
            (_, WhenAsk::All) => true,
            (Weight::Move, WhenAsk::Orders) => false,
            (Weight::Order, WhenAsk::Orders) => true,
            (_, WhenAsk::Never) => self.env == Env::Live,
        }
    }
}

impl Account {
    /// What the user has to confirm outside of the main window: a real account that `new` makes less careful.
    pub fn loosened(&self, new: &Account) -> Option<Show> {
        if self.env != Env::Live {
            return None;
        }
        // The name is how the user knows in the confirmation which account it is.
        let renamed = name(&new.name) != self.name;
        if !new.trading {
            return renamed.then(|| {
                let mut show = Show::question("Rename this account");
                show.lines.push(("New name", name(&new.name)));
                show
            });
        }
        let limit = |a: &Account| {
            a.max_value
                .map_or("No limit".to_string(), |m| m.to_string())
        };
        let higher = match (self.max_value, new.max_value) {
            (Some(old), Some(new)) => new > old,
            (old, new) => old != new,
        };
        let asks_less = self.ask == WhenAsk::All && new.ask != WhenAsk::All;
        if self.trading && !higher && !asks_less && !renamed {
            return None;
        }
        let title = if self.trading {
            "Change the safety settings"
        } else {
            "Turn on trading"
        };
        let mut show = Show::question(title);
        if renamed {
            show.lines.push(("New name", name(&new.name)));
        }
        show.lines.push(("Largest order", limit(new)));
        let ask = match new.ask {
            WhenAsk::All => "Every order and change",
            WhenAsk::Orders => "Orders, not when moving them",
            WhenAsk::Never => "Never",
        };
        show.lines.push(("Ask before", ask.into()));
        Some(show)
    }
}

pub struct NewAccount {
    pub exchange: String,
    pub env: Env,
    pub name: String,
    pub keys: Keys,
    /// The account whose key is replaced.
    pub replace: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Stored {
    key: String,
    secret: String,
    passphrase: String,
}
impl Drop for Stored {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.key.zeroize();
        self.secret.zeroize();
        self.passphrase.zeroize();
    }
}

struct State {
    accounts: Vec<Account>,
    open: HashMap<String, Arc<Connection>>,
}

pub struct Desk {
    dir: PathBuf,
    secrets: Arc<dyn Secrets>,
    net: Arc<dyn Transport>,
    clock: Arc<dyn Clock>,
    /// The exchanges where this version of the app may send orders with real money.
    live_orders: &'static [&'static str],
    state: Mutex<State>,
}

fn file(dir: &Path) -> PathBuf {
    dir.join("accounts.json")
}

impl Desk {
    pub fn open(
        dir: &Path,
        secrets: Arc<dyn Secrets>,
        net: Arc<dyn Transport>,
        clock: Arc<dyn Clock>,
        live_orders: &'static [&'static str],
    ) -> Result<Self, String> {
        let bad = |e: String| format!("The list of exchange accounts cannot be used: {e}");
        std::fs::create_dir_all(dir).map_err(|e| bad(e.to_string()))?;
        // Names, limits and orders are nobody else's business. On Windows the folder of the user is private already.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
                .map_err(|e| bad(e.to_string()))?;
        }
        let accounts = match std::fs::read(file(dir)) {
            Ok(b) => serde_json::from_slice(&b).map_err(|e| bad(e.to_string()))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
            Err(e) => return Err(bad(e.to_string())),
        };
        Ok(Self {
            dir: dir.into(),
            secrets,
            net,
            clock,
            live_orders,
            state: Mutex::new(State {
                accounts,
                open: HashMap::new(),
            }),
        })
    }

    pub fn live_orders(&self, exchange: &str) -> bool {
        self.live_orders.contains(&exchange)
    }

    pub async fn accounts(&self) -> Vec<Account> {
        self.state.lock().await.accounts.clone()
    }

    pub async fn account(&self, id: &str) -> Result<Account, String> {
        let s = self.state.lock().await;
        let a = s.accounts.iter().find(|a| a.id == id);
        a.cloned().ok_or_else(|| "This account is gone.".into())
    }

    fn write(&self, accounts: &[Account]) -> Result<(), String> {
        let err = |e: std::io::Error| format!("The account was not saved: {e}");
        let b = serde_json::to_vec_pretty(accounts).map_err(|e| e.to_string())?;
        let tmp = self.dir.join("accounts.tmp");
        std::fs::write(&tmp, b).map_err(err)?;
        std::fs::rename(&tmp, file(&self.dir)).map_err(err)
    }

    fn connection(&self, a: &Account, keys: Keys, journal: &Path) -> Result<Connection, String> {
        let adapter = adapters::by_id(&a.exchange).ok_or("This exchange is not known.")?;
        Connection::new(
            adapter,
            keys,
            Options {
                env: a.env,
                max_value: a.max_value,
                live_orders: self.live_orders(&a.exchange),
                trading: a.trading,
            },
            self.net.clone(),
            self.clock.clone(),
            Journal::open(journal)?,
        )
    }

    fn journal(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.jsonl"))
    }

    /// Tries the key, with reading requests only, and keeps it when it is fit for use.
    pub async fn connect(&self, new: NewAccount) -> Result<Account, String> {
        let old = match &new.replace {
            Some(id) => Some(self.account(id).await?),
            None => None,
        };
        let id = match &old {
            Some(a) => a.id.clone(),
            None => sign::random_id()?,
        };
        let demo = new.env == Env::Demo;
        let account = old.unwrap_or(Account {
            id: id.clone(),
            exchange: new.exchange,
            name: name(&new.name),
            env: new.env,
            trading: demo,
            max_value: None,
            ask: if demo { WhenAsk::Never } else { WhenAsk::All },
        });
        if new.keys.key.is_empty() || new.keys.secret.is_empty() {
            return Err("Enter the API key and the secret.".into());
        }
        // Twice the same account would have two journals, and one would not know of the open orders of the other.
        for a in self.accounts().await {
            if a.id == id || a.exchange != account.exchange || a.env != account.env {
                continue;
            }
            let Some(text) = self.secrets.get(&a.id)? else {
                continue;
            };
            if serde_json::from_str::<Stored>(&text).is_ok_and(|k| k.key == *new.keys.key) {
                return Err(format!("This key is already connected as {}.", a.name));
            }
        }
        let stored = Zeroizing::new(
            serde_json::to_string(&Stored {
                key: new.keys.key.to_string(),
                secret: new.keys.secret.to_string(),
                passphrase: new.keys.passphrase.to_string(),
            })
            .map_err(|e| e.to_string())?,
        );
        // Nothing is sent while testing, so it has a journal of its own.
        let test = self.dir.join("test.jsonl");
        let _ = std::fs::remove_file(&test);
        let c = self.connection(&account, new.keys, &test)?;
        let rights = c.rights().await?;
        if rights.withdraw == Some(true) {
            return Err("This key can withdraw. Make one without that right.".into());
        }
        c.snapshot(None).await?;
        drop(c);
        let _ = std::fs::remove_file(&test);

        let mut s = self.state.lock().await;
        if let Some(c) = s.open.remove(&id) {
            c.close().await;
        }
        self.secrets.set(&id, &stored)?;
        if !s.accounts.iter().any(|a| a.id == id) {
            let mut all = s.accounts.clone();
            all.push(account.clone());
            if let Err(e) = self.write(&all) {
                let _ = self.secrets.delete(&id);
                return Err(e);
            }
            s.accounts = all;
        }
        Ok(account)
    }

    /// Whether an account may be changed like this. Returns it as it is now.
    pub async fn check(&self, change: &Account) -> Result<Account, String> {
        let a = self.account(&change.id).await?;
        if change.max_value.is_some_and(|m| m <= Decimal::ZERO) {
            return Err("Enter a limit per order.".into());
        }
        if a.env == Env::Live {
            if change.trading && !self.live_orders(&a.exchange) {
                return Err(
                    "Orders with real money are not switched on for this exchange yet.".into(),
                );
            }
            if change.trading && change.max_value.is_none() {
                return Err("Enter a limit per order.".into());
            }
            if change.ask == WhenAsk::Never {
                return Err("Orders with real money are always confirmed.".into());
            }
        }
        Ok(a)
    }

    /// Name, limit, the switch for trading and when to ask. The exchange and the kind of account stay.
    pub async fn save(&self, change: Account) -> Result<Account, String> {
        self.check(&change).await?;
        let mut s = self.state.lock().await;
        let mut all = s.accounts.clone();
        let a = all.iter_mut().find(|a| a.id == change.id);
        let a = a.ok_or("This account is gone.")?;
        a.name = name(&change.name);
        a.trading = change.trading;
        a.max_value = change.max_value;
        a.ask = change.ask;
        let a = a.clone();
        self.write(&all)?;
        s.accounts = all;
        if let Some(c) = s.open.get(&a.id) {
            c.set_options(a.max_value, a.trading);
        }
        Ok(a)
    }

    /// Orders of this account that nobody knows the outcome of, without asking the exchange. With the account they would
    /// be forgotten, and so would the lock on their market.
    pub async fn left_open(&self, id: &str) -> Result<Vec<Entry>, String> {
        let open = self.state.lock().await.open.get(id).cloned();
        match open {
            Some(c) => Ok(c.journal.lock().await.open_questions()),
            None => Ok(Journal::open(&self.journal(id))?.open_questions()),
        }
    }

    /// Deletes the key. The journal stays: it says what was sent.
    pub async fn remove(&self, id: &str) -> Result<(), String> {
        let mut s = self.state.lock().await;
        if let Some(c) = s.open.remove(id) {
            c.close().await;
        }
        self.secrets.delete(id)?;
        let left: Vec<_> = s.accounts.iter().filter(|a| a.id != id).cloned().collect();
        self.write(&left)?;
        s.accounts = left;
        Ok(())
    }

    pub async fn get(&self, id: &str) -> Result<(Account, Arc<Connection>), String> {
        let mut s = self.state.lock().await;
        let a = s.accounts.iter().find(|a| a.id == id);
        let a = a.ok_or("This account is gone.")?.clone();
        if let Some(c) = s.open.get(id) {
            return Ok((a, c.clone()));
        }
        let text = self.secrets.get(id)?;
        let text = text.ok_or("The key is gone. Enter it again.")?;
        let k: Stored = serde_json::from_str(&text).map_err(|_| "The key cannot be read.")?;
        let keys = Keys::new(&k.key, &k.secret, &k.passphrase);
        let c = Arc::new(self.connection(&a, keys, &self.journal(id))?);
        s.open.insert(id.into(), c.clone());
        Ok((a, c))
    }

    /// For everything that changes something: refuses accounts that are only for looking.
    pub async fn plan(
        &self,
        id: &str,
        c: &Command,
    ) -> Result<(Account, Arc<Connection>, Plan), String> {
        let (a, conn) = self.get(id).await?;
        if !a.trading {
            return Err("Turn on trading for this account first.".into());
        }
        let plan = conn.plan(c).await?;
        Ok((a, conn, plan))
    }

    /// The last step. The account may have changed while the user was asked.
    pub async fn run(&self, id: &str, conn: &Connection, plan: Plan) -> Result<Done, String> {
        if !self.account(id).await?.trading {
            return Err("Turn on trading for this account first.".into());
        }
        conn.run(plan).await
    }
}

fn name(s: &str) -> String {
    // Nor invisible characters and those that turn the direction of writing around: a name must not pose as another.
    let hidden = |c: char| {
        matches!(c, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}' | '\u{e0000}'..='\u{e0fff}')
    };
    let clean = s.chars().filter(|c| !c.is_control() && !hidden(*c));
    clean.take(40).collect::<String>().trim().to_string()
}
