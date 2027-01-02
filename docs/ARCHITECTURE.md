# Architecture

## Goals

One TypeScript UI that ships as a hosted web app and, unchanged, inside Tauri 2 on desktop and
Android (iOS later). Rust handles native work. Charts are drawn by our own renderer, not a
third-party chart library.

## Layout

```
packages/chart        TypeScript chart engine (no React, no app code)
apps/app              React 19 + Vite UI; thin wrapper around the chart
apps/app/src-tauri    Tauri 2 shell crate (commands, config, capabilities)
crates/core           Rust: Candle/Interval types, Binance klines client, CoreError
crates/trade          Rust: order rules, sizes and the paper account (no network, no files, exact decimals)
crates/exchange         Rust: exchange accounts, one adapter per exchange (docs/EXCHANGES.md)
crates/trade-wasm     The same as WebAssembly for the app, built by scripts/ensure-trade-wasm.mjs
crates/mcp            Rust: MCP server for AI agents (`openwick mcp`), its connection to the app, backtest tools
openwick-engine/       Script engine (git submodule): Starlark language, sandbox, backtester, wasm bindings (own Cargo workspace)
e2e/                  Playwright tests and helpers for the agent loop (docs/agents)
```

Two workspaces sit side by side: **pnpm** (`apps/*`, `packages/*`) and **Cargo** (`crates/core`, `crates/mcp`,
`apps/app/src-tauri`). `src-tauri` lives under `apps/app` because that is where the Tauri CLI
expects it relative to the frontend, so `pnpm tauri ...` works from the app directory. The Cargo
workspace sets `default-members = ["crates/core", "crates/mcp"]`, so plain `cargo test` / `cargo clippy` do not
need the Linux webkit2gtk libraries; the shell is checked explicitly with `-p openwick-app`.

## packages/chart

`Chart` (controller) owns the canvas, view state, input and the render loop. Each frame it builds a
`Scene`: resolved geometry (plot rect, x/y scales, tick lists, visible index range, last-price and
crosshair markers) with no drawing. A `Renderer` (`resize`, `render(scene)`, `destroy`) paints
it. `Canvas2DRenderer` is the only backend; another one would implement the same
interface and be passed via `ChartOptions.renderer`, with no change to input, scales or ticks.

- **X axis is time, not bar index.** The view is a `[from, to]` window in Unix ms. Gaps in data stay
  honest and time ticks (UTC-aligned, calendar-aware for months/years) are exact. Candle width
  comes from the detected (or supplied) interval.
- **Pure math lives in `src/math/`** (tick generation, scales, zoom/pan/clamp, visible-range
  binary search, price extent) and is unit-tested with vitest, independent of the DOM.
- **Efficient loop:** any change calls `invalidate()`, which sets a dirty flag and schedules at most
  one `requestAnimationFrame`. Only candles in the visible range (binary search) are drawn, batched
  into one path per colour.
- **Crisp output:** the canvas is sized in device pixels; 1px lines and candle bodies/wicks are
  snapped to the device pixel grid.
- Times are displayed in UTC.
- The package is consumed as TypeScript source by the app (workspace link), so there is no separate
  library build yet.

### Drawing tools

`packages/chart/src/drawings/` is a registry. A `ToolDef` declares its anchor count (fixed, `'free'` for
brushes, `'poly'` for click-per-point polylines), optional `complete()` to derive extra anchors (long/short stop,
curve control point), and `resolve(env)`, which turns the data-space anchors into **shapes** in CSS px: `line`,
`poly` (open/closed, optional fill) and `label`. The renderer paints shapes and hit-testing reads them, so a
new tool needs no renderer or input code. Anchors are always `(time, price)`; drawings survive pan, zoom and
timeframe changes. Tools needing candle data (regression, anchored VWAP, volume profile, bars pattern, ghost feed)
read `ctx.candles`. Per-drawing overrides (`fillAlpha`, `fontSize`, `showLabels`, `levelColors`) are applied after a
tool resolves, in `resolveDrawing`, so tools stay unaware of them. Templates, per-tool defaults, favourites and the
magnet mode are app state (`apps/app/src/state/drawingPrefs.ts`, localStorage `openwick.drawprefs`); the chart only
receives `setToolDefaults` / `setMagnetMode`.

## apps/app

React is only the shell (toolbar, states). `ChartView` creates/destroys a `Chart` and pushes data
in. Data access goes through the `DataProvider` interface (`getKlines`):

| Provider              | Used when            | Notes                                   |
| --------------------- | -------------------- | --------------------------------------- |
| `BinanceRestProvider` | web build            | public REST from the browser            |
| `TauriProvider`       | inside Tauri         | `invoke('fetch_klines')` into Rust core |
| `DemoProvider`        | fallback / `?demo=1` | deterministic synthetic data            |
| `BitgetProvider`      | `bitget:` symbols    | public REST, 90 days/request, parallel  |
| `BitunixProvider`     | `bitunix:` symbols   | through Rust (`public_get`), app only   |
| `BybitProvider`       | `bybit:` symbols     | public REST, 1000 bars/request, paged   |
| `CoinbaseProvider`    | `coinbase:` symbols  | public REST, 300 bars/request, paged    |
| `HyperliquidProvider` | `hyperliquid:` symb. | public REST, newest 5000 bars only      |
| `KrakenProvider`      | `kraken:` symbols    | public REST, newest 720 bars only       |
| `CsvProvider`         | `csv:` symbols       | imported datasets (IndexedDB, local)    |

Every symbol is an id `source:SYMBOL` (`data/sources.ts`; a bare `BTCUSDT` is a legacy Binance symbol and is
migrated when a workspace loads). Drawings are saved and synced under the same id; names from before are changed
once at the start (`state/oldNames.ts`). `createPrimaryProvider()` / `createStreamingProvider()` (`data/registry.ts`)
are routers: they read the prefix and hand the raw symbol to that source's provider and WebSocket stream, so
the chart code never branches on the source. `.P` at the end of the symbol selects the perpetual futures; the router
removes it and picks the provider made with `perp: true`. Each source declares the timeframes it can serve (`SOURCES` in
`sources.ts`); the picker greys out the rest. HTTP goes through `data/http.ts` (per-host spacing, retry on
429/5xx with `Retry-After`), sockets through `data/socket.ts` (backoff, stale watchdog, keep-alive pings).
Coinbase's public feed has no candle channel, so its live bar is built from the ticker (`CandleBuilder`).

New sources (other exchanges, user API keys, custom endpoints) are new `DataProvider`
implementations plus an entry in `SOURCES` and the routers; the UI does not change. The demo fallback is explicit (user clicks "Use demo
data") and always labelled synthetic, so it is never mistaken for market data.

### Desktop and phone layout

One app, one state, two shells. `useFormFactor()` (`lib/formFactor.ts`) picks `desktop` or `phone` from a media
query (narrow screens, or a short touch screen in landscape) and follows rotation; `?ui=phone|desktop|auto` forces a
layout for the session. `App.tsx` builds the chart grid, panels and dialogs once and hands them either to the desktop
toolbar/sidebar layout or to `components/phone/PhoneShell.tsx`:

- bottom tabs: Watchlist, Chart, Marketplace, Alerts, Menu; every sidebar and bottom panel is a full-screen page;
- interval, chart type and drawing tools are bottom sheets (`phone/Sheet.tsx`); dialogs become sheets through
  `[data-form='phone']` CSS (`phone/phone.css`), the Marketplace is full screen with a list/detail flow;
- the Android back button and the browser back gesture close the innermost sheet or page (`useBackClose`, one guard
  history entry while anything is open);
- the chart engine handles touch itself: pinch zoom, pan with momentum, long press for a crosshair that stays until
  the next tap, double tap to fit, tap-to-place drawing points.

The Studio is desktop only. Nothing else is left out on a phone.

## Scripts (Indicators & Strategies library)

`apps/app/src/scripts/` holds the library plumbing, none of it engine-specific except `runtime.ts`:

- `catalogue.ts`: live-then-snapshot catalogue loading, `index.json` validation, SHA-256 verification of every
  script before it can run. `session.ts` caches one load per session; the bundled snapshot
  (`src/generated/library-snapshot.json`, written by `scripts/sync-library.mjs` from the
  `vendor/openwick-library` submodule) is a separate lazy chunk.
- `store.ts`: Installed scripts and My scripts (localStorage, synchronous, observable).
- `runtime.ts`: the `ScriptRuntime` interface (`run(source, input, signal?)`) with a `WorkerRuntime`
  (module Web Worker around `@openwick/engine` wasm, created on the first run), a `NativeRuntime` (Tauri
  command `run_script`, `openwick-script` crate from `openwick-engine/`, on a blocking thread) and a
  `MockRuntime` for tests. Nothing engine-related loads until a script is added to a chart.
- `state/useScripts.ts` runs the scripts on the chart: debounced re-runs on symbol/interval/params change and on
  new bars (never per tick), at most the newest 5000 bars. Added scripts are stored in the workspace with their
  own source, so they run offline after a reload.

The Tauri CSP allows WebAssembly (`wasm-unsafe-eval`) for the order calculator in `crates/trade`, but no text as code.
Scripts use the native engine on the desktop. `connect-src` lists the exchanges and `https://cdn.jsdelivr.net` for the
live catalogue.

## Studio (local strategy lab)

The Studio is the shared workspace of `packages/studio` (`@openwick/studio`, source only, also used by openwick.io
through its `app` submodule): editor, file tree, tabs, quick open, panels (Problems, Console, Preview, Strategy
test, Params), run bar, CSV test data, run analysis (trades, equity, params). The app only supplies what is local:
`apps/app/src/components/StudioView.tsx` (one lazy chunk, a full-height view over the workspace; the chart stays
mounted underneath so markers survive closing it). No network, no account.

- Project storage: `studio/store.ts` (localStorage key `openwick.studio.v1`, sanitised on load; older states with
  backtest settings are read and the settings dropped) and `studio/useLocalStudio.ts` (projects, templates,
  autosave 300 ms after the last edit and on page hide). `studio/templates.ts` bundles `openwick-engine/examples`.
- Running: `studio/engine.ts` + `studio.worker.ts` implement the workspace's `RunHost` (`compile`, `run`) over a
  module worker around `@openwick/engine` (`compileProject` / `runProject`). The Strategy test panel and the
  chart's Strategy tab use `backtest()` of `@openwick/studio` (long/flat, stops and targets, no fees), as on openwick.io;
  the engine's own `stats` ignore stops and targets. On the desktop app single-file runs go through the
  existing `NativeRuntime`.
- Test data: the candles on the main chart are passed as `extraData` (listed first); CSV uploads come from the
  package's IndexedDB store. `onRun` hands the last result back so "Show on chart" can draw its signals.
- Styles: `@openwick/studio/studio.css` (workspace) and `base.css` (generic buttons, fields, tables, modal, all
  scoped to `.sx-ide`), plus the app's `studio/studio.css` (placement, project menu). The app already uses the
  same colour variables as openwick.io.
- Marker flow: `StudioView.onMarkers` -> `App` state -> the focused cell's `extras.markers` (the existing Marker
  API).

### Marketplace in the app

- The Library dialog (`components/Library.tsx`) is the Marketplace window: its first section and default tab is
  Marketplace (origin `market`, "Marketplace" tag), the local sections come under "On this device". Browsing
  needs no account: whenever the Marketplace section is open, `useMarketBrowse`
  (`components/MarketListing.tsx`) asks `GET {site}/api/v1/listings` (public, no token) per search / kind / sort,
  24 at a time with the server's `next_cursor`; `market/listings.ts` is the fetch client. When not
  connected the tagline offers "Sign in" (for later purchases); subscribed feeds (`props.feed`, signed
  in only) are shown first. `ListingView` is the detail (file tabs, read-only, highlighted by the shared
  package). Paid or closed listings (`from_price_cents > 0` or `source_mode: 'closed'`) get no code view, only a
  link to openwick.io. Install keeps an offline copy as an `InstalledScript` with id `market:<slug>` (`ScriptStore.installRemote`);
  the Update badge compares its version with the listing's.
- Open in Studio: `addProjectToStore(name, files)` (`studio/store.ts`) writes a sanitised local copy and makes it
  active; `App` remounts the Studio (`studioKey`). `useLocalStudio` only saves state it changed itself, so the
  unmount of the old Studio cannot overwrite the imported project. Add to chart (single-file listings only) goes
  through the normal `addScript` with id `market:<slug>`.
- Publish (Studio and My scripts, `market/usePublish.ts`) saves a private draft with `POST /api/v1/drafts` and opens its page on
  openwick.io. The script is published there, with two-step verification, so a stolen app token cannot publish. The app never
  asks for the `publish` scope.

## Trading

`crates/trade` decides everything about a paper order: `apply(account, command) -> outcome`. It has no clock, network or
storage. `apps/app/src/trade/paper.ts` loads it as WebAssembly on every platform, saves the account in `localStorage`
under a lock shared by all tabs, and `useTrading.ts` feeds it prices. Amounts are decimal strings in TypeScript; floats
are only for display. AI agents get no trading state, and chart screenshots leave the lines out.

Positions and orders are `TradeLine`s (`packages/chart/src/trade-lines.ts`): a price and chips. The chart places the
labels, finds what is under the pointer and asks the app through `TradeHandlers` what to draw while a line is dragged;
the app changes the order only when it is let go. `trade/lines.ts` makes the lines, `trade/draft.ts` those of an order
that is not sent yet. The engine tells with every answer between which prices nothing can happen (`quiet`), so most
prices never reach it.

## crates/core

No Tauri dependency. `BinanceClient` (reqwest, rustls on native; reqwest uses `fetch` on wasm32) with a
configurable base URL for tests and proxies; `parse_klines` is separate and fixture-tested; tests
use a local one-shot TCP mock server, never the live network. `CoreError` implements `Serialize`
so it can be returned straight from Tauri commands. The same crate can later be compiled to WASM or
exposed through other bindings.

## Security notes

The Tauri window has a restrictive CSP and only `core:default` permissions; network access happens
in Rust, so no HTTP plugin permission is granted. No telemetry. The app handles no secrets today;
user-supplied API keys will need OS keychain storage on desktop before they are supported.

## Cloud status

`src/cloud/status.ts` has one small type for "how is this part of the cloud doing" (off, ok, busy, problem). Account sync
turns its state into one (`src/sync/status.ts`). `App.tsx` passes the most important one to the cloud button in the top bar
and the phone header, and Settings → Account shows a `CloudCard` for each part (`components/Cloud.tsx`), next to the plan of the account (`src/cloud/plan.ts`). A new part needs a
function that returns its status, an entry in `mostImportant([...])` and a card.

## Scripts and Studio projects in account sync

Layouts, own scripts, installed scripts and Studio projects go through one merge (`mergeItems` in `src/sync/engine.ts`). What
differs is in `src/sync/items.ts`: how a record is checked, what counts as a change, and what happens when two devices changed
the same thing. Projects are merged file by file; the same file on both sides gives two projects, and an open Studio goes on
with the one of this device. Scripts stay twice. Of an installed script the newer version wins.

The server says which kinds the plan contains. For scripts and projects that is only Cloud Pro: otherwise nothing of them is sent.
The stores (`src/scripts/store.ts`, `src/studio/store.ts`) note edits for sync and read what is stored before they write, because
another window or sync may have changed it. Without room, or while the user types, only that kind waits.

## The theme in account sync

The record `theme/main` holds the id of the theme and, unless it is built in, its file, because another device may not have
it. The theme that was chosen last counts (`mergeTheme` in `src/sync/engine.ts`). A device that joins takes over the one of the
account. A server that does not list the kind `theme` does not get it.

## Paper trading on several devices

Two paper accounts cannot be added up, so with account sync one device runs it and fills its orders, and the others show it.
`PaperStore` (`src/trade/paper.ts`) asks its `link` before it writes. Before every order of the user, `SyncController.paperTurn`
makes this device the one that runs it: it fetches the newest state, saves it with its own id, and goes on only when the server
has accepted that. If the account changed on the way, the order is not placed and the user sees the new state first. The rules for
merging are in `mergePaper` (`src/sync/engine.ts`). The demo account is never synced.
