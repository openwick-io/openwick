# Openwick: what it is and what it isn't

Openwick is a **free, open-source charting and backtesting app** — the alternative to TradingView that you
never have to pay for. It runs in the browser and as a desktop app. No account, no key, no server of ours.

## In scope

- **Charting:** own Canvas2D engine; candles, hollow, volume candles, bars, high-low, line,
  step line, area, baseline, columns, Heikin-Ashi; log/percent scales;
  panes for indicators; light and dark themes and installable [custom themes](THEMES.md); PNG snapshots.
- **Compare:** up to four other markets as lines in percent over the chart.
- **Volume profile:** volume by price of the candles on screen, with point of control and value area. Up and down volume is
  estimated from the candles.
- **Markets:** Binance public data (REST + WebSocket), synthetic demo data offline. More exchanges later via `DataProvider`.
- **Timeframes:** everything the exchange offers, plus any interval in minutes, hours or days (`45m`, `10h`, `2d`) built from
  its smaller bars and counted in UTC; user-pinned favourites.
- **Drawing tools** (everything TradingView lets you draw, as a registry in `packages/chart/src/drawings/`):
  lines · channels & regression · pitchforks (Andrews, Schiff, modified Schiff, inside) · Fibonacci
  (retracement, extension, channel, time zones, trend-based time, speed fan, circles, spiral, arcs, wedge) ·
  Gann (box, square, fixed square, fan) · patterns (XABCD, Cypher, ABCD, triangle, head & shoulders, three
  drives) · Elliott waves (impulse, correction, triangle, double/triple combo) · cycles · projection (long/short
  position, forecast, anchored VWAP, fixed-range volume profile, date/price ranges, measure) · brushes ·
  arrows · shapes · text & notes · bars pattern, ghost feed, emoji stickers (curated set, no assets). Per-drawing
  colour, width, dash, extend, fib levels and per-level colours, fill opacity, font size, label visibility, lock;
  named style templates and per-tool defaults; tool search (Ctrl+Shift+D) and favourites; magnet off/weak/strong.
- **Indicators:** built-in TypeScript set + community library (Starlark scripts).
- **Scripts & backtesting:** the engine in `openwick-engine/` (Starlark dialect, sandbox, backtester; Rust, runs as
  wasm in the browser and natively in the desktop app). Everything runs on the user's device.
- **Studio** (top bar "Studio" or Alt+S; local only, **no login, nothing is sent anywhere**): a full-height
  strategy editor over the chart, the same workspace as the Studio on openwick.io (the shared `@openwick/studio`
  package): file tree and tabs, Starlark highlighting, find, quick open (Ctrl+P), multi-file projects
  (`main.star` + `lib/*.star`, `load()`), live problems from the engine's `compileProject`, and a Params panel
  generated from `param()` calls. Eight bundled templates (seven `openwick-engine/examples` strategies and the
  three-file trend-filter project); projects are saved on this device (localStorage) and can be created,
  renamed, switched and deleted. A run is deliberately simple: pick test data (the candles on the main chart by
  default, or an uploaded CSV, which is kept in this browser) and the last 500 to 20,000 bars, and press Run
  (Ctrl/Cmd+Enter). Preview: candle chart with the plots and buy / sell markers. Strategy test: trades, win
  rate, net return, max drawdown, an equity curve of the closed trades and the trade list, from a
  long/flat model with stops and targets, without fees. "Show on chart" draws the signals of the last run on the main chart. Not done:
  capital, fees, slippage and position sizing, optimisation and walk-forward (removed on purpose: the Studio is
  kept simple and the same on both sites), multi-symbol tests, autocomplete. Publish in the Studio and My scripts saves a private draft on openwick.io, where it is published.
- **Marketplace** (the top-bar **Marketplace** button, `/`): the window opens on the Marketplace, the main thing of
  the app, and shows the listings of openwick.io to everyone, signed in or not. Connecting to Openwick (a small
  hint, never required) is only for using what you buy or subscribe to later.
  Search, kind and sort (Newest, Most forked, Name) are done by the server, 24 at a time with "Show more". Each
  row has a Marketplace tag, the creator, the author's test result in short, a sparkline and Paid / Closed with the
  price where it applies. Detail: inputs, the author's test result and the code with a tab per file. **Add to
  chart** (single file), **Install** (offline copy under Installed, with an **Update** badge when the listing has
  a newer version) and **Open in Studio** (a local copy, any number of files). Paid and closed-source listings
  only open openwick.io in the browser. Below, **On this device**: Everything, Built-in, Community, Installed and
  My scripts. Today the site only serves free open-source listings.
- **Local alerts** (device only, no server, run while the app is open or, on desktop, in the system tray): price crossing a level (up/down/either),
  entering/exiting a range, % move over N minutes, crossing a trend line / ray / horizontal line / fib level of a
  drawing (sloped lines projected to the current time), RSI above/below, EMA/SMA cross; up to five conditions in one alert, which fires when all are true. Once / every time /
  once per bar close, expiry, message, sound. Delivery: toast, alert log tab with unseen badge, WebAudio beep,
  browser Notification (when permitted; the desktop webview uses the same API). Alert levels show as dashed
  lines with a bell tag on the price axis. Create from the top-bar bell, price-axis right-click / long-press, or
  a selected drawing. Desktop: "Run in the background" (Alerts tab and Settings → Alerts, off by default) keeps
  Openwick in the system tray when the window is closed, and notifications come from the operating system. Not done:
  strategy-signal alerts, background alerts on Android, alerts while the device is off (planned as a hosted
  service; the Alerts tab links to its waitlist), drawing alerts do not auto-pause when the drawing is deleted (they keep the last anchors).
- **AI agents (desktop):** MCP server in the app's own executable (`openwick mcp`), 34 tools for the workspace, candles,
  indicators, drawings, alerts, scripts, Studio projects and backtests with costs, out-of-sample, Monte Carlo, settings search and luck
  check. Settings → AI agents: off (default), look only, look and change, setup text, activity list. See `MCP.md`. Not
  done: hosted version for agents in the browser or on a phone, reports to share, themes and layouts
  presets as tools.
- **Data sources:** every symbol is `source:SYMBOL`, and `.P` at the end is the perpetual future (as on TradingView):
  `bitget:BTCUSDT` and `bitget:BTCUSDT.P` are two charts with two prices. Binance, Bitget, Bybit and Kraken with spot and
  perpetuals, Coinbase with spot, Bitunix and Hyperliquid with perpetuals. Hyperliquid's indexes, stocks, metals and
  currencies start with `XYZ_` (`hyperliquid:XYZ_SP500USDC.P`). All public data, no account or API key. REST history and
  live updates by WebSocket (Coinbase builds the live bar from its ticker, Bitget bars of 6 h and more from its price
  and a refresh every 10 s). Bar sizes an exchange lacks are greyed out; switching moves to the closest one. A chart
  starts with 1,000 bars and loads older ones before they are needed when it is zoomed out or moved back
  (`state/older.ts`, up to 50,000 per chart, several pages at a time). Indicators of more than 5,000 bars are
  calculated in other threads (`studies/calc.ts`). Bars
  missed in the background or without a connection are filled in (`state/missed.ts`). Kraken
  spot only serves its newest 720 bars. Bitget days and weeks start at midnight UTC, not at 16:00 as in its own app.
  Bitunix and Kraken perpetuals do not let web pages read them: they work in the installed app, which asks through
  Rust (`crates/core/src/public.rs`, fixed addresses only). The search asks every exchange once something is typed and
  names the exchange on each row; so do the chart, watchlist, order ticket, positions and alerts. The + of the
  watchlist opens the same search. The watchlist can have folders: drag markets and folders with the
  mouse, or right-click (on a phone: long press) for the menu. With account sync they are the same on all devices. Symbol lists are cached for 3 hours. Stocks, funds, indexes and metals are
  found by name (`Tesla`, `Nasdaq`), and only where the exchange says that a market is not a coin (`data/market-names.ts`). Nicknames (`data/nicknames.ts`): `gold`, `nas100`, `spx500`, `oil`, `eurusd`
  or `bitcoin` put one real market on top, with its exchange, and the same on other exchanges below. A nickname only
  picks a market, what is saved is always `exchange:SYMBOL`. If the first exchange has no answer, the next one is used.
  Prices of several exchanges are never mixed. Settings → Search (also the gear in the search)
  changes names and markets, adds own ones, and sets the exchanges that are searched (`state/nicknames.ts`, on this device). Logos of coins, metals and currencies come with the app
  (`public/logos`, `data/logos.ts`, about 0.2 MB); a coin whose logo is not certain, and stocks, show letters. Not done: OKX.
- **Imported data (CSV / JSON):** file picker or drag and drop into the symbol search under "Imported". Auto-detects
  delimiter, header, decimal mark (comma or dot), epoch seconds / ms / us / ns, ISO and dd.mm.yyyy dates, with
  a time-zone choice for dates that carry none; maps Time/Open/High/Low/Close/Volume columns (volume optional);
  validates rows (reports skipped lines), sorts, dedupes, fixes inconsistent high/low, detects the timeframe
  and offers multiples of it (aggregated on the fly). Stored in IndexedDB on the device (caps: 1 M bars per
  dataset, 3 M in total, 50 datasets, 100 MB per file; a clear message explains a refusal), never uploaded.
  Works with drawings, indicators and Studio like any symbol; delete from the list; "Export visible bars (CSV)"
  in the top bar exports the visible range of any chart. Not done: Excel files, live updates for imported
  data, editing a dataset after import, datasets are not exported with a workspace backup.
- **Local-first:** workspace and drawings stored in the browser / desktop app only.

## Trading

- **Paper trading** (Trade tab, order ticket, lines on the chart). Runs in the app; the rules are in `crates/trade`.
  Orders are filled only while Openwick is open, and nothing is sent anywhere.
  - Spot, and perpetual futures on `.P` markets: one position per market, isolated or cross margin, leverage 1 to 125.
  - Market, limit, stop, stop limit, trailing stop; GTC, IOC, FOK, post only; take profit and stop loss. Open and close are
    separate, and long and short are one click each, with cost, maximum and liquidation price below.
  - The size by quantity, by cost (margin) or by nominal value, or with a slider as a part of what is available.
  - **Grid:** a price range, 2 to 100 orders and a total in coins, value or margin. Same size everywhere, or larger at
    the top or bottom of the range.
  - On the chart: drag orders and the prices of an order that is not sent yet, pull TP and SL out of a position, × to
    close or cancel, live profit and loss.
  - Prices move in the steps of the exchange on the chart, for example 0.1 for BTC futures at Binance.
  - Fees 0.02 % / 0.05 % (futures) and 0.1 % (spot), slippage 0.02 % on market orders, maintenance margin 0.5 %.
    **Funding is not included**, and a waiting limit order fills when the price trades through it.
- **Exchange accounts** (desktop app): see [EXCHANGES.md](EXCHANGES.md). Demo and real accounts can trade; every
  new order with real money is confirmed. Only the user places orders: never a script, an alert or an AI agent.

## Planned next (in priority order)

1. Marketplace: paid and closed listings in the app, installed-listing updates.
2. Drawing polish, remaining: floating (draggable) toolbar, sync of drawings across timeframes/symbols, image
   stickers, multi-select. (Done: templates, per-tool defaults, tool search + favourites, magnet off/weak/strong,
   bars pattern, ghost feed, emoji stickers, fill/font/level-colour/label settings, per-drawing lock, z-order,
   duplicate / copy / paste, right-click menu, arrow nudge, Shift angle constraint.)
3. (Done: own layouts with up to 8 charts, replay mode, local alerts.)
4. More data sources, remaining: OKX and other exchanges, custom
   endpoints, older-history paging while scrolling left (the providers paginate already, the chart does not
   ask yet), live ticker for imported data. (Done: see "Data sources" below.)

5. **One-click Connect** with Google/GitHub (brokered through the marketplace): see [AUTH.md](AUTH.md).

## Not in scope

Accounts, subscriptions, telemetry, ads, custody of money, automatic trading, orders by scripts or AI agents, social features, anything that sends
the user's data or scripts to a server by default.
