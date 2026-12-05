status: fixed
title: [drawing] Fib retracement level labels sit on top of candle bodies and cannot be read
labels: trader-report, ux, persona:swing-trader

**Persona / goal:** swing-trader — read the 0.618 and 0.786 retracement levels on a 4h BTCUSDT swing
**What I did:**

1. Open `/?demo=1&symbol=BTCUSDT&tf=4h`.
2. Drawing bar: group `fib` → tool `fib` (Fib retracement).
3. Click the swing low (x≈0.25, y≈0.7) and then the swing high (x≈0.6, y≈0.2) in the price pane.
4. Read the level labels at the left end of the level lines.

**Expected:** each level label ("0.618 (4,888.44)") is readable on a busy chart. TradingView draws the label text on the level line and keeps it legible over the candles.
**Actual:** the labels for 0.618, 0.786 and 1 are drawn over the candle bodies with no backing, so the text is broken up by the candles and the price value is hard to read. The values themselves are correct: 0 = 5,134.45, 1 = 4,736.31, 0.618 = 4,888.44 (checked by hand).
**Evidence:** `docs/agents/reports/2026-12-05/img/swing-02-fib-labels-over-candles.png` (price pane clip, 1037 px wide).
**Severity:** annoying. Values are right, but labels are hard to read in the most important part of the chart.
**TradingView does:** places the level labels at the left end of the level line, with the text drawn over the chart, and their scale shows the price. Ask for a backing or a left-of-candles label offset as a fix rather than a new feature.
