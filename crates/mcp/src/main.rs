//! `cargo run -p openwick-mcp`: the same server as `openwick mcp`, for development and tests.

fn main() {
    std::process::exit(openwick_mcp::server::run())
}
