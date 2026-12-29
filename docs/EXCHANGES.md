# Exchange accounts

The desktop app can trade with an account at an exchange, next to paper trading. The website and the Android app only have
paper trading.

| Exchange        | Markets       | Demo | Move orders      | TP / SL of a position | Leverage from here |
| --------------- | ------------- | ---- | ---------------- | --------------------- | ------------------ |
| Binance         | Spot          | yes  | cancel and place | no                    | –                  |
| Binance Futures | Futures       | yes  | yes              | yes                   | yes                |
| Bitget          | Spot, futures | yes  | yes              | yes                   | yes                |
| Bitunix         | Futures       | no   | yes              | yes                   | yes                |
| Bybit           | Spot, futures | yes  | yes              | yes                   | yes                |
| Kraken          | Spot          | no   | yes              | no                    | –                  |
| Kraken Futures  | Futures       | no   | yes              | no                    | yes                |

**State:** all of them are built from the official documentation and tested against recorded and invented answers.
None was tried with an account yet. `Info.tested` says so, and the app shows it.

**Real money is off.** Without the Cargo feature `live-orders` a real account is view only. It stays off in releases
until a security review is done. Demo accounts of the exchanges can trade.

The window for confirmations was opened in a real build on Linux only, not on macOS or Windows.

Not built yet: stop, stop limit and trailing stop orders at an exchange, coin-margined contracts, WebSocket updates (the
account is read every 5 to 10 seconds and after every change).

## Rules

- The API key is typed into a dialog, handed to Rust once and kept in the keychain of the system. No command gives it
  back. It goes to that exchange and nowhere else. A key that can withdraw is refused, where the exchange says so.
- The page with the charts cannot confirm. It can only ask Rust (`exchange_run`); Rust checks the order. With real money it
  is shown in a small window of its own (`trusted.html`), and so is everything that makes a real account less careful:
  turning on trading, a higher limit, fewer questions, another key. Each window only has its own commands:
  `apps/app/src-tauri/capabilities/`.
- An order is written to a journal before it is sent, and sent once. If the answer is lost, the order is looked up. While
  nobody knows, the market is locked. It is never sent again.
- Leverage and margin mode never change as a side effect of an order.
- Scripts, alerts and AI agents cannot place orders.

## Parts

| Where                                | What                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------- |
| `crates/exchange/src/adapters/`      | One file per exchange: requests and answers. No network, no clock, no state. |
| `crates/exchange/src/rules.rs`       | Sizes, prices and limits of an order before it is sent                       |
| `crates/exchange/src/change.rs`      | `plan` (check and describe), then `run`                                      |
| `crates/exchange/src/runtime.rs`     | Reads the account, places orders, settles unknown ones                       |
| `crates/exchange/src/desk.rs`        | The accounts, their settings and keys                                        |
| `apps/app/src-tauri/src/exchange.rs` | Keychain, commands and the confirmation window                               |
| `apps/app/src/trusted/`              | The page of the confirmation window. No React and nothing from the internet  |
| `apps/app/src/trade/exchange.ts`     | An exchange account in the shape of the paper account, so the UI is the same |

## Add an exchange

1. Write `crates/exchange/src/adapters/<name>.rs` with the `Adapter` trait and add it to `adapters::all()`. Use the
   official documentation, and note the page next to what you took from it.
2. Set `Info` honestly: what the exchange cannot do is hidden in the app. `tested` starts as `Docs`.
3. `is_demo` must recognise a demo request by its address or header. Every request is checked with it.
4. Treat an answer as rejected only if the documentation says it is final. Everything else is `Unknown`.
5. Add answers to `crates/exchange/tests/fixtures` and tests to `tests/adapters.rs`: signature, sizes, each order type,
   refusals.
6. Map its markets to the charts in `apps/app/src/trade/exchange.ts` (`SOURCE`).
7. Try it with a demo account, then change `tested`.
