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

All of them are built from the official documentation and checked by automatic tests.

**Real money is off.** A real account is view only until its exchange is in `LIVE_ORDERS`
(`apps/app/src-tauri/src/exchange.rs`), and that list is empty. An exchange is added on its own, after orders were tried there
with an account: place, move, cancel, open, close, set and move take profit and stop loss. Demo accounts can trade.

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
- Moving an order asks like a new one when it gets bigger, would fill at once or is far from the price. So does a stop loss
  that gets weaker, and cancelling anything that may protect a position.
- "Cancel all" reads the orders again until none is left, and stops a grid that is being placed.
- The limit per order is an amount of money, so markets priced in a coin (ETH/BTC) are refused.
- An order is written to a journal before it is sent, and sent once. If the answer is lost, the order is looked up. While
  nobody knows, the market is locked. It is never sent again.
- Leverage and margin mode never change as a side effect of an order.
- Scripts, alerts and AI agents cannot place orders.

## Security review, December 2026

An internal review with AI reviewers, not an audit by a security company. It covered the windows and keys, the order code,
and every exchange against its documentation. What could lose money or skip a question was fixed. These limits are known and
open:

- Bitget was tried with a demo account, spot and futures, in one-way and hedge mode: leverage, limit order, cancel, open,
  close, reverse, take profit and stop loss, grid, cancel all. Moving a limit order was not possible: the key was not allowed
  to. The other exchanges were not tried with an account.
- Bitget has a leverage for cross and one for isolated in each market, and takes the mode from each order. The choice made in
  Openwick is kept next to the journal. Without one, no order is sent.
- If a stop loss is missing after a change, it is set again. When that fails too, the app says so.
- An overloaded Binance Futures (-1008) is treated as "unclear", so the market is locked until the order was looked up.
- There is no limit for a total of orders or for orders per minute, and a limit price far from the market is only a warning.
  Every new order with real money is confirmed one by one.
- The key is typed in the main window. A page that took over that window could read a key **while it is typed**, not one that
  is stored. Use keys without the right to withdraw, bound to your IP address.
- Programs that run as the same user, also AI agents with a terminal, may be able to read the keychain while it is unlocked.
- A market order is checked with the last price. In a thin market it can fill at a worse one.
- Two different keys of one account at an exchange count as two accounts here.
- Kraken Futures and Bitunix do not say if a key can withdraw. The question for turning on trading says so.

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
2. Set `Info` honestly: what the exchange cannot do is hidden in the app.
3. `is_demo` must recognise a demo request by its address or header. Every request is checked with it.
4. Treat an answer as rejected only if the documentation says it is final. Everything else is `Unknown`.
5. Add answers to `crates/exchange/tests/fixtures` and tests to `tests/adapters.rs`: signature, sizes, each order type,
   refusals.
6. Map its markets to the charts in `apps/app/src/trade/exchange.ts` (`SOURCE`).
7. Try it with a demo account.
