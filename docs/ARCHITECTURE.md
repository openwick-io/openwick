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

## apps/app

React is only the shell (toolbar, states). `ChartView` creates/destroys a `Chart` and pushes data
in. Data access goes through the `DataProvider` interface (`getKlines`):

| Provider              | Used when            | Notes                                   |
| --------------------- | -------------------- | --------------------------------------- |
| `BinanceRestProvider` | web build            | public REST from the browser            |
| `TauriProvider`       | inside Tauri         | `invoke('fetch_klines')` into Rust core |
| `DemoProvider`        | fallback / `?demo=1` | deterministic synthetic data            |

New sources (other exchanges, user API keys, custom endpoints) are new `DataProvider`
implementations; the UI does not change. The demo fallback is explicit (user clicks "Use demo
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
  command `run_script`, `openwick-script` crate from the engine submodule, on a blocking thread) and a
  `MockRuntime` for tests. Nothing engine-related loads until a script is added to a chart.
- `state/useScripts.ts` runs the scripts on the chart: debounced re-runs on symbol/interval/params change and on
  new bars (never per tick), at most the newest 5000 bars. Added scripts are stored in the workspace with their
  own source, so they run offline after a reload.

The Tauri CSP stays strict (no `wasm-unsafe-eval`): desktop uses the native engine; only `connect-src` allows
`https://cdn.jsdelivr.net` for the live catalogue.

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
