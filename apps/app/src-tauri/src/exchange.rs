//! Exchange accounts. The rules are in `crates/exchange`; this is the glue to the keychain and the windows.
//!
//! Two windows, two sets of commands (`capabilities/`). `main` shows accounts, hands in a new key and asks for orders.
//! No command gives a key back, and `main` cannot confirm. `trusted` is a small page of its own that only confirms: orders
//! with real money, and changes that make a real account less careful. Neither can call the commands of the other.

use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use openwick_exchange::{
    adapters, Account, Command, Desk, Done, Entry, Env, Https, Info, Keys, Market, MarketKey,
    NewAccount, Rights, Secrets, Show, Snapshot, SystemClock,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::{oneshot, OnceCell};
use zeroize::Zeroizing;

/// Not the service of `auth.rs`: the main window can read that one.
const SERVICE: &str = "io.openwick.exchange";
const TRUSTED: &str = "trusted";
/// The exchanges where orders with real money are possible. Take one out to make its real accounts view only.
const LIVE_ORDERS: &[&str] = &[
    "binance",
    "binance-futures",
    "bitget",
    "bitunix",
    "bybit",
    "kraken",
    "kraken-futures",
];

struct Keychain;

impl Keychain {
    fn entry(id: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, id).map_err(Self::err)
    }
    fn err(e: keyring::Error) -> String {
        format!("The keychain of this computer cannot be used: {e}")
    }
}

impl Secrets for Keychain {
    fn get(&self, id: &str) -> Result<Option<Zeroizing<String>>, String> {
        match Self::entry(id)?.get_password() {
            Ok(v) => Ok(Some(Zeroizing::new(v))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(Self::err(e)),
        }
    }
    fn set(&self, id: &str, value: &str) -> Result<(), String> {
        Self::entry(id)?.set_password(value).map_err(Self::err)
    }
    fn delete(&self, id: &str) -> Result<(), String> {
        match Self::entry(id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(Self::err(e)),
        }
    }
}

/// The question in the trusted window.
#[derive(Clone, Serialize)]
pub struct Confirm {
    id: String,
    account: Account,
    exchange: &'static str,
    show: Show,
}

#[derive(Default)]
pub struct Exchange {
    desk: OnceCell<Desk>,
    page: Mutex<Option<Confirm>>,
    answer: Mutex<Option<(String, oneshot::Sender<bool>)>>,
    /// Counts the windows, so that the end of an old one does not answer for a new one.
    window: AtomicU64,
}

impl Exchange {
    async fn desk(&self, app: &AppHandle) -> Result<&Desk, String> {
        self.desk
            .get_or_try_init(|| async {
                let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
                Desk::open(
                    &dir.join("exchange"),
                    Arc::new(Keychain),
                    Arc::new(Https::new()?),
                    Arc::new(SystemClock),
                    LIVE_ORDERS,
                )
            })
            .await
    }
    fn page(&self) -> Option<Confirm> {
        self.page.lock().ok().and_then(|p| p.clone())
    }
    fn show(&self, p: Option<Confirm>) {
        if let Ok(mut now) = self.page.lock() {
            *now = p;
        }
    }
    /// `None`: whatever the question is.
    fn reply(&self, id: Option<&str>, yes: bool) -> bool {
        let Ok(mut slot) = self.answer.lock() else {
            return false;
        };
        match slot.take() {
            Some((is, tx)) if id.map_or(true, |id| id == is) => tx.send(yes).is_ok(),
            other => {
                *slot = other;
                false
            }
        }
    }
}

/// Whether an address is a page that came with the app. The windows never show anything else.
pub fn own_page(url: &tauri::Url) -> bool {
    let at = (url.scheme(), url.host_str(), url.port());
    matches!(
        at,
        ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None)
    ) || (cfg!(debug_assertions) && at == ("http", Some("localhost"), Some(5173)))
}

/// A file the page made itself, for saving charts and tables. To the web view a download starts like a visit.
pub fn own_file(url: &tauri::Url) -> bool {
    url.scheme() == "blob" && url.path().parse().is_ok_and(|u| own_page(&u))
}

/// Opens the trusted window with a question. Never over an open one.
fn open(app: &AppHandle, page: Confirm) -> Result<(), String> {
    let b = app.state::<Exchange>();
    if b.page().is_some() || app.get_webview_window(TRUSTED).is_some() {
        return Err("Answer the open question first.".into());
    }
    b.show(Some(page));
    let win = WebviewWindowBuilder::new(app, TRUSTED, WebviewUrl::App("trusted.html".into()))
        .title("Confirm")
        .inner_size(440.0, 460.0)
        .min_inner_size(380.0, 380.0)
        .center()
        .on_navigation(|url| own_page(url) && url.path() == "/trusted.html");
    // Shares no storage, cache or service worker with the main window. On Linux a private window cannot load the pages
    // that come with the app (tauri-runtime-wry registers their address only once), so it has a folder of its own. The
    // page saves nothing.
    #[cfg(target_os = "linux")]
    let win = match app.path().app_cache_dir() {
        Ok(dir) => win.data_directory(dir.join(TRUSTED)),
        Err(e) => {
            b.show(None);
            return Err(e.to_string());
        }
    };
    #[cfg(not(target_os = "linux"))]
    let win = win.incognito(true);
    let win = win.build();
    let win = win.map_err(|e| {
        b.show(None);
        format!("The window could not be opened: {e}")
    })?;
    let handle = app.clone();
    let this = b.window.fetch_add(1, Ordering::SeqCst) + 1;
    win.on_window_event(move |e| {
        if let WindowEvent::Destroyed = e {
            let b = handle.state::<Exchange>();
            if b.window.load(Ordering::SeqCst) != this {
                return;
            }
            b.show(None);
            // Closing the window is a no.
            b.reply(None, false);
        }
    });
    Ok(())
}

// ------------------------------------------------------------------ main window

#[derive(Serialize)]
pub struct Overview {
    exchanges: Vec<Info>,
    accounts: Vec<Account>,
    /// Exchanges where orders with real money are possible.
    live_orders: &'static [&'static str],
}

async fn overview(app: &AppHandle, b: &Exchange) -> Result<Overview, String> {
    let desk = b.desk(app).await?;
    Ok(Overview {
        exchanges: adapters::all().iter().map(|a| a.info()).collect(),
        accounts: desk.accounts().await,
        live_orders: LIVE_ORDERS,
    })
}

#[tauri::command]
pub async fn exchange_overview(app: AppHandle, b: State<'_, Exchange>) -> Result<Overview, String> {
    overview(&app, &b).await
}

#[derive(Deserialize)]
pub struct Entered {
    exchange: String,
    env: Env,
    name: String,
    key: Zeroizing<String>,
    secret: Zeroizing<String>,
    passphrase: Zeroizing<String>,
    /// The account whose key is replaced.
    account: Option<String>,
}

/// Takes a key, tries it and keeps it in the keychain. It is never given back.
#[tauri::command]
pub async fn exchange_connect(
    app: AppHandle,
    b: State<'_, Exchange>,
    entered: Entered,
) -> Result<Option<Account>, String> {
    let desk = b.desk(&app).await?;
    if let Some(id) = &entered.account {
        let a = desk.account(id).await?;
        // Also while trading is off: the question for turning it on does not speak of the key.
        if a.env == Env::Live {
            let show = Show::question("Use another key for this account");
            if !ask(&app, &b, &a, exchange_name(&a), &show).await? {
                return Ok(None);
            }
        }
    }
    desk.connect(NewAccount {
        exchange: entered.exchange,
        env: entered.env,
        name: entered.name,
        keys: Keys::new(&entered.key, &entered.secret, &entered.passphrase),
        replace: entered.account,
    })
    .await
    .map(Some)
}

fn exchange_name(a: &Account) -> &'static str {
    adapters::by_id(&a.exchange).map_or("", |x| x.info().name)
}

/// Name, limit, trading and when to ask. `None`: it would make a real account less careful, and the user said no.
#[tauri::command]
pub async fn exchange_save(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: Account,
) -> Result<Option<Account>, String> {
    let desk = b.desk(&app).await?;
    let old = desk.check(&account).await?;
    if let Some(mut show) = old.loosened(&account) {
        if !old.trading && account.trading {
            let (_, c) = desk.get(&old.id).await?;
            if c.rights().await?.withdraw.is_none() {
                show.warnings.push(format!(
                    "{} does not say if this key can withdraw. Check that it cannot.",
                    exchange_name(&old)
                ));
            }
        }
        if !ask(&app, &b, &old, exchange_name(&old), &show).await? {
            return Ok(None);
        }
    }
    desk.save(account).await.map(Some)
}

#[tauri::command]
pub async fn exchange_remove(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
) -> Result<bool, String> {
    let desk = b.desk(&app).await?;
    let a = desk.account(&account).await?;
    if a.env == Env::Live {
        if let Some(q) = desk.left_open(&account).await?.first() {
            let name = exchange_name(&a);
            if !ask(&app, &b, &a, name, &Show::unlock(&q.what, name)).await? {
                return Ok(false);
            }
        }
    }
    desk.remove(&account).await.map(|()| true)
}

/// What the key may do, read again.
#[tauri::command]
pub async fn exchange_rights(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
) -> Result<Rights, String> {
    let (_, c) = b.desk(&app).await?.get(&account).await?;
    c.rights().await
}

#[derive(Serialize)]
pub struct Look {
    snapshot: Snapshot,
    /// Orders nobody knows the outcome of. `None` while an order is on its way.
    questions: Option<Vec<Entry>>,
}

#[tauri::command]
pub async fn exchange_snapshot(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
    focus: Option<MarketKey>,
) -> Result<Look, String> {
    let (_, c) = b.desk(&app).await?.get(&account).await?;
    Ok(Look {
        snapshot: c.snapshot(focus.as_ref()).await?,
        questions: c.questions_now(),
    })
}

#[tauri::command]
pub async fn exchange_markets(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
) -> Result<Vec<Market>, String> {
    let (_, c) = b.desk(&app).await?.get(&account).await?;
    c.markets().await
}

#[tauri::command]
pub async fn exchange_history(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
) -> Result<Vec<Entry>, String> {
    let (_, c) = b.desk(&app).await?.get(&account).await?;
    Ok(c.history(200).await)
}

/// Looks for the orders with an unknown outcome once more.
#[tauri::command]
pub async fn exchange_questions(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
) -> Result<Vec<Entry>, String> {
    let (_, c) = b.desk(&app).await?.get(&account).await?;
    c.questions().await
}

/// The only way to change something: checked, confirmed in the trusted window where needed, then done.
/// `None`: the user said no.
#[tauri::command]
pub async fn exchange_run(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
    command: Command,
) -> Result<Option<Done>, String> {
    let desk = b.desk(&app).await?;
    let (a, conn, plan) = desk.plan(&account, &command).await?;
    if a.asks(&plan.show) && !ask(&app, &b, &a, conn.info().name, &plan.show).await? {
        return Ok(None);
    }
    desk.run(&account, &conn, plan).await.map(Some)
}

/// The user looked at the exchange's own page and says the order is not there. Asked again in the trusted window,
/// because this unlocks the market.
#[tauri::command]
pub async fn exchange_dismiss(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
    id: String,
) -> Result<bool, String> {
    let (a, c) = b.desk(&app).await?.get(&account).await?;
    let q = c.questions().await?.into_iter().find(|q| q.id == id);
    let Some(q) = q else { return Ok(true) };
    let name = c.info().name;
    if a.env == Env::Live && !ask(&app, &b, &a, name, &Show::unlock(&q.what, name)).await? {
        return Ok(false);
    }
    c.dismiss(&id).await.map(|()| true)
}

async fn ask(
    app: &AppHandle,
    b: &Exchange,
    a: &Account,
    exchange: &'static str,
    show: &Show,
) -> Result<bool, String> {
    let id = openwick_exchange::sign::random_id()?;
    open(
        app,
        Confirm {
            id: id.clone(),
            account: a.clone(),
            exchange,
            show: show.clone(),
        },
    )?;
    let (tx, rx) = oneshot::channel();
    if let Ok(mut slot) = b.answer.lock() {
        *slot = Some((id, tx));
    }
    // A bit less than a plan may wait.
    let yes = tokio::time::timeout(Duration::from_secs(50), rx).await;
    b.reply(None, false);
    close(app, b).await;
    match yes {
        Ok(r) => Ok(r.unwrap_or(false)),
        Err(_) => Err("Nobody confirmed in time. Nothing was sent.".into()),
    }
}

/// Returns when the window is really gone, so that the next one can have its name.
async fn close(app: &AppHandle, b: &Exchange) {
    b.window.fetch_add(1, Ordering::SeqCst);
    b.show(None);
    if let Some(w) = app.get_webview_window(TRUSTED) {
        let _ = w.destroy();
    }
    for _ in 0..50 {
        if app.get_webview_window(TRUSTED).is_none() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

// ------------------------------------------------------------------ trusted window

#[tauri::command]
pub fn trusted_state(b: State<'_, Exchange>) -> Option<Confirm> {
    b.page()
}

#[tauri::command]
pub async fn trusted_answer(b: State<'_, Exchange>, id: String, yes: bool) -> Result<(), String> {
    if b.reply(Some(&id), yes) {
        Ok(())
    } else {
        Err("This question is no longer open.".into())
    }
}

#[tauri::command]
pub async fn trusted_close(app: AppHandle, b: State<'_, Exchange>) -> Result<(), String> {
    b.reply(None, false);
    close(&app, &b).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn real_orders_name_exchanges_that_exist() {
        for id in super::LIVE_ORDERS {
            assert!(
                super::adapters::all().iter().any(|a| a.info().id == *id),
                "{id}"
            );
        }
    }
}
