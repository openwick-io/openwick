//! Exchange accounts. The rules are in `crates/exchange`; this is the glue to the keychain and the windows.
//!
//! Two windows, two sets of commands (`capabilities/`): `main` shows accounts and asks for orders, but never sees a
//! key and cannot confirm. `trusted` is a small page of its own that takes keys, switches trading on and confirms.
//! Neither can call the commands of the other.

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
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::{oneshot, OnceCell};
use zeroize::Zeroizing;

/// Not the service of `auth.rs`: the main window can read that one.
const SERVICE: &str = "io.openwick.exchange";
const TRUSTED: &str = "trusted";
/// Told to the main window when an account was added, changed or removed.
const CHANGED: &str = "openwick://exchange";
/// Orders with real money. Off in released versions until the security review is done.
const LIVE_ORDERS: bool = cfg!(feature = "live-orders");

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

/// What the trusted window shows.
#[derive(Clone, Serialize)]
#[serde(tag = "page", rename_all = "lowercase")]
enum Page {
    /// `account`: its key is replaced.
    Connect {
        exchange: Option<String>,
        account: Option<String>,
    },
    Account {
        account: String,
    },
    Confirm {
        id: String,
        account: Box<Account>,
        exchange: &'static str,
        show: Box<Show>,
    },
}

#[derive(Default)]
pub struct Exchange {
    desk: OnceCell<Desk>,
    page: Mutex<Option<Page>>,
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
    fn page(&self) -> Option<Page> {
        self.page.lock().ok().and_then(|p| p.clone())
    }
    fn show(&self, p: Option<Page>) {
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

/// Opens the trusted window with a page. Never over an open question.
fn open(app: &AppHandle, page: Page) -> Result<(), String> {
    let b = app.state::<Exchange>();
    if matches!(b.page(), Some(Page::Confirm { .. })) {
        return Err("Answer the open question first.".into());
    }
    let (title, height) = match &page {
        Page::Connect { .. } => ("Connect exchange", 640.0),
        Page::Account { .. } => ("Exchange account", 560.0),
        Page::Confirm { .. } => ("Confirm order", 460.0),
    };
    if let Some(w) = app.get_webview_window(TRUSTED) {
        // It asks for its page again when it loads.
        b.show(Some(page));
        let _ = w.set_title(title);
        let _ = w.eval("location.reload()");
        let _ = w.unminimize();
        return w.set_focus().map_err(|e| e.to_string());
    }
    b.show(Some(page));
    let win = WebviewWindowBuilder::new(app, TRUSTED, WebviewUrl::App("trusted.html".into()))
        .title(title)
        .inner_size(440.0, height)
        .min_inner_size(380.0, 380.0)
        .center()
        .on_navigation(|url| url.path() == "/trusted.html");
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
    live_orders: bool,
}

async fn overview(app: &AppHandle, b: &Exchange) -> Result<Overview, String> {
    let desk = b.desk(app).await?;
    Ok(Overview {
        exchanges: adapters::all().iter().map(|a| a.info()).collect(),
        accounts: desk.accounts().await,
        live_orders: desk.live_orders(),
    })
}

#[tauri::command]
pub async fn exchange_overview(app: AppHandle, b: State<'_, Exchange>) -> Result<Overview, String> {
    overview(&app, &b).await
}

/// Opens the trusted window: a new account (`exchange`), or an account that is there (`account`).
#[tauri::command]
pub async fn exchange_open(
    app: AppHandle,
    b: State<'_, Exchange>,
    exchange: Option<String>,
    account: Option<String>,
) -> Result<(), String> {
    let page = match account {
        Some(id) => Page::Account {
            account: b.desk(&app).await?.account(&id).await?.id,
        },
        None => Page::Connect {
            exchange,
            account: None,
        },
    };
    open(&app, page)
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
        Page::Confirm {
            id: id.clone(),
            account: Box::new(a.clone()),
            exchange,
            show: Box::new(show.clone()),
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

#[derive(Serialize)]
pub struct TrustedState {
    page: Option<Page>,
    #[serde(flatten)]
    overview: Overview,
}

#[tauri::command]
pub async fn trusted_state(app: AppHandle, b: State<'_, Exchange>) -> Result<TrustedState, String> {
    Ok(TrustedState {
        page: b.page(),
        overview: overview(&app, &b).await?,
    })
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

#[tauri::command]
pub async fn trusted_connect(
    app: AppHandle,
    b: State<'_, Exchange>,
    entered: Entered,
) -> Result<Account, String> {
    let a = b
        .desk(&app)
        .await?
        .connect(NewAccount {
            exchange: entered.exchange,
            env: entered.env,
            name: entered.name,
            keys: Keys::new(&entered.key, &entered.secret, &entered.passphrase),
            replace: entered.account,
        })
        .await?;
    b.show(Some(Page::Account {
        account: a.id.clone(),
    }));
    let _ = app.emit_to("main", CHANGED, &a.id);
    Ok(a)
}

#[tauri::command]
pub async fn trusted_save(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: Account,
) -> Result<Account, String> {
    let a = b.desk(&app).await?.save(account).await?;
    let _ = app.emit_to("main", CHANGED, &a.id);
    Ok(a)
}

#[tauri::command]
pub async fn trusted_remove(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
) -> Result<(), String> {
    b.desk(&app).await?.remove(&account).await?;
    let _ = app.emit_to("main", CHANGED, "");
    close(&app, &b).await;
    Ok(())
}

/// What the key may do, read again.
#[tauri::command]
pub async fn trusted_rights(
    app: AppHandle,
    b: State<'_, Exchange>,
    account: String,
) -> Result<Rights, String> {
    let (_, c) = b.desk(&app).await?.get(&account).await?;
    c.rights().await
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
