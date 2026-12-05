# Openwick: what it is and what it isn't

Openwick is a **free, open-source charting and backtesting app** — the alternative to TradingView that you
never have to pay for. It runs in the browser and as a desktop app. No account, no key, no server of ours.

## In scope

- **Charting:** own Canvas2D engine; candles, hollow, bars, line, area, Heikin-Ashi; log/percent scales;
  panes for indicators; light and dark themes; PNG snapshots.
- **Markets:** Binance public data (REST + WebSocket), synthetic demo data offline. More exchanges later via `DataProvider`.
- **Timeframes:** everything Binance offers: 1s 1m 3m 5m 15m 30m 1h 2h 4h 6h 8h 12h 1d 3d 1w 1M, with
  user-pinned favourites.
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
  strategy lab over the chart. Editor with line numbers, Starlark syntax highlighting, engine diagnostics with
  line and column (live, from the engine's `compileProject`), autocomplete for every engine builtin with
  signatures (Ctrl+Space), snippets, auto-indent, multi-file projects (`main.star` + `lib/*.star`, `load()`),
  eight bundled templates (seven `openwick-engine/examples` strategies and the three-file trend-filter project) and
  project save/rename/delete in localStorage. A parameters panel is generated from `param()` calls and re-runs
  live. Backtests run on the candles of the current chart (symbol, timeframe, replay prefix, newest 5000 bars) with
  initial capital, fee and slippage per fill, position size (% of equity, fixed cash, fixed units), fill at the
  next bar's open or the signal bar's close, optional stop/target exits from `signal(stop=, target=)` (bar high/low,
  stop wins a double touch, gaps fill at the open) and optional shorting. Results: net return and profit, buy &
  hold, CAGR (only for windows of 30 days or more), max drawdown, Sharpe and Sortino (per-bar, annualised, risk-free
  0), trades, win rate, profit factor, average trade / win / loss, exposure, fees; equity curve with a buy & hold
  line and drawdown pane (Canvas2D); trade list with entry, exit, PnL, bars held and exit reason. Clicking a trade
  marks it on the main chart, "Show on chart" marks all trades; CSV (trades) and JSON (settings, stats, trades,
  equity) export. Optimisation: grid search over one to three numeric parameters (from / to / step, at most 2000
  combinations) on a metric of choice with a minimum-trades filter, progress and cancel, ranked heat table or
  2-D heat map, click a row to apply the parameters. Walk-forward: rolling or anchored in-sample / out-of-sample
  windows (1 to 12 folds, in-sample share 10 to 90 %), the in-sample winner is traded on the next unseen window,
  per-fold and chained out-of-sample results and an efficiency ratio. Not done: stats come from this
  simulator, not the engine's own long/flat `stats` (which has no capital, costs or sizing); one open position at
  a time; no intrabar order modelling, no leverage or margin, no multi-symbol portfolio; the optimiser is a
  sequential brute-force grid (no genetic / Bayesian search), runs one engine worker; on the desktop app
  single-file runs use the native engine, multi-file projects and compile checks use the wasm worker.
- **Local alerts** (device only, no server, run while the app is open): price crossing a level (up/down/either),
  entering/exiting a range, % move over N minutes, crossing a trend line / ray / horizontal line / fib level of a
  drawing (sloped lines projected to the current time), RSI above/below, EMA/SMA cross. Once / every time /
  once per bar close, expiry, message, sound. Delivery: toast, alert log tab with unseen badge, WebAudio beep,
  browser Notification (when permitted; the desktop webview uses the same API). Alert levels show as dashed
  lines with a bell tag on the price axis. Create from the top-bar bell, price-axis right-click / long-press, or
  a selected drawing. Not done: strategy-signal alerts, a native Tauri notification plugin, alerts while the app
  is closed, drawing alerts do not auto-pause when the drawing is deleted (they keep the last anchors).
- **Data sources:** every symbol is `source:SYMBOL`. Binance spot (curated list, any pair can be typed), Bybit
  spot, Coinbase Exchange and Kraken spot (symbol lists fetched on demand, cached 12 h), each with REST history
  and WebSocket live updates (reconnect with backoff; Bybit/Kraken stream klines, Coinbase builds the live bar
  from its ticker). Timeframes a source lacks are greyed out with a tooltip (Bybit: no 1s/8h/3d; Coinbase: only
  1m 5m 15m 1h 6h 1d; Kraken: 1m 5m 15m 30m 1h 4h 1d 1w) and switching to such a source moves to the closest
  supported one. Kraken only serves its newest 720 bars (API limit). The symbol search has source chips and
  the watchlist can mix sources. Old workspaces (plain `BTCUSDT`) migrate silently and keep their drawings.
  Verified against the public docs and live endpoints for CORS; tests use fixtures only. Not done: OKX, futures,
  authenticated feeds.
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

## Planned next (in priority order)

1. Studio, remaining (the first version shipped, see "In scope"): publishing a strategy to the marketplace
   from the Studio, multi-symbol / portfolio tests, intrabar (tick) fills, a per-trade chart view inside the
   Studio, importing a project from disk.
2. Drawing polish, remaining: floating (draggable) toolbar, sync of drawings across timeframes/symbols, image
   stickers, multi-select. (Done: templates, per-tool defaults, tool search + favourites, magnet off/weak/strong,
   bars pattern, ghost feed, emoji stickers, fill/font/level-colour/label settings, per-drawing lock, z-order,
   duplicate / copy / paste, right-click menu, arrow nudge, Shift angle constraint.)
3. Saved multi-chart layouts, replay mode. (Local alerts shipped, see below.)
4. More data sources, remaining: OKX and other exchanges, futures/perpetual markets, user API keys and custom
   endpoints, older-history paging while scrolling left (the providers paginate already, the chart does not
   ask yet), live ticker for imported data. (Done: see "Data sources" below.)

5. **One-click Connect** with Google/GitHub (brokered through the marketplace): see [AUTH.md](AUTH.md).

6. **Marketplace in the app, Signals, paid cloud Backtest**: product and pricing proposal in [PRODUCTS.md](PRODUCTS.md).

## Not in scope

Accounts, subscriptions, telemetry, ads, broker/trading connections, social features, anything that sends
the user's data or scripts to a server by default.
