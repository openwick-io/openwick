status: fixed
title: [drawing] Fib circles: level label at the top of the price pane is cut in half
labels: trader-report, ux, persona:swing-trader

**Persona / goal:** swing-trader — draw Fibonacci circles on a 4h BTCUSDT swing and read the radius labels
**What I did:**

1. Open `/?demo=1&symbol=BTCUSDT&tf=4h` (viewport 1440x900, Chromium).
2. Drawing bar: group `fib` → tool `fib-circles`.
3. Click two anchors: lower-left swing low (x≈0.25, y≈0.7 of the price pane) and upper-right swing high (x≈0.6, y≈0.2).
4. Move the cursor off the chart and look at the top of the price pane.

**Expected:** every radius label (0.236 … 1.0) is fully readable. TradingView keeps circle labels inside the chart area, moving them or stacking them when a circle is larger than the pane.
**Actual:** the outermost labelled radius ("0.5") sits on the top edge of the price pane and is clipped to half its height. The label is unreadable. The settings bar also covers the top of the circles, so the label cannot be read from there either.
**Evidence:** `docs/agents/reports/2026-12-05/img/swing-01-fib-circles-top-label.png` (price pane clip, 1037 px wide).
**Severity:** annoying. The drawing itself is correct (radii are proportional to the anchor distance). Only the label is lost.
**TradingView does:** keeps the level labels inside the visible chart area, so they stay readable at the top edge.
