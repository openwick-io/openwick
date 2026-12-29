use crate::{
    Env, Fault, Found, Keys, Margin, Market, OpenOrder, Order, Position, Rights, Setting, Snapshot,
    Submit,
};
use rust_decimal::Decimal;
use serde::Serialize;
use serde_json::Value;

/// How far a connection was tested. Shown to the user, never better than the truth.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Tested {
    /// Only against the documentation and recorded answers.
    Docs,
    /// With a demo account.
    Demo,
    /// With real money.
    Live,
}

/// How the take profit and stop loss of an open position are changed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Guard {
    None,
    /// One request replaces both.
    Set,
    /// The new one can stand next to the old one, so the old one goes last.
    Swap,
    /// Only one of each kind may exist: the old one goes first, and comes back when the new one is refused.
    Replace,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Info {
    pub id: &'static str,
    pub name: &'static str,
    pub passphrase: bool,
    pub demo: bool,
    pub spot: bool,
    pub futures: bool,
    /// Take profit and stop loss can go with the order itself, so no moment without protection.
    pub protect: bool,
    pub guard: Guard,
    /// The exchange cannot change an order: it is cancelled, then a new one is placed.
    pub replace: bool,
    /// Leverage can be set from here.
    pub leverage: bool,
    /// Cross or isolated can be set per market.
    pub margin_mode: bool,
    /// Between the orders of a grid, in milliseconds.
    pub pace: u64,
    /// Private requests must arrive in order, so they go one by one.
    pub serial: bool,
    pub tested: Tested,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Method {
    Get,
    Post,
    Put,
    Delete,
}

impl Method {
    pub fn name(self) -> &'static str {
        match self {
            Method::Get => "GET",
            Method::Post => "POST",
            Method::Put => "PUT",
            Method::Delete => "DELETE",
        }
    }
}

/// One request as an adapter describes it, before signing.
#[derive(Clone, Debug, PartialEq)]
pub struct Call {
    pub method: Method,
    pub path: String,
    /// Query for GET and DELETE. Adapters decide how a POST sends them.
    pub params: Vec<(&'static str, String)>,
    pub json: Option<Value>,
    pub private: bool,
}

impl Call {
    pub fn get(path: impl Into<String>, params: &[(&'static str, &str)]) -> Self {
        Self {
            method: Method::Get,
            path: path.into(),
            params: params.iter().map(|(k, v)| (*k, v.to_string())).collect(),
            json: None,
            private: false,
        }
    }
    pub fn post(path: impl Into<String>, params: &[(&'static str, &str)]) -> Self {
        Self {
            method: Method::Post,
            ..Self::get(path, params)
        }
    }
    pub fn private(mut self) -> Self {
        self.private = true;
        self
    }
    pub fn json(mut self, v: Value) -> Self {
        self.json = Some(v);
        self
    }
    pub fn with(mut self, k: &'static str, v: impl Into<String>) -> Self {
        self.params.push((k, v.into()));
        self
    }
}

/// Time and nonce of one request. Given by the runtime, so adapters stay testable.
#[derive(Clone, Copy, Debug)]
pub struct Stamp {
    pub ms: i64,
    pub nonce: u64,
}

/// The request as it goes over the wire.
#[derive(Clone, PartialEq)]
pub struct Request {
    pub method: Method,
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
    pub body: String,
}

/// Leaves out the headers, body and query: they can hold the key and the signature.
impl std::fmt::Debug for Request {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let url = self.url.split('?').next().unwrap_or_default();
        write!(f, "{} {url}", self.method.name())
    }
}

/// One exchange. No network, no clock, no state: only "what do I send" and "what does the answer mean".
pub trait Adapter: Send + Sync {
    fn info(&self) -> Info;

    /// Signs exactly the bytes that are sent.
    fn request(
        &self,
        call: &Call,
        keys: Option<&Keys>,
        at: Stamp,
        env: Env,
    ) -> Result<Request, String>;
    /// Whether a private request can only reach the demo account. Checked on every one of them.
    fn is_demo(&self, r: &Request) -> bool;
    /// Takes the answer out of the exchange's envelope. `Refused` only for errors that are documented as final.
    fn open(&self, status: u16, body: &str) -> Result<Value, Fault>;

    fn markets(&self) -> Vec<Call>;
    fn read_markets(&self, answers: &[Value]) -> Vec<Market>;
    fn price(&self, m: &Market) -> Call;
    fn read_price(&self, v: &Value) -> Option<Decimal>;

    fn rights(&self) -> Option<Call>;
    fn read_rights(&self, v: &Value) -> Rights;
    /// `m`: the market an order is meant for, where the exchange keeps settings per market.
    fn account(&self, m: Option<&Market>) -> Vec<Call>;
    /// Must fail when an answer does not look as expected: an empty account would be a lie.
    fn read_account(&self, answers: &[Value], markets: &[Market]) -> Result<Snapshot, String>;

    fn place(&self, o: &Order, m: &Market, at: Stamp) -> Result<Call, String>;
    fn read_placed(&self, v: &Value) -> Submit;
    /// Where to look for an order by our own id, most likely place first.
    fn find(&self, id: &str, m: &Market) -> Vec<Call>;
    fn read_found(&self, v: &Value, id: &str) -> Option<Found>;
    fn cancel(&self, o: &OpenOrder) -> Call;
    /// For exchanges that answer "success" and then list what failed.
    fn read_cancelled(&self, _: &Value) -> Result<(), String> {
        Ok(())
    }
    /// How much had been filled when the order was cancelled, in the base currency. For `Info::replace`.
    fn cancelled_fill(&self, _: &Value) -> Option<Decimal> {
        None
    }

    /// `units` is the whole size, including what is filled already.
    fn amend(
        &self,
        _: &OpenOrder,
        _units: Decimal,
        _price: Decimal,
        _: &Market,
        _: Stamp,
    ) -> Result<Call, String> {
        Err(not_yet(self.info()))
    }
    fn read_amended(&self, _: &Value) -> Result<(), String> {
        Ok(())
    }
    /// What leads from `now` to `want`. Afterwards the account is read again and compared.
    fn set_leverage(
        &self,
        _: &Market,
        _want: (Decimal, Margin),
        _now: Option<&Setting>,
        _hedge: bool,
    ) -> Result<Vec<Call>, String> {
        Err(not_yet(self.info()))
    }
    fn protect(&self, _: &Protect) -> Result<Vec<Call>, String> {
        Err(not_yet(self.info()))
    }
}

/// Take profit and stop loss for a whole position.
pub struct Protect<'a> {
    pub market: &'a Market,
    pub position: &'a Position,
    pub hedge: bool,
    pub take_profit: Option<Decimal>,
    pub stop_loss: Option<Decimal>,
    /// The ones it has now.
    pub have: &'a [OpenOrder],
    pub id: &'a str,
}

fn not_yet(i: Info) -> String {
    format!("This is not built for {} yet.", i.name)
}

/// A number that may arrive as text or as a JSON number.
pub fn dec(v: &Value) -> Option<Decimal> {
    let s = match v {
        Value::String(s) if !s.is_empty() => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    s.parse()
        .ok()
        .or_else(|| Decimal::from_scientific(&s).ok())
        .map(|d: Decimal| d.normalize())
}

/// `dec`, with zero and below meaning "none", as many exchanges write it.
pub fn some(v: &Value) -> Option<Decimal> {
    dec(v).filter(|d| *d > Decimal::ZERO)
}

/// 10^-digits.
pub fn step(digits: u32) -> Decimal {
    Decimal::new(1, digits.min(28))
}

pub fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

/// `k=v&k=v` with everything but letters, digits and `-_.~` escaped.
pub fn encode(params: &[(&'static str, String)]) -> String {
    let esc = |s: &str| {
        s.bytes().fold(String::new(), |mut out, b| {
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{b:02X}"));
            }
            out
        })
    };
    params
        .iter()
        .map(|(k, v)| format!("{}={}", esc(k), esc(v)))
        .collect::<Vec<_>>()
        .join("&")
}
