# Development

## Setup

```sh
git clone --recurse-submodules https://github.com/openwick-io/openwick.git && cd openwick
pnpm install
pnpm engine:wasm      # builds the engine's wasm (needs Rust, the wasm32 target and wasm-pack)
pnpm sync-library     # regenerates the offline library snapshot (also runs on dev, build and test)
pnpm dev              # http://localhost:5173
```

`openwick-engine/` (the script engine) and `vendor/openwick-library/` (the community scripts) are git submodules.

## Desktop app (Tauri 2)

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS (on Debian and Ubuntu:
`libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev build-essential`), then:

```sh
pnpm tauri:dev      # dev window with hot reload
pnpm tauri:build    # native bundle
```

Android: install the Android SDK (platform 36, build-tools) and the NDK, add the Rust Android targets
(`rustup target add aarch64-linux-android x86_64-linux-android`; 32-bit targets are not supported), set
`ANDROID_HOME` and `NDK_HOME`, then `pnpm tauri android dev` (device or emulator) or
`pnpm tauri android build --apk`. The Android Studio project lives in `apps/app/src-tauri/gen/android`. iOS is planned.

## Checks

```sh
pnpm typecheck && pnpm lint && pnpm test
pnpm e2e                                   # Playwright, starts the dev server and a mock platform
cargo fmt --all --check
cargo clippy -p openwick-core --all-targets -- -D warnings
cargo test -p openwick-core
```

## Screenshots for the README

`node scripts/screenshots.mjs` regenerates `docs/img/*.png` from the running app (needs network access for market
data and the live Marketplace).

## Layout

| Path                  | What                                                           |
| --------------------- | -------------------------------------------------------------- |
| `packages/chart`      | Framework-agnostic chart engine (TypeScript, Canvas2D backend) |
| `packages/indicators` | Built-in indicators (TypeScript)                               |
| `packages/studio`     | Studio workspace shared with openwick.io                       |
| `apps/app`            | React + Vite UI, runs in the browser and inside Tauri          |
| `apps/app/src-tauri`  | Tauri 2 shell crate                                            |
| `crates/mcp`          | Rust: MCP server for AI agents, see [MCP.md](MCP.md)           |
| `crates/core`         | Rust: candle types, Binance klines client                      |
| `openwick-engine/`    | Script engine: Starlark, sandbox, backtester (Rust, wasm)      |
| `vendor/`             | Submodule: openwick-library (community scripts)                |
| `e2e/`                | Playwright tests and the mock platform                         |
| `docs/`               | Architecture, features, auth, agent loop                       |

See also [ARCHITECTURE.md](ARCHITECTURE.md) and [CONTRIBUTING.md](../.github/CONTRIBUTING.md).
