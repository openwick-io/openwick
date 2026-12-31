//! Desktop auth helpers that need no Tauri: the one-shot loopback callback server (RFC 8252), request parsing,
//! constant-time state comparison, and the allow-lists for keychain keys and external URLs.
//!
//! See `docs/AUTH.md` section 3.1. The Tauri shell (`apps/app/src-tauri/src/auth.rs`) wraps these in commands.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

/// Maximum size of the request head (request line plus headers) we are willing to read.
pub const MAX_REQUEST_BYTES: usize = 8 * 1024;
/// How long one connection may take to deliver its request head.
pub const READ_TIMEOUT: Duration = Duration::from_secs(5);
/// Maximum size of a keychain value.
pub const MAX_KEYCHAIN_VALUE_BYTES: usize = 16 * 1024;
/// Android: marks a value that was encrypted with the key from the Android Keystore.
pub const SEALED_PREFIX: &str = "ks1:";
/// Keychain keys must start with this prefix.
pub const KEYCHAIN_KEY_PREFIX: &str = "auth.";

/// The query parameters of a successful `/callback` request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Callback {
    pub code: String,
    pub state: String,
}

/// Why a request was not a usable callback.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseError {
    /// Not a `GET`.
    BadMethod,
    /// Malformed request line, or too large.
    BadRequest,
    /// Path is not `/callback`.
    NotFound,
    /// The platform returned `error=` (and optionally `error_description=`), for the sign-in with this `state`.
    Provider { message: String, state: String },
    /// `code` or `state` missing or empty.
    MissingParam(&'static str),
}

/// Errors from waiting on the loopback listener.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LoopbackError {
    #[error("sign-in timed out")]
    Timeout,
    #[error("sign-in was cancelled")]
    Cancelled,
    #[error("sign-in failed: {0}")]
    Provider(String),
    #[error("could not listen on the loopback interface: {0}")]
    Bind(String),
}

/// Constant-time equality for secrets (length is not secret here).
pub fn ct_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Percent-decodes a query component (`+` is a space). Invalid escapes are kept literally.
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() && hex(b[i + 1]).is_some() && hex(b[i + 2]).is_some() => {
                out.push(hex(b[i + 1]).unwrap_or(0) * 16 + hex(b[i + 2]).unwrap_or(0));
                i += 2;
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex(c: u8) -> Option<u8> {
    (c as char).to_digit(16).map(|d| d as u8)
}

/// Parses the request head (everything up to the blank line) of a callback request.
pub fn parse_callback(head: &str) -> Result<Callback, ParseError> {
    if head.len() > MAX_REQUEST_BYTES {
        return Err(ParseError::BadRequest);
    }
    let line = head.lines().next().unwrap_or("");
    let mut parts = line.split(' ');
    let (method, target, version) = (parts.next(), parts.next(), parts.next());
    let (Some(method), Some(target), Some(version)) = (method, target, version) else {
        return Err(ParseError::BadRequest);
    };
    if parts.next().is_some() || !version.starts_with("HTTP/1.") {
        return Err(ParseError::BadRequest);
    }
    if method != "GET" {
        return Err(ParseError::BadMethod);
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != "/callback" {
        return Err(ParseError::NotFound);
    }
    let (mut code, mut state, mut error, mut desc) = (None, None, None, None);
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let slot = match percent_decode(k).as_str() {
            "code" => &mut code,
            "state" => &mut state,
            "error" => &mut error,
            "error_description" => &mut desc,
            _ => continue,
        };
        if slot.is_none() {
            *slot = Some(percent_decode(v));
        }
    }
    if let Some(e) = error.filter(|e| !e.is_empty()) {
        // Keep it short and printable: it is shown to the user.
        let msg = match desc.filter(|d| !d.is_empty()) {
            Some(d) => format!("{e}: {d}"),
            None => e,
        };
        return Err(ParseError::Provider {
            message: msg.chars().filter(|c| !c.is_control()).take(200).collect(),
            state: state.unwrap_or_default(),
        });
    }
    match (
        code.filter(|c| !c.is_empty()),
        state.filter(|s| !s.is_empty()),
    ) {
        (Some(code), Some(state)) => Ok(Callback { code, state }),
        (None, _) => Err(ParseError::MissingParam("code")),
        (_, None) => Err(ParseError::MissingParam("state")),
    }
}

const PAGE: &str =
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Openwick</title>\
<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head>\
<body style=\"margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;\
background:#0a0c10;color:#e6e8ee;font-family:system-ui,sans-serif\">\
<main style=\"text-align:center\"><h1 style=\"font-size:20px;font-weight:600\">%TITLE%</h1>\
<p style=\"color:#8b93a7\">You can close this tab and return to Openwick.</p></main></body></html>";

fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n\
Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

/// Reads the request head, capped at [`MAX_REQUEST_BYTES`] and `READ_TIMEOUT`. `None` if oversized or timed out.
fn read_head(stream: &mut TcpStream) -> Option<String> {
    let deadline = Instant::now() + READ_TIMEOUT;
    let mut buf = Vec::with_capacity(512);
    let mut chunk = [0u8; 1024];
    loop {
        let left = deadline.checked_duration_since(Instant::now())?;
        stream
            .set_read_timeout(Some(left.max(Duration::from_millis(1))))
            .ok()?;
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.len() > MAX_REQUEST_BYTES {
            return None;
        }
        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }
    Some(String::from_utf8_lossy(&buf).into_owned())
}

type Outcome = Result<Callback, LoopbackError>;
/// What a request brought, with the `state` it named. `None`: the listener itself stopped.
type Arrival = (Option<String>, Outcome);

/// A running one-shot loopback listener.
#[derive(Debug)]
pub struct Loopback {
    port: u16,
    cancel: Arc<AtomicBool>,
    rx: Receiver<Arrival>,
}

impl Loopback {
    /// Binds `127.0.0.1:<random port>` and serves in a background thread until the callback with the right
    /// `state` arrives (success or `error=`), the timeout passes, or [`Loopback::cancel`] is called. Any program on
    /// this computer can send requests here, so all others (wrong path, method or `state`, incomplete, oversized)
    /// do not end the attempt.
    pub fn start(timeout: Duration) -> Result<Self, LoopbackError> {
        let listener = TcpListener::bind(SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0)))
            .map_err(|e| LoopbackError::Bind(e.to_string()))?;
        listener
            .set_nonblocking(true)
            .map_err(|e| LoopbackError::Bind(e.to_string()))?;
        let port = listener
            .local_addr()
            .map_err(|e| LoopbackError::Bind(e.to_string()))?
            .port();
        let cancel = Arc::new(AtomicBool::new(false));
        let (tx, rx) = mpsc::channel();
        let flag = cancel.clone();
        let deadline = Instant::now() + timeout;
        thread::spawn(move || {
            let end = loop {
                if flag.load(Ordering::Relaxed) {
                    break LoopbackError::Cancelled;
                }
                if Instant::now() >= deadline {
                    break LoopbackError::Timeout;
                }
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        if let Some(o) = serve_one(&mut stream) {
                            if tx.send(o).is_err() {
                                return;
                            }
                        }
                    }
                    Err(_) => thread::sleep(Duration::from_millis(20)),
                }
            };
            drop(listener);
            let _ = tx.send((None, Err(end)));
        });
        Ok(Self { port, cancel, rx })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// Stops the listener; a pending [`Loopback::wait`] returns `Cancelled`.
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::Relaxed);
    }

    /// Blocks until the callback with this `state` arrives (compared in constant time). Closes the listener.
    pub fn wait(self, expected_state: &str) -> Outcome {
        loop {
            match self.rx.recv() {
                Ok((Some(state), _)) if !ct_eq(&state, expected_state) => {}
                Ok((_, outcome)) => return outcome,
                Err(_) => return Err(LoopbackError::Cancelled),
            }
        }
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        self.cancel();
    }
}

/// Handles one connection. `None`: not a callback at all.
fn serve_one(stream: &mut TcpStream) -> Option<Arrival> {
    let Some(head) = read_head(stream) else {
        respond(stream, "400 Bad Request", "Bad request");
        return None;
    };
    match parse_callback(&head) {
        Ok(cb) => {
            respond(stream, "200 OK", &PAGE.replace("%TITLE%", "Signed in"));
            Some((Some(cb.state.clone()), Ok(cb)))
        }
        Err(ParseError::Provider { message, state }) => {
            respond(
                stream,
                "200 OK",
                &PAGE.replace("%TITLE%", "Sign-in was not completed"),
            );
            Some((Some(state), Err(LoopbackError::Provider(message))))
        }
        Err(ParseError::MissingParam(_)) => {
            respond(stream, "400 Bad Request", "Missing parameter");
            None
        }
        Err(ParseError::NotFound) => {
            respond(stream, "404 Not Found", "Not found");
            None
        }
        Err(ParseError::BadMethod) => {
            respond(stream, "405 Method Not Allowed", "Method not allowed");
            None
        }
        Err(ParseError::BadRequest) => {
            respond(stream, "400 Bad Request", "Bad request");
            None
        }
    }
}

/// Validates a keychain key: `auth.` prefix, then 1..=64 of `[a-z0-9._-]`.
pub fn validate_keychain_key(key: &str) -> Result<(), String> {
    let rest = key.strip_prefix(KEYCHAIN_KEY_PREFIX).unwrap_or("");
    let ok = !rest.is_empty()
        && rest.len() <= 64
        && rest.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
        });
    if ok {
        Ok(())
    } else {
        Err(format!(
            "keychain key must be '{KEYCHAIN_KEY_PREFIX}' followed by 1-64 of [a-z0-9._-]"
        ))
    }
}

/// Validates a keychain value (non-oversized).
pub fn validate_keychain_value(value: &str) -> Result<(), String> {
    if value.len() > MAX_KEYCHAIN_VALUE_BYTES {
        Err(format!(
            "keychain value exceeds {MAX_KEYCHAIN_VALUE_BYTES} bytes"
        ))
    } else {
        Ok(())
    }
}

/// Allows `https://<host>...` and `http://127.0.0.1|localhost[:port][/...]` only; no userinfo, no control chars.
pub fn validate_external_url(url: &str) -> Result<(), String> {
    const ERR: &str = "only https:// and http://127.0.0.1 / http://localhost URLs may be opened";
    if url.len() > 4096 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("invalid URL".into());
    }
    let lower = url.to_ascii_lowercase();
    let (secure, rest) = if let Some(r) = lower.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = lower.strip_prefix("http://") {
        (false, r)
    } else {
        return Err(ERR.into());
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') || authority.contains('\\') {
        return Err("invalid URL".into());
    }
    if secure {
        return Ok(());
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    let port_ok = port.map_or(true, |p| {
        !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())
    });
    if (host == "127.0.0.1" || host == "localhost") && port_ok {
        Ok(())
    } else {
        Err(ERR.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(path: &str) -> String {
        format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
    }

    #[test]
    fn parses_valid_callback() {
        let cb = parse_callback(&get("/callback?code=abc&state=xyz")).unwrap();
        assert_eq!(
            cb,
            Callback {
                code: "abc".into(),
                state: "xyz".into()
            }
        );
    }

    #[test]
    fn percent_decoding() {
        let cb = parse_callback(&get("/callback?code=a%2Bb%20c%zz&state=s%3D1+2")).unwrap();
        assert_eq!(cb.code, "a+b c%zz");
        assert_eq!(cb.state, "s=1 2");
        assert_eq!(percent_decode("%"), "%");
        assert_eq!(percent_decode("%4"), "%4");
        assert_eq!(percent_decode("%41"), "A");
    }

    #[test]
    fn missing_params() {
        assert_eq!(
            parse_callback(&get("/callback?state=x")),
            Err(ParseError::MissingParam("code"))
        );
        assert_eq!(
            parse_callback(&get("/callback?code=&state=x")),
            Err(ParseError::MissingParam("code"))
        );
        assert_eq!(
            parse_callback(&get("/callback?code=x")),
            Err(ParseError::MissingParam("state"))
        );
        assert_eq!(
            parse_callback(&get("/callback")),
            Err(ParseError::MissingParam("code"))
        );
    }

    #[test]
    fn error_param() {
        let e = parse_callback(&get(
            "/callback?error=access_denied&error_description=No%20thanks&state=s",
        ))
        .unwrap_err();
        assert_eq!(
            e,
            ParseError::Provider {
                message: "access_denied: No thanks".into(),
                state: "s".into()
            }
        );
    }

    #[test]
    fn wrong_method_path_and_garbage() {
        assert_eq!(
            parse_callback("POST /callback?code=a&state=b HTTP/1.1\r\n\r\n"),
            Err(ParseError::BadMethod)
        );
        assert_eq!(
            parse_callback(&get("/other?code=a&state=b")),
            Err(ParseError::NotFound)
        );
        assert_eq!(
            parse_callback(&get("/callback/?code=a&state=b")),
            Err(ParseError::NotFound)
        );
        assert_eq!(parse_callback("garbage"), Err(ParseError::BadRequest));
        assert_eq!(parse_callback(""), Err(ParseError::BadRequest));
        assert_eq!(
            parse_callback("GET /callback SPDY/3\r\n\r\n"),
            Err(ParseError::BadRequest)
        );
    }

    #[test]
    fn huge_request_rejected() {
        let big = format!(
            "GET /callback?code={}&state=x HTTP/1.1\r\n\r\n",
            "a".repeat(MAX_REQUEST_BYTES)
        );
        assert_eq!(parse_callback(&big), Err(ParseError::BadRequest));
    }

    #[test]
    fn state_check() {
        assert!(ct_eq("abc", "abc"));
        assert!(!ct_eq("abc", "abd"));
        assert!(!ct_eq("abc", "ab"));
        assert!(ct_eq("", ""));
    }

    fn roundtrip(lb: &Loopback, req: &[u8]) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", lb.port())).unwrap();
        s.write_all(req).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    #[test]
    fn loopback_end_to_end() {
        let lb = Loopback::start(Duration::from_secs(10)).unwrap();
        let port = lb.port();
        assert!(roundtrip(&lb, get("/favicon.ico").as_bytes()).starts_with("HTTP/1.1 404"));
        assert!(roundtrip(&lb, b"POST /callback HTTP/1.1\r\n\r\n").starts_with("HTTP/1.1 405"));
        let big = format!("GET /callback?code={} HTTP/1.1\r\n\r\n", "a".repeat(20_000));
        assert!(roundtrip(&lb, big.as_bytes()).starts_with("HTTP/1.1 400"));
        let ok = roundtrip(&lb, get("/callback?code=c1&state=s1").as_bytes());
        assert!(ok.starts_with("HTTP/1.1 200"));
        assert!(ok.contains("You can close this tab and return to Openwick"));
        assert!(!ok.contains("http://") && !ok.contains("https://"));
        let cb = lb.wait("s1").unwrap();
        assert_eq!(
            cb,
            Callback {
                code: "c1".into(),
                state: "s1".into()
            }
        );
        // The listener is closed: only one callback is ever accepted.
        thread::sleep(Duration::from_millis(100));
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
    }

    #[test]
    fn other_programs_cannot_end_the_sign_in() {
        let lb = Loopback::start(Duration::from_secs(10)).unwrap();
        for stray in [
            "/callback?code=c&state=evil",
            "/callback?error=access_denied&state=evil",
            "/callback?error=access_denied",
            "/callback?code=c",
            "/callback",
        ] {
            roundtrip(&lb, get(stray).as_bytes());
        }
        roundtrip(&lb, get("/callback?code=real&state=good").as_bytes());
        assert_eq!(lb.wait("good").unwrap().code, "real");

        let lb = Loopback::start(Duration::from_millis(300)).unwrap();
        roundtrip(&lb, get("/callback?code=c&state=evil").as_bytes());
        assert_eq!(lb.wait("good"), Err(LoopbackError::Timeout));

        let lb = Loopback::start(Duration::from_secs(10)).unwrap();
        roundtrip(&lb, get("/callback?error=access_denied&state=s").as_bytes());
        assert_eq!(
            lb.wait("s"),
            Err(LoopbackError::Provider("access_denied".into()))
        );
    }

    #[test]
    fn loopback_timeout_and_cancel() {
        let lb = Loopback::start(Duration::from_millis(150)).unwrap();
        assert_eq!(lb.wait("s"), Err(LoopbackError::Timeout));

        let lb = Loopback::start(Duration::from_secs(30)).unwrap();
        let port = lb.port();
        lb.cancel();
        assert_eq!(lb.wait("s"), Err(LoopbackError::Cancelled));
        thread::sleep(Duration::from_millis(100));
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
    }

    #[test]
    fn binds_loopback_only() {
        let lb = Loopback::start(Duration::from_millis(100)).unwrap();
        assert_ne!(lb.port(), 0);
    }

    #[test]
    fn keychain_validation() {
        assert!(validate_keychain_key("auth.refresh_token").is_ok());
        for bad in [
            "",
            "auth.",
            "other.x",
            "auth.UP",
            "auth.a/b",
            "auth.a b",
            &format!("auth.{}", "a".repeat(65)),
        ] {
            assert!(validate_keychain_key(bad).is_err(), "{bad}");
        }
        assert!(validate_keychain_value(&"x".repeat(MAX_KEYCHAIN_VALUE_BYTES)).is_ok());
        assert!(validate_keychain_value(&"x".repeat(MAX_KEYCHAIN_VALUE_BYTES + 1)).is_err());
    }

    #[test]
    fn url_validation() {
        for ok in [
            "https://openwick.io/oauth/authorize?a=b",
            "HTTPS://example.com",
            "http://127.0.0.1:8080/callback",
            "http://localhost",
            "http://localhost:3000/x",
        ] {
            assert!(validate_external_url(ok).is_ok(), "{ok}");
        }
        for bad in [
            "http://example.com",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "openwick://x",
            "https://",
            "https://user@evil.com",
            "http://127.0.0.1.evil.com/",
            "http://localhost@evil.com/",
            "http://localhost:/x",
            "https://a b.com",
            "https://a.com/\n",
            "",
        ] {
            assert!(validate_external_url(bad).is_err(), "{bad}");
        }
    }
}
