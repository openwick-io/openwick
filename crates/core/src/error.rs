use serde::{Serialize, Serializer};

/// All errors produced by `openwick-core`.
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    /// Caller passed something we refuse to send (bad symbol, bad interval, ...).
    #[error("invalid input: {0}")]
    InvalidInput(String),
    /// Transport-level failure (DNS, TLS, timeout, ...).
    #[error("network error: {0}")]
    Network(#[from] reqwest::Error),
    /// The exchange answered with an error status / payload.
    #[error("exchange error (HTTP {status}): {message}")]
    Api { status: u16, message: String },
    /// The response body was not in the expected shape.
    #[error("could not parse response: {0}")]
    Parse(String),
}

/// Serialised as its display string so Tauri commands can return `Result<_, CoreError>` and the
/// frontend receives a readable message.
impl Serialize for CoreError {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

impl From<serde_json::Error> for CoreError {
    fn from(e: serde_json::Error) -> Self {
        CoreError::Parse(e.to_string())
    }
}
