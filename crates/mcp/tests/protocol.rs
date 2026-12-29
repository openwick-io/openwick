//! Starts the server the way an agent's program does and speaks both protocol versions with it.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Arc;

use openwick_mcp::bridge::{Call, Listener};
use openwick_mcp::tools;
use serde_json::{json, Value};

struct Client {
    process: Child,
    stdin: Option<ChildStdin>,
    stdout: BufReader<ChildStdout>,
    id: u64,
    /// Added to every request: the current protocol has no handshake.
    meta: Option<Value>,
}

impl Client {
    fn start(home: &PathBuf, meta: Option<Value>) -> Self {
        let mut process = Command::new(env!("CARGO_BIN_EXE_openwick-mcp"))
            .env("XDG_DATA_HOME", home)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        Self {
            stdin: process.stdin.take(),
            stdout: BufReader::new(process.stdout.take().unwrap()),
            process,
            id: 0,
            meta,
        }
    }
    fn send(&mut self, v: &Value) {
        writeln!(self.stdin.as_mut().unwrap(), "{v}").unwrap();
    }
    fn ask(&mut self, method: &str, mut params: Value) -> Value {
        self.id += 1;
        if let Some(m) = &self.meta {
            params["_meta"] = m.clone();
        }
        let id = self.id;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        let v: Value = serde_json::from_str(&line).expect("only protocol messages on stdout");
        assert_eq!(v["id"], id);
        v
    }
    fn tool(&mut self, name: &str, args: Value) -> Value {
        self.ask("tools/call", json!({ "name": name, "arguments": args }))["result"].take()
    }
    fn close(mut self) {
        self.stdin.take();
        assert!(self.process.wait().unwrap().success());
    }
}

fn home(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("openwick-proto-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn old_client(home: &PathBuf) -> Client {
    let mut c = Client::start(home, None);
    let hello = c.ask(
        "initialize",
        json!({ "protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": { "name": "old", "version": "1" } }),
    );
    assert_eq!(hello["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(hello["result"]["serverInfo"]["name"], "openwick");
    assert!(hello["result"]["instructions"]
        .as_str()
        .unwrap()
        .contains("get_workspace"));
    c.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
    c
}

fn new_client(home: &PathBuf) -> Client {
    Client::start(
        home,
        Some(json!({
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": { "name": "new", "version": "1" },
        })),
    )
}

#[test]
fn both_protocol_versions_list_and_call_tools() {
    let home = home("both");
    for (mut c, new) in [(old_client(&home), false), (new_client(&home), true)] {
        if new {
            let d = c.ask("server/discover", json!({}));
            let versions = d["result"]["supportedVersions"].as_array().unwrap();
            assert!(versions.contains(&json!("2026-07-28")), "{d}");
        }
        let list = c.ask("tools/list", json!({}));
        let got = list["result"]["tools"].as_array().unwrap();
        assert_eq!(got.len(), tools::all().len());
        assert_eq!(got[0]["name"], tools::all()[0].name);
        assert_eq!(got[0]["annotations"]["readOnlyHint"], true);
        assert_eq!(list["result"]["resultType"].is_string(), new);
        assert_eq!(list["result"]["ttlMs"].is_number(), new);

        let ok = c.tool("check_script", json!({ "source": "plot('a', close)" }));
        assert_eq!(ok["isError"], false, "{ok}");
        assert!(ok["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("\"ok\":true"));

        assert!(
            c.ask("tools/call", json!({ "name": "buy", "arguments": {} }))["error"].is_object()
        );
        let doc = c.ask(
            "resources/read",
            json!({ "uri": "openwick://docs/script-language" }),
        );
        assert!(doc["result"]["contents"][0]["text"].as_str().unwrap().len() > 5000);
        let p = c.ask(
            "prompts/get",
            json!({ "name": "build_strategy", "arguments": { "idea": "buy dips" } }),
        );
        assert!(
            p["result"]["messages"][0]["content"]["text"]
                .as_str()
                .unwrap()
                .contains("strategy: buy dips"),
            "{p}"
        );
        assert!(c.ask("prompts/get", json!({ "name": "build_strategy" }))["error"].is_object());
        c.close();
    }
}

#[test]
#[cfg(target_os = "linux")] // XDG_DATA_HOME
fn app_tools_need_the_app_and_pictures_become_images() {
    let home = home("app");
    let mut c = old_client(&home);
    let off = c.tool("get_workspace", json!({}));
    assert_eq!(off["isError"], true);
    assert!(off["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("start the Openwick desktop app"));

    let _app = Listener::start(
        &home.join(openwick_mcp::APP_ID),
        Arc::new(|c: Call| match c.tool.as_str() {
            "screenshot" => Ok(json!({ "png": "iVBORw0KGgo=", "symbol": "BTCUSDT" })),
            _ => Ok(json!({ "client": c.client })),
        }),
    )
    .unwrap();
    let on = c.tool("get_workspace", json!({}));
    assert_eq!(on["content"][0]["text"], "{\"client\":\"old\"}");
    let shot = c.tool("screenshot", json!({}));
    assert_eq!(shot["content"][0]["type"], "image");
    assert_eq!(shot["content"][0]["mimeType"], "image/png");
    c.close();
}
