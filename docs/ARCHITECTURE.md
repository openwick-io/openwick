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
openwick-engine/       Script engine (git submodule): Starlark language, sandbox, backtester, wasm bindings (own Cargo workspace)
e2e/                  Playwright tests and helpers for the agent loop (docs/agents)
```

Two workspaces sit side by side: **pnpm** (`apps/*`, `packages/*`) and **Cargo** (`crates/core`,
`apps/app/src-tauri`). `src-tauri` lives under `apps/app` because that is where the Tauri CLI
expects it relative to the frontend, so `pnpm tauri ...` works from the app directory. The Cargo
workspace sets `default-members = ["crates/core"]`, so plain `cargo test` / `cargo clippy` do not
need the Linux webkit2gtk libraries; the shell is checked explicitly with `-p openwick-app`.

## packages/chart

`Chart` (controller) owns the canvas, view state, input and the render loop. Each frame it builds a
`Scene`: resolved geometry (plot rect, x/y scales, tick lists, visible index range, last-price and
crosshair markers) with no drawing. A `Renderer` (`resize`, `render(scene)`, `destroy`) paints
it. `Canvas2DRenderer` is the first backend; a WebGL backend implements the same interface and is
passed via `ChartOptions.renderer`, with no change to input, scales or ticks.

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
| `BybitProvider`       | `bybit:` symbols     | public REST, 1000 bars/request, paged   |
| `CoinbaseProvider`    | `coinbase:` symbols  | public REST, 300 bars/request, paged    |
| `KrakenProvider`      | `kraken:` symbols    | public REST, newest 720 bars only       |
| `CsvProvider`         | `csv:` symbols       | imported datasets (IndexedDB, local)    |

Every symbol is an id `source:SYMBOL` (`data/sources.ts`; a bare `BTCUSDT` is a legacy Binance symbol and is
migrated when a workspace loads). `createPrimaryProvider()` / `createStreamingProvider()` (`data/registry.ts`)
are routers: they read the prefix and hand the raw symbol to that source's provider and WebSocket stream, so
the chart code never branches on the source. Each source declares the timeframes it can serve (`SOURCES` in
`sources.ts`); the picker greys out the rest. HTTP goes through `data/http.ts` (per-host spacing, retry on
429/5xx with `Retry-After`), sockets through `data/socket.ts` (backoff, stale watchdog, keep-alive pings).
Coinbase's public feed has no candle channel, so its live bar is built from the ticker (`CandleBuilder`).

New sources (other exchanges, user API keys, custom endpoints) are new `DataProvider`
implementations plus an entry in `SOURCES` and the routers; the UI does not change. The demo fallback is explicit (user clicks "Use demo
data") and always labelled synthetic, so it is never mistaken for market data.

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

The Tauri CSP stays strict (no `wasm-unsafe-eval`): desktop uses the native engine; only `connect-src` allows
`https://cdn.jsdelivr.net` for the live catalogue.

## Studio (local strategy lab)

`apps/app/src/studio/` (logic, no React unless it is `useStudio.ts`) and `components/Studio*.tsx` (UI, one lazy
chunk loaded when the Studio is first opened). It is a full-height view over the workspace (the chart stays
mounted underneath, so markers survive closing it). No network, no account.

- `engine.ts` + `studio.worker.ts`: `StudioEngine` (`compile(files)`, `run(files, input, signal?)`) over a module
  worker around `@openwick/engine` (`compileProject` / `runProject`). On the desktop app single-file runs go
  through the existing `NativeRuntime` instead.
- `backtest.ts`: the simulator. The engine returns signals; the Studio replays them with capital, fees, slippage,
  sizing, stops/targets and optional shorting and derives the trade list, equity, drawdown and statistics. It is
  pure TypeScript (the engine's `stats` is a fixed long/flat model and stays as is; a test pins the Studio's
  zero-cost numbers to the Rust test case).
- `optimize.ts`: grid generation, metrics, ranking, `runGrid` (sequential, cancellable, engine-agnostic).
  `walkforward.ts`: window splitting, `runWalkForward`, summary. `runner.ts`: engine run + backtest glue.
- `project.ts` (paths, `param()` discovery across files, diagnostics with columns), `tokenizer.ts` (highlighting),
  `builtins.ts` (autocomplete catalogue from LANGUAGE.md), `templates.ts` (bundled `openwick-engine/examples` via `?raw`),
  `store.ts` (localStorage key `openwick.studio.v1`, sanitised on load), `chartmath.ts`, `useStudio.ts` (state and
  actions), `studio.css` (all rules are `.studio-*`).
- The editor is a transparent `<textarea>` over a highlighted `<pre>` (no editor dependency). The equity chart is a
  small Canvas2D component in the app; `packages/chart` is untouched and stays framework-agnostic.
- Marker flow: `StudioView.onMarkers` -> `App` state -> the focused cell's `extras.markers` (the existing Marker
  API).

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
