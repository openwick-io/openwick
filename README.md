<div align="center">

# Openwick

**The free, open-source crypto charting app that your AI agent can use too.**<br>
Charts, scripts, backtests and a marketplace, in your browser, on your desktop and on Android. No account and no API key.

[![CI](https://github.com/openwick-io/openwick/actions/workflows/ci.yml/badge.svg)](https://github.com/openwick-io/openwick/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/openwick-io/openwick?display_name=tag&sort=semver)](https://github.com/openwick-io/openwick/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

[**Open the web app**](https://openwick.io/app) · [Download](https://openwick.io/download) · [AI agents](docs/MCP.md) · [Marketplace](https://openwick.io/marketplace) · [Docs](docs/)

<img src="docs/img/chart.png" alt="Openwick chart with indicators and drawings" width="900">

</div>

> **Status: early and moving fast.** Expect rough edges and breaking changes between versions.

Openwick draws its own candlestick chart on Canvas2D, streams live data of the big crypto exchanges, and lets you write indicators and
strategies in a small Python-like language that runs in a sandbox on your own device. Free scripts from the community
library and the [openwick.io](https://openwick.io) marketplace are one click away, and nothing you do leaves your
machine unless you choose to sign in.

## Give your AI agent a real chart

Connect Claude Code, Codex, Cursor or any other MCP client to the desktop app. It works on the chart in front of you, and
it tells you when an idea does not hold up:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/img/agents-light.png">
    <img src="docs/img/agents-dark.png" alt="A Claude Code session in Openwick: it tries 27 settings, checks for luck, draws a support level, sets an alert and advises against the strategy" width="900">
  </picture>
</p>

| Your agent can | How                                                                                 |
| -------------- | ----------------------------------------------------------------------------------- |
| **See**        | Candles, indicators, your workspace and screenshots of the chart                    |
| **Draw**       | The same drawing tools as you, and `Ctrl+Z` takes it back                           |
| **Build**      | Indicators, strategies and Studio projects with several files, checked for errors   |
| **Test**       | Backtests with fees and slippage, a settings search, and data the search never saw  |
| **Doubt**      | A luck check that repeats the search on shuffled markets, where there is no pattern |
| **Watch**      | Alerts on prices, indicators and drawings                                           |

34 tools, no request limits, free. It runs on your computer, is off until you switch it on, and has no tool that can place
an order. Open **Settings → AI agents** and copy the setup text, for example:

```sh
claude mcp add --scope user openwick -- <path of Openwick> mcp
```

Everything else is in the [guide for AI agents](docs/MCP.md).

## Features

- **Own chart engine.** No chart library: smooth pan and zoom, crosshair, panes, several chart types, crisp on HiDPI,
  light and dark themes, plus installable [custom themes](docs/THEMES.md).
- **Live market data.** Binance, Bitget, Bybit, Coinbase and Kraken, spot and perpetual futures, plus Bitunix in the
  desktop app. One search over all of them, a watchlist with live prices and PNG snapshots. A labelled demo dataset works offline.
- **About 85 drawing tools** in 13 groups: lines, channels, pitchforks, the full Fibonacci family, Gann, harmonic and
  chart patterns, Elliott waves, positions, anchored VWAP, volume profile and more. Magnet, lock, hide, undo and redo.
- **Trading.** Paper trading with spot and futures, all common order types and grid orders, right on the chart. The
  desktop app also connects to [exchange accounts](docs/EXCHANGES.md): demo accounts and real
  ones. Every new order with real money is confirmed in a window of its own.
- **Your own layouts.** Up to 8 charts: split, resize, move and save them, with synced time, symbol and crosshair.
- **Indicators.** SMA, EMA, WMA, Bollinger Bands, VWAP, RSI, MACD, Stochastic, ATR, OBV and volume, in the chart or
  in their own panes.
- **Scripts and backtests.** Write indicators and strategies in Starlark, run them locally (wasm in the browser, the
  native Rust engine in the desktop app) and read backtest stats and signals.
- **Marketplace.** Browse the listings of openwick.io without an account, add one to the chart, install it for
  offline use or open it in the Studio. Paid listings open the website.
- **Studio.** The same workspace as on openwick.io: file tree, editor, run bar and preview chart.
- **Private by default.** Your workspace is stored locally. An account is only needed for what you buy.

## Screenshots

![Paper trading: a position and a grid on the chart, the order panel on the right](docs/img/trading.png)

| Marketplace                                                    | Studio                                     |
| -------------------------------------------------------------- | ------------------------------------------ |
| ![Marketplace](docs/img/marketplace.png)                       | ![Studio](docs/img/studio.png)             |
| Free and paid listings, shown to everyone, with sample results | Edit and run a script on the preview chart |

## Install

Download the installer for your system from the [latest release](https://github.com/openwick-io/openwick/releases/latest)
or [openwick.io/download](https://openwick.io/download), or use the web app without installing anything.

| Platform | Installer                     |
| -------- | ----------------------------- |
| Linux    | `.AppImage`, `.deb`, `.rpm`   |
| macOS    | `.dmg` (Apple Silicon, Intel) |
| Windows  | `.msi`, `.exe`                |
| Android  | `.apk`                        |

The desktop builds are not code-signed yet, so macOS and Windows may warn on first start. On Android, allow installing
apps from your browser when asked. On Linux you can also build and
install from source with `./scripts/install-linux.sh`. Details: [docs/install.md](docs/install.md).

## Quick start

1. Open [openwick.io/app](https://openwick.io/app) or start the desktop app.
2. Press `/` to open the Marketplace, pick a listing and add it to the chart.
3. Open the **Editor** tab in the bottom panel to write your own indicator, or the **Strategy** tab to see backtest
   stats for a strategy on the chart.

URL parameters for the web app: `?symbol=ETHUSDT&tf=15m` picks a symbol and timeframe, `?demo=1` uses the offline demo data.

## How it works

| Part               | What                                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `packages/chart`   | Chart engine, Canvas2D renderer behind a renderer interface (TypeScript)                                                     |
| `packages/studio`  | Studio workspace, shared with openwick.io                                                                                    |
| `apps/app`         | React + Vite UI for the browser and the Tauri 2 desktop shell                                                                |
| `crates/mcp`       | The MCP server for AI agents: tools, connection to the app, backtests (Rust)                                                 |
| `crates/trade`     | Order rules and the paper account, also as WebAssembly (Rust)                                                                |
| `crates/exchange`  | Exchange accounts: adapters, order journal, see [docs/EXCHANGES.md](docs/EXCHANGES.md) (Rust)                                |
| `crates/core`      | Candle types and the Binance klines client (Rust)                                                                            |
| `openwick-engine`  | Starlark script engine with sandbox and backtester, native and wasm ([repo](https://github.com/openwick-io/openwick-engine)) |
| `openwick-library` | Free community scripts, verified by SHA-256 ([repo](https://github.com/openwick-io/openwick-library))                        |

Design notes are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), the feature list in [docs/FEATURES.md](docs/FEATURES.md)
and the sign-in flow in [docs/AUTH.md](docs/AUTH.md).

## Development

```sh
git clone --recurse-submodules https://github.com/openwick-io/openwick.git && cd openwick
pnpm install && pnpm engine:wasm
pnpm dev                          # http://localhost:5173
pnpm typecheck && pnpm lint && pnpm test
```

See [docs/development.md](docs/development.md) for the desktop app, tests and layout, and
[CONTRIBUTING](.github/CONTRIBUTING.md) before opening a pull request. Releases are described in
[docs/RELEASING.md](docs/RELEASING.md); what changed is in the
[releases](https://github.com/openwick-io/openwick/releases).

## Roadmap

- Hosted alerts for when your device is off (alerts on your own device are included today)
- Sync with an Openwick account: drawings, indicators, strategies and layouts on all your devices
- More exchanges, OKX first
- Signed installers for Windows and macOS
- An iOS app

## Security

Please report vulnerabilities privately, see [SECURITY](.github/SECURITY.md).

## License

Copyright (C) 2026 Elias Gottsbacher. Openwick is licensed under the
[GNU Affero General Public License, version 3](LICENSE) only: use, change and share it, also commercially. Whoever
gets a changed version from you, or uses it over a network, must be able to get its source code under the same license.

- **Your scripts are yours.** Indicators, strategies and themes you write do not fall under this license because you
  use them with Openwick. Choose any license for them.
- **Parts with their own license** keep it: the scripts of the
  [library](https://github.com/openwick-io/openwick-library) are Apache-2.0, themes that port an existing palette are
  under the license of the palette (MIT), the fonts are under the SIL Open Font License.
- **Older versions**, up to and including 0.7.1, and everything published before this change stay under Apache-2.0.
- **The name and the logo** are not part of the license. You may say that your version is based on Openwick, but give it
  a name and a logo of its own.

What applies to contributions is described in [CONTRIBUTING](.github/CONTRIBUTING.md#license).
