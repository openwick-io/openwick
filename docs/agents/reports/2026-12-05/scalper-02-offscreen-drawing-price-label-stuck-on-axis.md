status: fixed
title: [chart] Price-axis label of an off-screen drawing anchor sticks to the top of the axis after panning, showing a price that is not on the chart
labels: trader-report, bug, persona:scalper

**Persona / goal:** scalper — read the price axis quickly while panning and zooming a 1m chart with a line drawn on it
**What I did:**

1. Open `/?demo=1&symbol=SOLUSDT&tf=1m`.
2. Press Alt+T (trend line tool) or use the drawing bar, click two points on the chart (roughly 20% across at 30% height, then 50% across at 45% height), press Esc.
3. Press ArrowLeft 10 times to pan back in time, then scroll the wheel up (zoom in) 6 notches.
4. Look at the top of the price axis.

**Expected:** The price axis shows labels only for what is visible. A drawing whose anchor point is out of the visible price range should not put a price label on the axis, or at least not one that looks like a live level. The axis should be consistent with the candles (last candle around 4,140-4,180).
**Actual:** After panning, a label "4,392.00" stays pinned at the top edge of the price axis, with a coloured tag, even though no candle reaches that level (the visible high is about 4,300). It looks like a price level or a current-price marker. The label does not move as the chart is panned further. No console errors.
**Evidence:** `img/scalper-offscreen-price-label-pan.png` (after ArrowLeft pan, label at top of axis) and `img/scalper-offscreen-price-label-zoom.png` (after wheel zoom, same label still pinned at the top). Viewport 1440x900.
**Severity:** annoying (a trader could read 4,392 as a level, and it hides nothing else, but it is misleading)
**TradingView does:** an off-screen drawing does not put a stuck price tag on the axis edge; the drawing simply leaves the view.
