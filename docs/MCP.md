# Openwick for AI agents (MCP)

AI agents such as Claude Code, Codex, Claude Desktop or Cursor can work with the Openwick desktop app: read the market,
use your chart, draw, write and test strategies, and set alerts. They connect over the
[Model Context Protocol](https://modelcontextprotocol.io) (MCP).

- **On your computer.** The agent talks to the app on your machine. No Openwick account, no limit on requests, and nothing
  is sent to us. What the agent reads goes to the AI service you use with it.
- **Your real chart.** Drawings, indicators and alerts appear in the app while the agent works, and `Ctrl+Z` takes back
  drawings, indicators and scripts on the chart, until you switch to another market or chart. Alerts, saved scripts and
  the watchlist are not part of undo.
- **Honest tests.** Backtests count fees and slippage, keep a part of the data unseen, say how many settings were tried,
  and can check whether a result is just luck.
- **No trading.** There is no tool that can place an order.

## Set up

1. Install the [desktop app](https://openwick.io/download) and open **Settings → AI agents**. It is off by default.
   - **Look only**: agents can see charts, scripts, alerts and prices, and run backtests.
   - **Look and change**: they can also change charts, draw, save scripts and set alerts.
2. Copy the setup text for your agent from the same page. It contains the path of your app.

| Agent                             | Setup                                                            |
| --------------------------------- | ---------------------------------------------------------------- |
| Claude Code                       | `claude mcp add --scope user openwick -- <path of Openwick> mcp` |
| Codex                             | `codex mcp add openwick -- <path of Openwick> mcp`               |
| Claude Desktop, Cursor and others | the JSON below, in the MCP settings file of the program          |

```json
{ "mcpServers": { "openwick": { "command": "<path of Openwick>", "args": ["mcp"] } } }
```

3. Start a new session in your agent, with Openwick open, and ask for example:
   - _Look at my chart and mark the levels that matter._
   - _Build a strategy that buys pullbacks in an uptrend, test it with fees, and tell me if it is just luck._
   - _Open a Studio project for this strategy, split it into files, and fix the errors._
   - _Tell me when RSI on the 4 hour ETH chart falls below 30._

Agents that support prompts also offer `read_my_chart`, `build_strategy`, `check_my_strategy` and `watch_market`.

The app must be running, except for `script_reference` and `check_script`. With "Run in the background" on (Alerts tab)
it is enough that Openwick is in the system tray.

## Tools

| Area     | Tools                                                                                                     |
| -------- | --------------------------------------------------------------------------------------------------------- |
| Look     | `get_workspace`, `screenshot`, `search_symbols`, `get_candles`, `list_indicators`, `get_indicator_values` |
| Chart    | `set_chart`, `add_indicator`, `update_study`, `remove_study`, `replay`, `update_watchlist`                |
| Drawings | `list_drawing_tools`, `list_drawings`, `add_drawings`, `update_drawing`, `remove_drawings`                |
| Alerts   | `list_alerts`, `create_alert`, `update_alert`, `remove_alert`                                             |
| Scripts  | `script_reference`, `check_script`, `list_scripts`, `get_script`, `save_script`, `add_script`             |
| Studio   | `studio_list`, `studio_read`, `studio_write`, `studio_open`                                               |
| Tests    | `backtest`, `optimize_strategy`, `luck_check`                                                             |

### Watchlist

`get_workspace` lists the folders of the watchlist with their markets. `update_watchlist` adds and removes markets, moves them
into a folder (a new one is created by its name), and renames or removes folders.

### Studio

Agents work in the same Studio projects as you, also with several files. You see a change at once when the project is open,
and the test tools take a Studio project as well as a single script.

- Before the first change to a project you made, the app keeps your version as a copy named "(backup)".
- If you type while the agent works, its next change is refused until it has read your version.
- `Ctrl+Z` in the editor does not go back past a change by an agent.
- Agents cannot delete projects or publish them.

### Backtests

Signals fill at the open of the next bar. If a tool call does not say otherwise, every fill costs 0.1 % in fees and
0.05 % in slippage. Shorts, leverage, funding, stops and position size can be set. One test uses up to 20,000 bars.

`optimize_strategy` tries up to 2,000 combinations on the older part of the data and then runs the best one on the newest
part, which the search has not seen.

`luck_check` runs the same strategy, or the same search, on many shuffled versions of the market: the same price moves in
random order, so there is no pattern left to find. If the strategy does as well there, its result is probably luck. The
check has limits: shuffling also removes calm and wild phases, it knows only the settings of that one call and not the
ideas you tried before, and it cannot say what a market will do next.

Past results do not predict future results, and nothing here is financial advice.

## Safety

- The app listens only on your computer, on a random port, and only while the switch is on. Every call needs a random
  token that is new at each start and stored in a file only your user can read.
- "Look only" is enforced in the app, not only by the agent.
- Agents cannot publish to the Marketplace, sign in, read tokens, or overwrite scripts you wrote: they save a copy.
- Settings → AI agents lists what agents did in the app since it started, also what was refused. Tests show up as "Load
  prices for a test". Reading the script reference and checking a script happen outside the app and are not listed.
- Other programs that run under your user can read the same file. Switch it off when you do not need it.

## For developers

The server is `crates/mcp`: `src/server.rs` speaks MCP over stdin and stdout, `src/bridge.rs` is the connection to the app,
and `src/lab.rs` has the tests. The app's side is `apps/app/src-tauri/src/agent.rs` and `apps/app/src/agent`. Both read
the same list of tools, `crates/mcp/tools.json`; a tool with `"where": "app"` needs a handler in
`apps/app/src/agent/tools.ts`. It works with protocol version 2026-07-28 and with older clients that start with
`initialize`. `cargo run -p openwick-mcp` starts the same server without the app.
