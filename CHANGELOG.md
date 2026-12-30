# Changelog

All notable changes to Openwick are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Security

- Exchange accounts, after an internal review: moving an order asks when it gets bigger or would fill at once, a stop loss
  cannot be weakened or cancelled without a question, and an order with an unknown outcome is not forgotten when the account is
  removed. Each exchange is switched on for real money on its own; all of them are still view only.
- The windows of the desktop app only show pages of the app.

### Fixed

- "Cancel all" also stops a grid that is being placed, and goes on until nothing is left. Before, it could say it was done
  while orders were still open.
- Bitget: moving a stop loss or take profit removed it. The app said so, but the position was left without a stop loss.
- Bitget: leverage with isolated margin can be set when the account holds long and short at once, and money that waiting
  orders hold is shown as "In orders".
- Bitget: take profit and stop loss can be changed in one-way mode.
- A stop loss that got lost during a change, for example because the connection broke, is set again.
- Bitget: cross and isolated are never mixed up. Bitget keeps a leverage for each, and Openwick could use the wrong one.
- Bitget: a key whose rights are not listed is no longer taken for one that cannot withdraw.
- Bitunix contracts in USD and USDC are left out: they count in another unit, so orders would have had a wrong size.
- Kraken Futures: an order that was filled while the answer got lost is found again.
- Bybit: money that futures positions use no longer counts as free.

## [0.7.0] - 2026-12-29

### Added

- **Paper trading.** A Trade tab and an order panel, on real prices with invented money. No account needed.
  - Spot and perpetual futures: long and short, up to 125x, isolated or cross margin.
  - Market, limit, stop, stop limit and trailing stop orders, with take profit and stop loss.
  - Size by quantity, by cost or by nominal value, or with a slider. Cost, maximum and liquidation price are shown before
    you send.
  - **Grid:** one amount as 2 to 100 limit orders across a price range, for example 1,000 USDT short from 50,000 to
    60,000.
  - On the chart: drag orders to another price, pull take profit and stop loss out of a position, close or cancel with
    the ×, and see profit and loss live.
- **Exchange accounts in the desktop app:** Binance, Binance Futures, Bitget, Bitunix, Bybit, Kraken and Kraken Futures,
  with the same panel and chart lines. Demo accounts of Binance, Binance Futures, Bitget and Bybit can trade. Real
  accounts are view only for now. Your key stays in the keychain of your computer and is only sent to that exchange.
  Scripts and AI agents cannot place orders. More in the
  [guide](https://github.com/openwick-io/openwick/blob/main/docs/EXCHANGES.md).
- **Charts of more exchanges:** Bitget, Bitunix (desktop app), and perpetual futures of Binance, Bitget, Bybit and Kraken
  (desktop app). `BTCUSDT.P` is the perpetual, and every symbol names its exchange.
- **One search over all exchanges**, best match first. The + of the watchlist opens it too and adds several at once.
- **Build your own layout:** split any chart, drag the dividers, drag a chart to move or swap it. Up to 8 charts, saved
  with your layouts. AI agents can add and close charts too.

### Fixed

- Two charts of the same market no longer overwrite each other's drawings.
- "Sync time range": the other charts follow the one you move, also with the keyboard, and no longer jump when a chart
  is opened or loads another market.

### Security

- Updated `serde_json` (RUSTSEC-2026-0649, RUSTSEC-2026-0650): crafted JSON could crash the program.

## [0.6.0] - 2026-12-29

### Added

- AI agents in the desktop app: Claude Code, Codex, Claude Desktop, Cursor and other MCP clients can read the market, use
  your chart, draw, write and test strategies, and set alerts. Off by default, in Settings → AI agents, with "Look only"
  and "Look and change". They can also write code in Studio projects with several files. Everything runs on your computer, and there is no tool that can trade. See `docs/MCP.md`.
- The Marketplace shows a badge for the ten founding creators.
- Backtests for agents with fees, slippage, shorts, leverage, stops, an unseen part and Monte Carlo, a search over many
  settings, and a luck check that repeats the search on shuffled markets.
- Background alerts in the desktop app: with "Run in the background" on (Alerts tab or Settings → Alerts, off by
  default), closing the window keeps Openwick in the system tray and your alerts running while the computer is on.
- The Alerts tab links to the waitlist for hosted alerts, which will work when your device is off.

### Changed

- The desktop app uses the operating system's notifications for alerts, without asking for permission in the app first.
- Starting the desktop app while it is already running shows the open window instead of a second one.

### Fixed

- The Strategy tab and the Studio's backtest count stops and targets, like openwick.io. Before, a trade that left at its
  stop was treated as still open, which could make a result far too bad or too good. Trades that ended at a stop or
  target are now listed.

## [0.5.1] - 2026-12-16

### Changed

- Settings has sections (Appearance, Chart, Account, Advanced, About) instead of one long page.
- Themes are listed in one fixed order, dark and light apart, with search and a filter. Choosing a theme no longer moves
  it to another place, and the variants of one theme share a card.

## [0.5.0] - 2026-12-16

### Added

- Themes: Settings → Appearance lists 14 more themes next to dark and light, among them Catppuccin, Dracula, Gruvbox,
  Nord, Solarized and Tokyo Night. One click installs and applies a theme, and it colours the whole app, the chart and
  the Studio editor.
- Your own themes: a theme is one TOML file with six required colours, and "Import theme…" installs it. The format is
  described in `docs/THEMES.md`.

### Fixed

- Installing from source on Linux (`scripts/install-linux.sh`) accepts a wasm32 target installed by a distribution
  package instead of asking only `rustup`.

## [0.4.0] - 2026-12-09

### Added

- Tooltips on the toolbar, top bar, legend, object tree and bottom panel buttons, with keyboard shortcuts shown as
  key caps (for example "Undo Ctrl+Z").

### Changed

- The chart is smoother: moving the mouse over it now only repaints the crosshair, axis tags and tooltips instead of
  the whole chart. Panning, zooming and resizing still repaint fully.
- Adding, hiding or recolouring an indicator no longer recalculates the other indicators.

## [0.3.3] - 2026-12-08

### Fixed

- Desktop and Android app: "Browse marketplace" and other links to openwick.io did nothing; they now open in the system
  browser.

## [0.3.2] - 2026-12-08

### Added

- Android: pressing back when there is nothing left to close asks "Do you really want to exit the app?" before the app
  closes; pressing back again closes it (#1).
- Settings → About shows the installed version.

### Fixed

- On a phone and in the Android app the back button now closes an open dialog (creating an alert, settings, sign-in
  and others) instead of the page behind it.

## [0.3.1] - 2026-12-08

### Fixed

- Signing in on an Android phone: the browser now returns to the app through the `openwick://auth/callback` link
  instead of a local port that Android may close while the browser is in front. The sign-in also finishes when Android
  restarted the app in the meantime.

### Changed

- Editing drawings by touch works like in the common trading apps: tap a drawing to select it, then drag one of its
  points; the point moves with the finger's offset (so the finger never covers it) and a crosshair with price and time
  sits on it. Touching an unselected drawing scrolls the chart instead of moving it, touch targets are larger, and a
  touch on an existing drawing edits it even while a drawing tool is on.
- Placing points by touch: a tap places the next point where you tap; drag first to move the point precisely, then
  tap to place it.
- On a phone, the selected drawing gets a compact toolbar (colour, width, line style, lock, delete) with all other
  settings in a sheet.

## [0.3.0] - 2026-12-08

### Added

- A phone layout built for touch: bottom tabs (Watchlist, Chart, Marketplace, Alerts, Menu), bottom sheets for the
  interval, chart type and drawing tools, full-screen panels, and a list/detail Marketplace. It is the same app and
  the same workspace as on the desktop; only the layout changes. `?ui=desktop` or `?ui=phone` forces a layout.
- Touch gestures on the chart: long press shows a crosshair that stays until the next tap, flings keep scrolling, and
  a double tap fits the chart.
- The Android back button closes the open sheet or page instead of leaving the app.

### Changed

- The Studio stays a desktop feature; on a phone, Marketplace listings no longer offer "Open in Studio".

## [0.2.0] - 2026-12-08

Openwick on Android. This release adds an Android app next to the desktop installers: the same charts, drawing tools,
scripts, backtests and Marketplace, with the native script engine running on your phone. Download the `.apk` below or
from [openwick.io/download](https://openwick.io/download), which now picks the right file for your system on its own.

### Added

- Android app (`Openwick_<version>_android.apk`, one file for 64-bit phones and tablets, Android 7 or newer), built and signed by the
  release workflow and attached to the GitHub Release.
- On Android, sign-in tokens are kept in the app's private storage, and links open in the system browser.

### Changed

- Release notes include a download table for every platform and a link to the full changelog.
- Leaner README badges and a tidier repository root (contributing and security files live in `.github/`).

## [0.1.0] - 2026-12-08

The first public release of Openwick: a free, open-source charting app for crypto markets that runs in the browser and
as a desktop app for Linux, macOS and Windows. It draws its own chart, streams live Binance data, runs your indicators
and strategies in a sandbox on your own device, and puts the openwick.io Marketplace next to your chart. No account and
no API key are needed to chart, script and backtest.

### Added

- Chart engine written from scratch on Canvas2D: candlesticks and other chart types, panes, scale modes, crosshair,
  light and dark themes.
- Live Binance market data (REST history and WebSocket updates), every timeframe from 1s to 1M, watchlist and PNG
  snapshots. A labelled demo dataset works offline.
- About 85 drawing tools in 13 groups, with per-drawing styling, magnet snapping, lock, hide and undo/redo.
- Built-in indicators: SMA, EMA, WMA, Bollinger Bands, VWAP, RSI, MACD, Stochastic, ATR, OBV and volume.
- Scripts and backtests: indicators and strategies in Starlark, run on your device (wasm engine in the browser,
  native engine in the desktop app) with backtest stats and signals.
- Marketplace as the main section of the library window: listings from openwick.io are visible to everyone, free ones
  can be added to the chart, installed for offline use or opened in the Studio, paid ones open the website.
- Community library of free scripts, loaded from the public CDN with SHA-256 verification and an offline snapshot.
- Studio workspace shared with openwick.io (`@openwick/studio`): file tree, editor, run bar and preview chart.
- Sign in with an Openwick account (browser redirect, device code or API token) to use what you bought.
- Desktop app (Tauri 2) for Linux, macOS and Windows, and `scripts/install-linux.sh`.
- Release workflow: a `v*` tag builds the installers into a draft GitHub Release.

[Unreleased]: https://github.com/openwick-io/openwick/compare/v0.3.3...HEAD
[0.3.3]: https://github.com/openwick-io/openwick/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/openwick-io/openwick/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/openwick-io/openwick/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/openwick-io/openwick/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/openwick-io/openwick/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/openwick-io/openwick/releases/tag/v0.1.0
