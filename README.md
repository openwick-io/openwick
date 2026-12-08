# Openwick

Free, open-source charting app for crypto markets. It runs in your browser at
[openwick.io/app](https://openwick.io/app) or as a desktop app, with no account and no API key.

> **Status: early and moving fast.** Expect rough edges and breaking changes between versions.

## Features

- **Own chart engine**: a candlestick renderer built from scratch on Canvas2D (no chart library). Smooth pan
  and zoom, crosshair with price and time labels, crisp on HiDPI screens, light and dark themes.
- **Live market data** from Binance's public API: historical candles over REST, live updates over
  WebSocket. No account or key needed. A clearly labelled synthetic demo dataset works offline.
- **Every Binance timeframe** (1s to 1M) with pinnable favourites, a **watchlist** with live prices, and PNG
  **snapshots** of the chart.
- **Drawing tools**: ~85 tools in 13 groups: lines, channels, pitchforks, the full Fibonacci family, Gann,
  harmonic/chart patterns, Elliott waves, cycles, long/short position, anchored VWAP, volume profile, brushes,
  arrows, shapes and notes. Per-drawing colour, width, dash, extend and Fibonacci levels; magnet snapping,
  lock, hide and undo/redo. See [docs/FEATURES.md](docs/FEATURES.md).
- **Indicators**: SMA, EMA, WMA, Bollinger Bands, VWAP, RSI, MACD, Stochastic, ATR, OBV and volume, in
  the main chart or their own panes.
- **Scripts and backtests**: write indicators and strategies in a small Python-like language
  ([`openwick-engine/`](openwick-engine/)), run them on your own device and see
  backtest stats and signals. A free community library is built in (see below).
- **Your workspace is saved locally** in the browser (or the desktop app). Nothing is sent to an Openwick
  server.
- **Web and desktop**: the same app runs in the browser and in a Tauri 2 desktop shell.

Not built yet: alerts, trading or broker connections, more exchanges, saved multi-chart layouts, signed
desktop releases and mobile builds.

## Indicators & Strategies library

Press `/` (or click **Marketplace**) to open the library: **Built-in** TypeScript indicators, the free
**Community** library ([openwick-library](https://github.com/openwick-io/openwick-library)), your
**Installed** and **My scripts**. The **Marketplace** (top bar, the first section) shows the listings of openwick.io to everyone: add one to the
chart, install it for offline use, open it in the Studio, or open paid ones on the website. An account is only
needed later, for what you buy. Free
scripts run on your device (a Web Worker around the wasm engine in the browser, the native Rust engine in
the desktop app), need no account and no Openwick server, and installed scripts work offline. The
**Editor** tab in the bottom panel is where you write your own; the **Strategy** tab shows backtest stats
and signals for a strategy on the chart.

The catalogue is fetched live from jsDelivr (5 s timeout) with a bundled offline snapshot as fallback;
every downloaded script is verified against the SHA-256 in the index. Override the source in
**Settings → Advanced → Library URL** or with `?library=<url>`.

The script engine lives in `openwick-engine/` (a git submodule); the library is a git submodule under `vendor/`:

```sh
git clone --recurse-submodules https://github.com/openwick-io/openwick.git   # or: git submodule update --init (library only)
pnpm install
pnpm engine:wasm      # builds the engine's wasm (needs Rust + wasm32 target + wasm-pack)
pnpm sync-library     # regenerates the offline snapshot from vendor/openwick-library (runs on dev/build/test)
```

## Run the web app

```sh
pnpm install
pnpm dev                       # http://localhost:5173
pnpm build && pnpm preview     # production build
```

Append `?demo=1` to the URL to use the demo data without touching the network, and
`?symbol=ETHUSDT&tf=15m` to pick a symbol and timeframe.

## Install on Linux (as a normal app)

```sh
git clone --recurse-submodules https://github.com/openwick-io/openwick.git && cd openwick
./scripts/install-linux.sh        # builds from source, installs to ~/.local (menu entry + `openwick` command)
./scripts/install-linux.sh --uninstall
```

The script checks for the WebKitGTK libraries, Node 20+, pnpm, Rust and wasm-pack, offers to install what is
missing (apt, dnf, pacman and zypper are recognised), then builds and installs without root. Re-run it after
`git pull` to update. Options: `--prefix DIR`, `--yes`, `--no-build`.

## Run the desktop app (Tauri 2)

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS (on
Debian/Ubuntu: `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev
libxdo-dev build-essential`), then:

```sh
pnpm tauri:dev      # dev window with hot reload
pnpm tauri:build    # native bundle
```

Android (documented, not yet tried): install the Android SDK/NDK and set `ANDROID_HOME`,
`NDK_HOME` and `JAVA_HOME`, then from `apps/app`: `pnpm tauri android init` followed by
`pnpm tauri android dev`. iOS is planned for later.

## Tests and checks

```sh
pnpm typecheck && pnpm lint && pnpm test
cargo fmt --all --check
cargo clippy -p openwick-core --all-targets -- -D warnings
cargo test -p openwick-core
```

## Repository layout

| Path                   | What                                                           |
| ---------------------- | -------------------------------------------------------------- |
| `packages/chart`       | Framework-agnostic chart engine (TypeScript, Canvas2D backend) |
| `packages/indicators`  | Built-in indicators (TypeScript)                               |
| `apps/app`             | React + Vite UI, runs in the browser and inside Tauri          |
| `apps/app/src-tauri`   | Tauri 2 shell crate                                            |
| `crates/core`          | Rust: candle types, Binance klines client                      |
| `openwick-engine/`     | Script engine: Starlark, sandbox, backtester (Rust, wasm)      |
| `vendor/`              | Submodule: openwick-library (community scripts)                |
| `docs/agents/`         | Agent loop: trader testers, fixers, reviewers                  |
| `docs/ARCHITECTURE.md` | Design notes                                                   |

## Roadmap

- Alerts
- More exchanges and user-supplied data sources
- Saved layouts with multiple charts
- A WebGL rendering backend behind the existing renderer interface
- Signed desktop releases, Android and iOS builds

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

Licensed under the [Apache License 2.0](LICENSE). Unless you explicitly state otherwise, any contribution you submit is licensed under Apache-2.0 as well, without additional terms.
