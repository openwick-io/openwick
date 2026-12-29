// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Before anything of the app starts: this process only talks to the agent on stdin and stdout.
    if std::env::args().nth(1).as_deref() == Some("mcp") {
        std::process::exit(openwick_app_lib::mcp());
    }
    openwick_app_lib::run()
}
