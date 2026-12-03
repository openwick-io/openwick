# Openwick

Free, open-source charting platform, crypto first.

> **Status: early scaffold.** The foundation works; most of what a charting platform needs does
> not exist yet. Expect breaking changes.

## What works today

- A custom-built candlestick chart renderer (Canvas2D, no chart library): time and price axes with
  nice ticks, pan (drag), zoom (wheel / pinch), crosshair with price and time labels, crisp
  rendering on HiDPI screens, dark theme, resize handling.
- A small React app: symbol input, timeframe selector (1m / 5m / 15m / 1h / 4h / 1d), loading and
  error states.
- Data from Binance's **public** klines REST endpoint (no API key), fetched from the browser in
  the web build. If it fails (offline, CORS, bad symbol) you can switch to a deterministic
  built-in **synthetic** demo dataset, which is clearly labelled as not real market data.
- A Tauri 2 desktop/mobile shell that fetches the same data through a Rust command
  (`crates/core`). See the caveats below: the shell has not been run yet.

Not implemented: drawing tools, trading, accounts, alerts, persistence, live
streaming updates, volume panel, multiple panes or charts.

## Indicators & Strategies library

Press `/` (or click **Indicators**) to open the library: **Built-in** TypeScript indicators, the free
**Community** library ([openwick-library](https://github.com/openwick-io/openwick-library)), your
**Installed** and **My scripts**, and the **Marketplace** (the only part that needs an account). Free
scripts run on your device (a Web Worker around the wasm engine in the browser, the native Rust engine in
the desktop app), need no account and no Openwick server, and installed scripts work offline. The
**Editor** tab in the bottom panel is where you write your own; the **Strategy** tab shows backtest stats
and signals for a strategy on the chart.

The catalogue is fetched live from jsDelivr (5 s timeout) with a bundled offline snapshot as fallback;
every downloaded script is verified against the SHA-256 in the index. Override the source in
**Settings → Advanced → Library URL** or with `?library=<url>`.

The engine and the library are git submodules under `vendor/`:

```sh
git clone --recurse-submodules <repo>     # or: git submodule update --init
pnpm install
pnpm engine:wasm      # builds vendor/openwick-engine's wasm (needs Rust + wasm32 target + wasm-pack)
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
| `apps/app`             | React + Vite UI, runs in the browser and inside Tauri          |
| `apps/app/src-tauri`   | Tauri 2 shell crate                                            |
| `crates/core`          | Rust: candle types, Binance klines client                      |
| `docs/ARCHITECTURE.md` | Design notes                                                   |

## Roadmap (planned, not built)

- WebGL rendering backend behind the existing renderer interface
- Live updates over WebSocket, more exchanges, user-supplied data sources and API keys
- Indicators and drawing tools
- Volume and multi-pane layouts, saved layouts
- Signed desktop releases, Android and iOS builds

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Licensed under the [Apache License 2.0](LICENSE). Unless you explicitly state otherwise, any contribution you submit is licensed under Apache-2.0 as well, without additional terms.
