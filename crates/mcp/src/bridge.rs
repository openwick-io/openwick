//! The private connection between the MCP process and the running app.
//!
//! The app listens on a random port of the loopback interface and writes the port and a random token to a file that
//! only the user can read. Every request must carry the token: other programs, other users of the computer and web
//! pages can reach the port, but not the file. One JSON line in, one JSON line out, then the connection is closed.

use std::fs;
use std::io::{self, BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

const FILE: &str = "agent.json";
/// A script is at most 64 KB; drawings and settings are far smaller.
const MAX_REQUEST: u64 = 1024 * 1024;
/// 20,000 candles or one screenshot.
const MAX_REPLY: u64 = 64 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 16;
/// Longer than the app's own limit for one call, so its answer arrives first.
const REPLY_TIMEOUT: Duration = Duration::from_secs(100);

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Address {
    port: u16,
    token: String,
}

/// One tool call on its way to the app.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Call {
    pub tool: String,
    #[serde(default)]
    pub args: Value,
    /// Name of the agent's program, shown in the activity list.
    #[serde(default)]
    pub client: String,
}

#[derive(Serialize, Deserialize)]
struct Request {
    token: String,
    #[serde(flatten)]
    call: Call,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Reply {
    Ok(Value),
    Error(String),
}

/// What agents see when the app cannot be reached.
pub const NOT_RUNNING: &str = "Openwick is not reachable. Ask the user to start the Openwick desktop app and to switch \
on \"AI agents\" in Settings. Writing and checking scripts (script_reference, check_script) works without it.";

pub type Handler = dyn Fn(Call) -> Result<Value, String> + Send + Sync;

/// The app's side. Dropping it closes the port and removes the address file.
pub struct Listener {
    address: SocketAddr,
    token: String,
    file: PathBuf,
    stop: Arc<AtomicBool>,
}

impl Listener {
    pub fn start(dir: &Path, handler: Arc<Handler>) -> io::Result<Self> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
        let token: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let address = socket.local_addr()?;
        fs::create_dir_all(dir)?;
        let file = dir.join(FILE);
        write_private(
            &file,
            &serde_json::to_vec(&Address {
                port: address.port(),
                token: token.clone(),
            })?,
        )?;
        let stop = Arc::new(AtomicBool::new(false));
        let me = Self {
            address,
            token: token.clone(),
            file,
            stop: stop.clone(),
        };
        std::thread::Builder::new()
            .name("agent-bridge".into())
            .spawn(move || accept(socket, &token, &handler, &stop))?;
        Ok(me)
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        // Wakes the waiting `accept`.
        let _ = TcpStream::connect_timeout(&self.address, Duration::from_millis(200));
        // A second copy of the app may have written its own address since.
        if read_address(&self.file).is_ok_and(|a| a.token == self.token) {
            let _ = fs::remove_file(&self.file);
        }
    }
}

struct Slot(Arc<AtomicUsize>);
impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn accept(socket: TcpListener, token: &str, handler: &Arc<Handler>, stop: &Arc<AtomicBool>) {
    let open = Arc::new(AtomicUsize::new(0));
    for stream in socket.incoming() {
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let Ok(stream) = stream else {
            // For example too many open files: do not spin.
            std::thread::sleep(Duration::from_millis(50));
            continue;
        };
        if open.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            open.fetch_sub(1, Ordering::SeqCst);
            continue;
        }
        let slot = Slot(open.clone());
        let (token, handler, stop) = (token.to_owned(), handler.clone(), stop.clone());
        let _ = std::thread::Builder::new().spawn(move || {
            let _slot = slot;
            let _ = answer(stream, &token, &*handler, &stop);
        });
    }
}

fn answer(
    mut stream: TcpStream,
    token: &str,
    handler: &Handler,
    stop: &AtomicBool,
) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    let line = read_line(&stream, MAX_REQUEST)?;
    // No answer at all without the token: nobody else needs to know what listens here.
    let Ok(request) = serde_json::from_slice::<Request>(&line) else {
        return Ok(());
    };
    if !same(request.token.as_bytes(), token.as_bytes()) || stop.load(Ordering::SeqCst) {
        return Ok(());
    }
    let reply = match handler(request.call) {
        Ok(v) => Reply::Ok(v),
        Err(e) => Reply::Error(e),
    };
    let mut out = serde_json::to_vec(&reply)?;
    out.push(b'\n');
    stream.write_all(&out)
}

/// The MCP side: sends one call to the app and waits for the answer. Blocking.
pub fn call(dir: &Path, call: Call) -> Result<Value, String> {
    let address = read_address(&dir.join(FILE)).map_err(|_| NOT_RUNNING.to_string())?;
    let to = SocketAddr::from((Ipv4Addr::LOCALHOST, address.port));
    let mut stream = TcpStream::connect_timeout(&to, Duration::from_secs(2))
        .map_err(|_| NOT_RUNNING.to_string())?;
    let lost = |e: io::Error| match e.kind() {
        ErrorKind::WouldBlock | ErrorKind::TimedOut => {
            "Openwick took too long to answer. Try again with less data.".to_string()
        }
        _ => NOT_RUNNING.to_string(),
    };
    let mut out = serde_json::to_vec(&Request {
        token: address.token,
        call,
    })
    .map_err(|e| e.to_string())?;
    out.push(b'\n');
    if out.len() as u64 > MAX_REQUEST {
        return Err("The request is too large.".into());
    }
    stream.set_read_timeout(Some(REPLY_TIMEOUT)).map_err(lost)?;
    stream.write_all(&out).map_err(lost)?;
    let line = read_line(&stream, MAX_REPLY).map_err(lost)?;
    match serde_json::from_slice(&line) {
        Ok(Reply::Ok(v)) => Ok(v),
        Ok(Reply::Error(e)) => Err(e),
        Err(_) => Err(NOT_RUNNING.into()),
    }
}

fn read_line(stream: &TcpStream, max: u64) -> io::Result<Vec<u8>> {
    let mut line = Vec::new();
    BufReader::new(stream.take(max)).read_until(b'\n', &mut line)?;
    if line.last() != Some(&b'\n') {
        return Err(ErrorKind::UnexpectedEof.into());
    }
    Ok(line)
}

fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |x, (a, b)| x | (a ^ b)) == 0
}

fn read_address(file: &Path) -> io::Result<Address> {
    Ok(serde_json::from_slice(&fs::read(file)?)?)
}

/// Written next to the target first, so the token is never in a file others can read, and never half written.
fn write_private(file: &Path, data: &[u8]) -> io::Result<()> {
    let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
    let _ = fs::remove_file(&tmp);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&tmp)?.write_all(data)?;
    fs::rename(&tmp, file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("openwick-mcp-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }
    fn echo() -> Arc<Handler> {
        Arc::new(|c: Call| match c.tool.as_str() {
            "fail" => Err("no".into()),
            _ => Ok(json!({ "tool": c.tool, "args": c.args, "client": c.client })),
        })
    }
    fn ask(d: &Path, tool: &str) -> Result<Value, String> {
        call(
            d,
            Call {
                tool: tool.into(),
                args: json!({ "a": 1 }),
                client: "test".into(),
            },
        )
    }

    #[test]
    fn calls_and_errors_go_through_and_the_file_goes_away() {
        let d = dir("roundtrip");
        assert_eq!(ask(&d, "x"), Err(NOT_RUNNING.into()));
        let l = Listener::start(&d, echo()).unwrap();
        assert_eq!(
            ask(&d, "x"),
            Ok(json!({ "tool": "x", "args": { "a": 1 }, "client": "test" }))
        );
        assert_eq!(ask(&d, "fail"), Err("no".into()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(d.join(FILE)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        drop(l);
        assert!(!d.join(FILE).exists());
        assert_eq!(ask(&d, "x"), Err(NOT_RUNNING.into()));
    }

    #[test]
    fn a_crash_leaves_no_working_address() {
        let d = dir("stale");
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        fs::create_dir_all(&d).unwrap();
        fs::write(
            d.join(FILE),
            json!({ "port": port, "token": "t" }).to_string(),
        )
        .unwrap();
        assert_eq!(ask(&d, "x"), Err(NOT_RUNNING.into()));
    }

    #[test]
    fn without_the_token_nothing_runs_and_nothing_is_answered() {
        let d = dir("token");
        let ran = Arc::new(AtomicBool::new(false));
        let seen = ran.clone();
        let l = Listener::start(
            &d,
            Arc::new(move |_| {
                seen.store(true, Ordering::SeqCst);
                Ok(Value::Null)
            }),
        )
        .unwrap();
        let body = "{\"token\":\"wrong\",\"tool\":\"x\"}\n";
        for request in [
            body.to_string(),
            "{\"tool\":\"x\"}\n".into(),
            // What a web page could send.
            format!(
                "POST / HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        ] {
            let mut s = TcpStream::connect(l.address).unwrap();
            s.write_all(request.as_bytes()).unwrap();
            let mut out = Vec::new();
            let _ = s.read_to_end(&mut out);
            assert!(out.is_empty());
        }
        assert!(!ran.load(Ordering::SeqCst));
    }

    #[test]
    fn an_older_copy_does_not_remove_the_address_of_a_newer_one() {
        let d = dir("two");
        let first = Listener::start(&d, echo()).unwrap();
        let _second = Listener::start(&d, echo()).unwrap();
        drop(first);
        assert!(ask(&d, "x").is_ok());
    }
}
