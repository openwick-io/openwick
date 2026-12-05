status: fixed
title: [watchlist] Hovering a watchlist row shows the remove "x" on top of the change % (e.g. "+3.24" with the % hidden)
labels: trader-report, ux, persona:scalper

**Persona / goal:** scalper — flick through the watchlist to switch symbols and read the % move at a glance
**What I did:**

1. Open `/?demo=1&symbol=BTCUSDT&tf=5m` at 1440x900.
2. Move the mouse over the ETHUSDT row in the watchlist (right-hand panel).
3. Look at the CHG% column of that row, then move to the BTCUSDT row and look again.
4. Click the row to switch symbol (works) and click a row by accident while reading.

**Expected:** Hovering a row shows the full change % (e.g. "-3.55%") and any remove control sits where it does not cover the numbers. A remove action should need a deliberate target, not sit on the price column the trader is reading.
**Actual:** On hover a small "x" button is drawn over the right edge of the CHG% cell. It covers the "%" sign, so the row reads "-3.55" (ETH) and "+3.24" (BTC). The "x" is also next to the row click target, so a quick click to switch symbols can land on it and remove the symbol from the watchlist. No console errors.
**Evidence:** `img/scalper-watchlist-hover-remove.png` (ETH row hovered, "x" over "%"), `img/scalper-watchlist-hover-remove-btc.png` (BTC row hovered, same). Viewport 1440x900.
**Severity:** annoying (misreading a % is cheap, but a stray click deletes a watched symbol)
**TradingView does:** the watchlist row shows the full change; row actions appear in a separate column or on the right of the name, not over the value.
