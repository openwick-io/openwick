# Harness: how agents drive Openwick

Agents control the real app in Chromium through Playwright (`@playwright/test`, config in
`playwright.config.ts`). Install once: `pnpm install && npx playwright install chromium`.

```sh
pnpm dev                     # app on http://localhost:5173
pnpm e2e                     # the regression suite (drawings, toolbar, ...)
OPENWICK_URL=http://localhost:4173 pnpm e2e   # against a preview build
```

Traders write short throw-away specs under `e2e/trader-scratch/` (git-ignored) that import
`e2e/lib/app.ts`, then run `npx playwright test e2e/trader-scratch/<file>`. They look at the screenshots
they take (`page.screenshot`) and judge them like a trader would.

## App URL parameters

`?demo=1` synthetic data (offline, deterministic) · `?symbol=ETHUSDT` · `?tf=15m` (any of
1s 1m 3m 5m 15m 30m 1h 2h 4h 6h 8h 12h 1d 3d 1w 1M) · `?mockmarket=1` fake marketplace · `?platform=http://localhost:4390` platform URL for sign-in (start it with `pnpm dev:platform`).

## Stable selectors (`data-testid`)

| Area             | Ids                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Timeframes       | `tf-<value>` (pinned buttons, `aria-pressed` = active), `tf-menu-button`, `tf-menu-item-<value>`, `tf-star-<value>`                                                                                                                                                                                                                                                                                                                                    |
| Drawing bar      | `drawbar`, `draw-group-<group>`, `draw-menu-<group>`, `draw-tool-<type>`                                                                                                                                                                                                                                                                                                                                                                               |
| Selected drawing | `drawing-settings`, `drawing-color`, `drawing-width`, `drawing-dash`, `drawing-extend-left`, `drawing-extend-right`, `drawing-levels`, `drawing-level-<value>`, `drawing-edit-text`, `drawing-delete`                                                                                                                                                                                                                                                  |
| Marketplace      | `marketplace-open` (top bar), `library-dialog`, `library-tab-market`, `library-search`, `market-sort`, `market-more`, `market-connect` (hint, not signed in), `market-detail`, `market-add-chart`, `market-install`, `market-open-studio`, `market-open-web` (paid), `marketplace-tag`, `library-item-ml:<slug>`                                                                                                                                       |
| Sign-in          | `auth-connect` (top bar button), `auth-dialog`, `auth-connect-openwick`, `auth-device`, `auth-token`, `auth-token-input`, `auth-token-submit`, `auth-remember`, `auth-device-code`, `auth-device-link`, `auth-waiting`, `auth-error`; signed in: `auth-user-menu`, `auth-manage`, `auth-signout`; Settings: `settings-platform-url`. Mock platform pages: `idp-google`, `idp-github`, `idp-deny`, `device-code-input`, `device-approve`, `device-done` |

| Drawing polish | `draw-search` (Ctrl+Shift+D), `draw-search-input`, `draw-search-item-<type>`, `draw-search-star-<type>`, `draw-menu-search` (flyout filter), `draw-star-<type>`, `draw-favourites`, `draw-fav-<type>`, `draw-magnet` (`data-mode` = off/weak/strong) |
| Drawing settings (more) | `drawing-lock`, `drawing-fill`, `drawing-font-size`, `drawing-labels`, `drawing-level-color-<value>`, `drawing-sticker-<index>`, `drawing-more`, `drawing-duplicate`, `drawing-front`, `drawing-back`, `drawing-default-save`, `drawing-default-clear`, `drawing-template-name`, `drawing-template-save`, `drawing-template-apply-<name>`, `drawing-template-delete-<name>` |
| Drawing context menu | `drawing-menu` (right-click a drawing), `drawing-menu-<duplicate/copy/paste/front/back/lock/hide/default/edit-text/delete>` |

| Data sources | `source-chip-<all/binance/bitget/bitunix/bybit/coinbase/hyperliquid/kraken/csv>` (symbol search filter, `aria-pressed`), `symbol-row-<id>` (id = `source:SYMBOL`, e.g. `symbol-row-bybit:ETHUSDT`), `symbol-watch-<id>` (star: add/remove from watchlist), `watch-row-<id>` (watchlist row), `watch-add` (the + of the watchlist, same search), `source-tag` (source badge), `export-csv` (top bar, downloads the visible bars) |
| CSV import | `csv-import-button` (shown under the Imported chip), `csv-dropzone`, `csv-file-input` (use `setInputFiles`), `csv-name`, `csv-delimiter`, `csv-header`, `csv-mapping-<time/open/high/low/close/volume>` (select; value = column index, empty = none), `csv-unit`, `csv-timezone`, `csv-decimal`, `csv-preview`, `csv-summary`, `csv-detected-tf`, `csv-cap`, `csv-error`, `csv-confirm`; `csv-delete-<name>` then `csv-delete-confirm-<name>` (two-step delete in the Imported list) |

Symbols are `source:SYMBOL` everywhere (`binance:BTCUSDT`, `bybit:ETHUSDT`, `coinbase:BTC-USD`, `kraken:XBTUSD`,
`csv:<dataset>`); `?symbol=ETHUSDT` still means Binance. Timeframes a source lacks have `aria-disabled="true"` and a
tooltip (`data-tip` on pinned buttons, `title` in the menu). Tests must fake exchanges: `page.route` for REST and
`page.routeWebSocket` for the sockets (see `e2e/data-sources.spec.ts`, which also generates its CSV fixture).

Drawing prefs (magnet mode, favourites, templates, per-tool defaults) live in localStorage `openwick.drawprefs`. Keys: Ctrl+D duplicate, Ctrl+C / Ctrl+V copy / paste, arrows nudge the selected drawing (Shift = 10x), Shift while drawing constrains to 15 degrees.

| Alerts | `alert-bell` (top bar), `alerts-tab` (right tab), `alerts-badge` (unseen fires), `alerts-panel`, `alert-new`, `alert-row-<id>`, `alert-toggle-<id>`, `alert-edit-<id>`, `alert-delete-<id>`, `alert-history`, `alert-history-<id>`, `alert-clear-history`, `alert-toast`, `alert-background` (desktop app: the background switch), `alert-background-unsupported` (web, phone), `alert-cloud`, `alert-cloud-waitlist`, `alert-axis-add` (price-axis right-click menu), `drawing-alert` (selected drawing bar) |
| Alert dialog | `alert-dialog`, `alert-symbol`, `alert-type`, `alert-price`, `alert-low`, `alert-high`, `alert-mode`, `alert-pct`, `alert-minutes`, `alert-drawing`, `alert-fib-level`, `alert-rsi-length`, `alert-rsi-op`, `alert-rsi-level`, `alert-ma`, `alert-fast`, `alert-slow`, `alert-dir`, `alert-tf`, `alert-frequency`, `alert-expiry`, `alert-message`, `alert-submit`, `alert-error` |

Alerts are local (localStorage `openwick.alerts.v1`). In `?demo=1` the synthetic stream moves the price every ~350 ms, so an alert
0.03-0.05 % away from the price fires within seconds (see `e2e/alerts.spec.ts`).

| Library & script editor | `library-dialog` (press `/`), `library-search`, `library-tab-<all/builtin/community/installed/mine/market>`, `library-item-<key>` (key = `builtin:<id>`, `lib:<id>`, `my:<id>`, `mk:<id>`), `library-add`, `library-install` (detail pane); bottom panel tabs `bottom-tab-signals`, `bottom-tab-strategy`, `bottom-tab-editor` (accessible name has no count badge); editor `editor-source` (textarea), `editor-run` ("Add to chart" / "Update chart"), `editor-save`, `editor-new`, `editor-status` (run result or error with `Line N:`) |

Drawing groups: `lines channels pitchfork fib gann patterns elliott cycles projection brushes arrows shapes text`.
Tool types are listed in `packages/chart/src/types.ts` (`DRAWING_TYPES`); the toolbar is generated from
the registry in `packages/chart/src/drawings/`, so a new tool shows up automatically.

New UI must ship with `data-testid`s (or proper ARIA roles/labels) so agents can drive it.

### Studio (`e2e/studio.spec.ts`)

Open with the top-bar `studio-open` (or Alt+S); `studio-view` is the root, `studio-close` leaves. Local only.

| Area              | Ids                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Header            | `studio-project-select`, `studio-project-name`, `studio-templates` (menu `studio-templates-menu`; items `studio-project-new` = blank, `studio-template-<id>`: `ema-cross rsi-reversion rsi2-pullback bollinger-breakout donchian-breakout macd-momentum triple-ema trend-filter`), `studio-project-delete`, `studio-data` (symbol, timeframe, bars), `studio-live` (live re-run checkbox), `studio-run`, `studio-export-csv`, `studio-export-json`, `studio-show-on-chart`, `studio-clear-markers`, `studio-close` |
| Editor            | `studio-editor`, `studio-source` (the textarea of the active file), `studio-file-<path>` (tabs, e.g. `studio-file-lib/filters.star`), `studio-file-add`, `studio-file-new-input`, `studio-file-delete-<path>`, `studio-autocomplete`, `studio-ac-<name>`, `studio-diagnostics`, `studio-diagnostic` (one per problem, text `line:column message`), `studio-diagnostics-ok`                                                                                                                                         |
| Parameters        | `studio-params`, `studio-param-<name>` (input or checkbox per `param()`), `studio-params-reset`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Backtest settings | `studio-settings`, `studio-capital`, `studio-fee`, `studio-slippage` (percent per fill), `studio-size-mode` (percent/cash/units), `studio-size`, `studio-fill` (nextOpen/close), `studio-use-stops`, `studio-allow-short`, `studio-bars`                                                                                                                                                                                                                                                                           |
| Tabs              | `studio-tab-results`, `studio-tab-optimize`, `studio-tab-wf`, `studio-runinfo`                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Results           | `studio-results`, `studio-results-empty`, `studio-run-error`, `studio-stats`, `studio-stat-<name>` (value in the inner `<b>`; names: `net-return net-profit buy-hold cagr max-drawdown sharpe sortino trades win-rate profit-factor avg-trade avg-win-loss largest-loss exposure avg-bars fees`), `studio-equity` / `studio-equity-canvas`, `studio-trades` (table), `studio-trade-<n>` (row, click marks the trade on the main chart), `studio-trade-clear`                                                       |
| Optimise          | `studio-optimize`, `studio-sweeps`, `studio-sweep-<param>` (checkbox), `studio-sweep-<param>-from` / `-to` / `-step`, `studio-grid-size`, `studio-opt-metric`, `studio-opt-mintrades`, `studio-optimize-run`, `studio-opt-progress`, `studio-cancel`, `studio-opt-summary`, `studio-opt-error`, `studio-opt-results` (table, best first), `studio-opt-row-<rank>` (click applies the params), `studio-opt-view-table`, `studio-opt-view-matrix`, `studio-opt-matrix`, `studio-opt-cell-<y>-<x>`                    |
| Walk-forward      | `studio-wf`, `studio-wf-folds-input`, `studio-wf-ispct`, `studio-wf-anchored`, `studio-wf-run`, `studio-wf-progress`, `studio-wf-error`, `studio-wf-summary`, `studio-wf-stat-oos-return`, `studio-wf-stat-oos-mean`, `studio-wf-table`, `studio-wf-row-<fold>`                                                                                                                                                                                                                                                    |

Studio state lives in `localStorage['openwick.studio.v1']`; clear it for a clean slate. Note: Playwright's default
`test-results/` is shared between concurrent runs, pass `--output <dir>` when several people run specs at once.

## Helpers (`e2e/lib/app.ts`)

`openApp(page, {symbol, tf, demo})` · `selectTimeframe(page, '4h')` · `chooseTool(page, 'fib')` ·
`clickPoints(page, [[0.3,0.5],[0.6,0.2]])` (fractions of the chart canvas; the top ~60 % is the price
pane, indicator panes are below) · `chartBox(page)`.

## Running agents

`scripts/agents/run.mjs <trader|fixer|reviewer> <persona|issue|pr>` builds the prompt from these docs and
starts the `claude` CLI headless with the right model and a restricted tool list. Needs `gh` logged in
for filing issues/PRs. Use `--dry` to print the prompt without running.
